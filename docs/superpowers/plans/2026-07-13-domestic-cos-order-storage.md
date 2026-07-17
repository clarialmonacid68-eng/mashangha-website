# Domestic COS Order Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the runtime Supabase Storage dependency for private order attachments with a provider boundary that supports Tencent COS while preserving the existing authorization and object-key rules.

**Architecture:** The order-file domain service authorizes through `OrderRepository`, then asks a server-only storage provider to sign a short-lived upload or download URL. `STORAGE_PROVIDER=supabase` preserves the current transition behavior; `STORAGE_PROVIDER=cos` uses Tencent's maintained Node.js SDK. The browser uploads directly to the signed URL and never receives a storage credential.

**Tech Stack:** Next.js 16, TypeScript, Vitest, `cos-nodejs-sdk-v5`, Supabase Storage transitional adapter, Tencent COS signed URLs.

## Global Constraints

- Keep `PAYMENT_PROVIDER=mock`; do not add any real-payment behavior.
- Do not connect to Tencent Cloud, create cloud resources, or copy production objects.
- Keep private attachment object keys as `orders/{orderId}/{uuid}-{safeFileName}` and database `storage_path` values as keys, never signed URLs.
- Require a server-validated actor and a participant authorization check before every upload or download signature.
- Do not expose Tencent Cloud SecretId, SecretKey, or Supabase service credentials to the browser or logs.
- Keep signed upload URLs at 600 seconds and signed download URLs at 300 seconds by default, with positive-integer environment overrides.

---

### Task 1: Define and test the storage-provider boundary

**Files:**
- Create: `lib/storage/provider.ts`
- Create: `lib/storage/providers/supabase.ts`
- Create: `lib/storage/providers/tencent-cos.ts`
- Create: `tests/unit/storage/provider.test.ts`
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: storage key, optional content type, and expiry seconds.
- Produces: `StorageProvider` with `createSignedUploadUrl()` and `createSignedDownloadUrl()` returning `{ bucket, expiresIn, url, headers }`.

- [x] **Step 1: Write the failing provider tests**

```ts
it("selects Tencent COS and signs a PUT URL with the private bucket", async () => {
  vi.stubEnv("STORAGE_PROVIDER", "cos");
  const provider = getStorageProvider();
  await expect(provider.createSignedUploadUrl({ contentType: "application/pdf", key: "orders/order-1/file.pdf" })).resolves.toMatchObject({
    bucket: "mshcode-private-123", expiresIn: 600, headers: { "Content-Type": "application/pdf" }, url: expect.stringContaining("q-signature="),
  });
});

it("fails closed when the selected provider or required COS configuration is invalid", () => {
  vi.stubEnv("STORAGE_PROVIDER", "invalid");
  expect(() => getStorageProvider()).toThrow("storage_provider_invalid");
});
```

- [x] **Step 2: Run the provider test and verify it fails**

Run: `pnpm exec vitest run tests/unit/storage/provider.test.ts`

Expected: FAIL because `getStorageProvider` and the provider modules do not exist.

- [x] **Step 3: Add the maintained COS SDK and minimal provider implementations**

```ts
export type StorageProvider = {
  createSignedUploadUrl(input: SignedUploadInput): Promise<SignedStorageUrl>;
  createSignedDownloadUrl(input: SignedDownloadInput): Promise<SignedStorageUrl>;
};

export function getStorageProvider(): StorageProvider {
  const provider = process.env.STORAGE_PROVIDER ?? "supabase";
  if (provider === "cos") return new TencentCosStorageProvider();
  if (provider === "supabase") return new SupabaseStorageProvider();
  throw new Error("storage_provider_invalid");
}
```

Use `cos-nodejs-sdk-v5` only on the server. Validate the COS bucket, region, SecretId, and SecretKey before calling the SDK. For upload, bind `Content-Type` into the PUT signature and return the same header to the browser; for download, create a GET signature. Never log the generated URL or credentials.

- [x] **Step 4: Run provider tests and static checks**

Run: `pnpm exec vitest run tests/unit/storage/provider.test.ts && pnpm typecheck && pnpm lint -- lib/storage tests/unit/storage package.json`

Expected: PASS with no credential output.

- [x] **Step 5: Commit the provider boundary**

```bash
git add package.json pnpm-lock.yaml lib/storage tests/unit/storage
git commit -m "feat(storage): add Tencent COS signing provider"
```

### Task 2: Move order-file authorization and signing behind domain services

**Files:**
- Create: `lib/domain/orders/files.ts`
- Create: `tests/unit/orders/files.test.ts`
- Modify: `lib/domain/orders/repository.ts`
- Modify: `lib/domain/orders/repositories/supabase-queries.ts`
- Modify: `lib/domain/orders/repositories/postgres.ts`
- Modify: `lib/domain/orders/service.ts`

**Interfaces:**
- Consumes: `OrderRepository`, `StorageProvider`, an authenticated actor ID, and upload/download request data.
- Produces: `createOrderFileUploadRequest(actorId, input)` and `createOrderFileDownloadUrl(actorId, input)` with provider-neutral signed URL results.

- [x] **Step 1: Write failing order-file service tests**

```ts
it("allows a participant to obtain a signed upload only for an unfrozen order", async () => {
  await expect(createOrderFileUploadRequest("customer-1", validUpload, repository, storage)).resolves.toMatchObject({
    storagePath: expect.stringMatching(/^orders\/order-1\//), url: "https://signed.example/upload",
  });
});

it("does not sign a download when the attachment is absent from that participant order", async () => {
  await expect(createOrderFileDownloadUrl("customer-1", { orderId: "order-1", storagePath: "orders/order-1/other.pdf" }, repository, storage)).rejects.toThrow("附件不存在或无权访问");
});
```

- [x] **Step 2: Run the order-file unit test and verify it fails**

Run: `pnpm exec vitest run tests/unit/orders/files.test.ts`

Expected: FAIL because the provider-neutral order-file service does not exist.

- [x] **Step 3: Implement repository-backed authorization and signing**

```ts
const order = await repository.getParticipantOrder(actorId, input.orderId);
if (!order) throw new Error("无权访问该订单");
if (order.is_frozen) throw new Error("订单已被运营冻结，暂不能操作");

const storagePath = createOrderStoragePath(input);
return { storagePath, ...(await storage.createSignedUploadUrl({
  contentType: input.contentType ?? null,
  key: storagePath,
})) };
```

Extend `ParticipantOrder` with `is_frozen` and select it in both repository implementations. For download, use `repository.listAttachments(actorId, orderId)` and require an exact `storage_path` match before signing. Delete the two direct Supabase Storage functions from `lib/domain/orders/service.ts` instead of keeping a parallel path.

- [x] **Step 4: Run focused domain tests**

Run: `pnpm exec vitest run tests/unit/orders/files.test.ts tests/unit/orders/collaboration.test.ts tests/unit/orders/queries.test.ts`

Expected: PASS; stranger, frozen-order, and unattached-key cases do not receive a signature.

- [x] **Step 5: Commit the domain boundary**

```bash
git add lib/domain/orders tests/unit/orders
git commit -m "refactor(orders): route file signatures through repositories"
```

### Task 3: Update HTTP and browser upload contracts without Supabase browser storage

**Files:**
- Modify: `app/api/files/sign/route.ts`
- Modify: `app/api/files/download/route.ts`
- Modify: `components/workspace/order-file-upload.tsx`
- Modify: `tests/unit/auth/domestic-order-write-entrypoints.test.ts`
- Create: `tests/unit/workspace/order-file-upload.test.tsx`

**Interfaces:**
- Consumes: `/api/files/sign` response `{ upload: { storagePath, url, headers, expiresIn, bucket } }`.
- Produces: direct browser `fetch(upload.url, { method: "PUT", headers: upload.headers, body: file })`; hidden form values retain only file metadata and `storagePath`.

- [x] **Step 1: Write failing route-boundary and browser-upload tests**

```ts
expect(readFileSync(signRoute, "utf8")).not.toContain("createServiceClient");
expect(readFileSync(uploadComponent, "utf8")).not.toContain("createClient");
expect(fetchMock).toHaveBeenCalledWith("https://signed.example/upload", expect.objectContaining({
  body: file, headers: { "Content-Type": "application/pdf" }, method: "PUT",
}));
```

- [x] **Step 2: Run the boundary and component tests and verify they fail**

Run: `pnpm exec vitest run tests/unit/auth/domestic-order-write-entrypoints.test.ts tests/unit/workspace/order-file-upload.test.tsx`

Expected: FAIL because both routes create a service client and the browser component imports the Supabase client.

- [x] **Step 3: Switch routes and component to the signed-URL contract**

```ts
const upload = await createOrderFileUploadRequest(actor.id, await request.json());
return NextResponse.json({ upload });
```

The download route must continue redirecting only after the domain service confirms order membership and exact attachment ownership. The component must reject non-2xx PUT responses, clear hidden fields on failure, and never send provider credentials to the browser.

- [x] **Step 4: Run focused API and UI checks**

Run: `pnpm exec vitest run tests/unit/auth/domestic-order-write-entrypoints.test.ts tests/unit/workspace/order-file-upload.test.tsx && pnpm typecheck && pnpm lint -- app/api/files components/workspace lib/domain/orders tests/unit/auth tests/unit/workspace`

Expected: PASS and source checks show no Supabase client in order-file routes or browser upload code.

- [x] **Step 5: Commit HTTP/browser migration**

```bash
git add app/api/files components/workspace tests/unit/auth tests/unit/workspace
git commit -m "refactor(files): upload through provider signed URLs"
```

### Task 4: Rehearse the PostgreSQL plus COS-signing path and document the operational gate

**Files:**
- Create: `tests/integration/orders/postgres-file-storage.test.ts`
- Modify: `docs/deployment/tencent-cloud-domestic-infra-runbook.md`
- Create: `docs/agent-handoffs/2026-07-13-codex-domestic-cos-order-storage.md`

**Interfaces:**
- Consumes: the PostgreSQL schema rehearsal environment and a fake/injected storage provider.
- Produces: evidence that PostgreSQL participant authorization, frozen-order rejection, attachment ownership, and provider signing work together without a Tencent Cloud connection.

- [x] **Step 1: Write a failing PostgreSQL integration rehearsal**

```ts
it("permits a participant order attachment signature and rejects a stranger or unattached key", async () => {
  await expect(createOrderFileUploadRequest(customer, input, repository, storage)).resolves.toMatchObject({ storagePath: expect.stringContaining(order.id) });
  await expect(createOrderFileDownloadUrl(stranger, download, repository, storage)).rejects.toThrow();
});
```

- [x] **Step 2: Run the new integration test in the disposable database rehearsal**

Run: `pnpm db:domestic:rehearse-orders`

Expected: PASS for both order collaboration and order-file storage integration tests against a fresh local PostgreSQL database.

- [x] **Step 3: Complete the rehearsal fixture and operational documentation**

Document the exact pre-production gate: private bucket, CAM least privilege (`PutObject`, `GetObject`, `HeadObject` only), bucket CORS limited to the production site, production-only COS configuration, signed-URL smoke for participant and stranger, object-count/size/hash checks before real migration, and no logging of signed URLs or credentials.

- [x] **Step 4: Run all required verification**

Run: `pnpm exec vitest run tests/unit/storage/provider.test.ts tests/unit/orders/files.test.ts tests/unit/workspace/order-file-upload.test.tsx tests/integration/orders/postgres-file-storage.test.ts && pnpm db:domestic:rehearse-orders && pnpm lint && pnpm typecheck && pnpm test && pnpm build`

Expected: all selected tests, order rehearsal, lint, typecheck, full test suite, and build pass. No Tencent Cloud request is made.

- [x] **Step 5: Commit the rehearsal and handoff**

```bash
git add tests/integration/orders docs/deployment docs/agent-handoffs
git commit -m "test(storage): rehearse PostgreSQL order file governance"
```
