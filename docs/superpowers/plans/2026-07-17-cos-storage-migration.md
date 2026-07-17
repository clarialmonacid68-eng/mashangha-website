# COS Storage Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (\`- [ ]\`) syntax for tracking.

**Goal:** Add a tested, server-only Tencent COS storage boundary for private order files and an offline object migration rehearsal tool without accessing production data or cloud credentials.

**Architecture:** A \`StorageProvider\` factory selects the existing Supabase transition provider or a new COS provider from \`STORAGE_PROVIDER\`. The order domain service keeps authorization and attachment ownership checks before it requests a provider signature. A separate CLI uses provider-neutral object adapters and JSONL manifests for plan, copy, and verification; live production source access is intentionally excluded.

**Tech Stack:** Next.js 16, TypeScript, Vitest, \`@supabase/supabase-js\`, \`cos-nodejs-sdk-v5\`, Node.js \`crypto\`, JSONL manifests.

## Global Constraints

- Preserve existing database \`storage_path\` values as COS object keys.
- Keep \`PAYMENT_PROVIDER=mock\`; do not add real payment behavior.
- Do not read or write production Supabase, TencentDB, COS, PM2, or Nginx.
- Never log Tencent Cloud credentials, signed URLs, application tokens, or personal data.
- \`STORAGE_PROVIDER=cos\` must fail closed; it must not fall back to Supabase.
- Private order files require order-participant and attachment ownership checks before provider signing.
- Migration tools do not delete objects and only operate on explicitly supplied local manifests/adapters.
- Use test-first red-green-refactor cycles for production code changes.

---

## File Structure

- Create \`lib/storage/types.ts\`: provider-neutral signed-request and object metadata interfaces.
- Create \`lib/storage/config.ts\`: provider selection and COS runtime validation.
- Create \`lib/storage/provider.ts\`: storage provider factory.
- Create \`lib/storage/supabase-provider.ts\`: current Supabase signed upload/download behavior behind the interface.
- Create \`lib/storage/cos-provider.ts\`: server-only COS signing, listing and metadata adapter.
- Modify \`lib/domain/orders/service.ts\`: preserve authorization while delegating storage operations.
- Create \`lib/storage/rehearsal/*\`: manifest encoding, in-memory adapter, and plan/copy/verify orchestration.
- Create \`scripts/run-cos-object-rehearsal.ts\`: local-directory CLI that cannot connect to a live production source.
- Create tests under \`tests/unit/storage/\`.
- Modify \`package.json\`, \`pnpm-lock.yaml\`, and Tencent deployment docs.

### Task 1: Provider Types And Configuration

**Files:**
- Create: \`tests/unit/storage/config.test.ts\`
- Create: \`lib/storage/types.ts\`
- Create: \`lib/storage/config.ts\`

**Interfaces:**
- Produces \`StorageProvider\`, \`StorageObject\`, \`SignedUploadRequest\`, \`getStorageProvider()\`, and \`getStorageRuntimeConfig()\`.
- \`StorageProvider.createSignedUploadRequest\` returns \`Promise<SignedUploadRequest>\`; \`createSignedDownloadUrl\` returns \`Promise<string>\`.

- [x] **Step 1: Write the failing configuration tests**

~~~ts
import { afterEach, describe, expect, it, vi } from "vitest";

import { getStorageRuntimeConfig } from "@/lib/storage/config";

afterEach(() => vi.unstubAllEnvs());

describe("getStorageRuntimeConfig", () => {
  it("uses Supabase when no provider is configured", () => {
    expect(getStorageRuntimeConfig()).toEqual({ provider: "supabase" });
  });

  it("requires COS credentials and a private bucket", () => {
    vi.stubEnv("STORAGE_PROVIDER", "cos");
    expect(() => getStorageRuntimeConfig()).toThrow("COS 存储配置不完整");
  });

  it("rejects an unknown provider", () => {
    vi.stubEnv("STORAGE_PROVIDER", "unknown");
    expect(() => getStorageRuntimeConfig()).toThrow("不支持的存储服务");
  });
});
~~~

- [x] **Step 2: Run the test to verify it fails**

Run: \`corepack pnpm vitest run tests/unit/storage/config.test.ts\`

Expected: FAIL because \`@/lib/storage/config\` does not exist.

- [x] **Step 3: Implement the minimal types and configuration reader**

~~~ts
export type StorageProviderName = "cos" | "supabase";

export type StorageRuntimeConfig =
  | { provider: "supabase" }
  | {
      bucket: string;
      downloadExpiresIn: number;
      provider: "cos";
      region: string;
      secretId: string;
      secretKey: string;
      uploadExpiresIn: number;
    };
~~~

Implement \`getStorageRuntimeConfig()\` to normalize a missing provider to \`supabase\`, accept only \`supabase\` or \`cos\`, require the COS secret ID, secret key, private bucket, and region, and reject non-positive expiry values.

- [x] **Step 4: Run the configuration tests to verify they pass**

Run: \`corepack pnpm vitest run tests/unit/storage/config.test.ts\`

Expected: PASS with 3 tests.

- [x] **Step 5: Commit the provider boundary**

~~~bash
git add lib/storage/config.ts lib/storage/provider.ts lib/storage/types.ts tests/unit/storage/config.test.ts
git commit -m "feat(storage): add provider configuration boundary"
~~~

### Task 2: Supabase And COS Signing Providers

**Files:**
- Create: \`tests/unit/storage/providers.test.ts\`
- Create: \`lib/storage/provider.ts\`
- Create: \`lib/storage/supabase-provider.ts\`
- Create: \`lib/storage/cos-provider.ts\`
- Modify: \`lib/storage/provider.ts\`
- Modify: \`package.json\`
- Modify: \`pnpm-lock.yaml\`

**Interfaces:**
- Consumes \`StorageRuntimeConfig\` and \`StorageProvider\` from Task 1.
- Produces a factory that selects exactly one provider and an adapter that signs order-file upload/download requests.

- [x] **Step 1: Write failing provider behavior tests**

~~~ts
it("does not create a Supabase provider when COS is selected", () => {
  vi.stubEnv("STORAGE_PROVIDER", "cos");
  vi.stubEnv("TENCENTCLOUD_COS_SECRET_ID", "id");
  vi.stubEnv("TENCENTCLOUD_COS_SECRET_KEY", "key");
  vi.stubEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET", "private-123");
  vi.stubEnv("TENCENTCLOUD_COS_REGION", "ap-beijing");

  expect(() => getStorageProvider({ supabase: undefined })).not.toThrow();
});

it("passes the stable key and configured expiry to COS signing", async () => {
  const signUrl = vi.fn().mockResolvedValue("https://cos.example/signed");
  const provider = createCosStorageProvider(cosClientWith(signUrl), cosConfig);

  await expect(provider.createSignedDownloadUrl({
    bucket: "order-files",
    expiresIn: 300,
    key: "orders/order-1/file.pdf",
  })).resolves.toBe("https://cos.example/signed");

  expect(signUrl).toHaveBeenCalledWith(expect.objectContaining({
    Key: "orders/order-1/file.pdf",
    Method: "GET",
    Sign: true,
  }));
});
~~~

- [x] **Step 2: Run the provider tests to verify they fail**

Run: \`corepack pnpm vitest run tests/unit/storage/providers.test.ts\`

Expected: FAIL because provider implementations do not exist.

- [x] **Step 3: Add the COS SDK and implement both providers**

Run: \`corepack pnpm add cos-nodejs-sdk-v5\`

Implement \`createSupabaseStorageProvider(service)\` using the current \`createSignedUploadUrl\` and \`createSignedUrl\` calls. Implement \`createCosStorageProvider(client, config)\` with server-only COS methods for signed GET/PUT, \`headObject\`, and paginated \`getBucket\`. Map \`order-files\` to the configured private bucket. Inject the COS client factory so unit tests never load credentials or send network requests.

- [x] **Step 4: Run provider tests to verify they pass**

Run: \`corepack pnpm vitest run tests/unit/storage/providers.test.ts\`

Expected: PASS; COS calls are mocked and no network request is made.

- [x] **Step 5: Commit provider implementations**

~~~bash
git add lib/storage package.json pnpm-lock.yaml tests/unit/storage/providers.test.ts
git commit -m "feat(storage): add COS signed URL provider"
~~~

### Task 3: Preserve Order Authorization While Switching Storage Providers

**Files:**
- Create: \`tests/unit/orders/storage-provider-boundary.test.ts\`
- Create: \`tests/unit/components/order-file-upload.test.tsx\`
- Modify: \`lib/domain/orders/service.ts\`
- Modify: \`app/api/files/sign/route.ts\`
- Modify: \`app/api/files/download/route.ts\`
- Modify: \`components/workspace/order-file-upload.tsx\`

**Interfaces:**
- Consumes \`getStorageProvider({ supabase: service })\` from Task 2.
- Produces an upload discriminated union: \`{ kind: "supabase", bucket, storagePath, token }\` or \`{ kind: "url", storagePath, uploadUrl }\`; downloads remain \`{ expiresIn, signedUrl }\`.

- [x] **Step 1: Write failing authorization-before-signing tests**

~~~ts
it("does not request an upload signature for a nonparticipant", async () => {
  const provider = { createSignedUploadRequest: vi.fn() } as StorageProvider;

  await expect(createOrderFileUploadRequest(service, "stranger", input, provider))
    .rejects.toThrow("无权访问该订单");

  expect(provider.createSignedUploadRequest).not.toHaveBeenCalled();
});

it("checks the attachment row before requesting a download signature", async () => {
  const provider = { createSignedDownloadUrl: vi.fn() } as StorageProvider;

  await expect(createOrderFileDownloadUrl(service, "customer", {
    orderId: "order-1",
    storagePath: "orders/order-1/unknown.pdf",
  }, provider)).rejects.toThrow("附件不存在或无权访问");

  expect(provider.createSignedDownloadUrl).not.toHaveBeenCalled();
});

it("uploads a COS-signed URL with PUT and preserves the returned storage path", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ upload: {
      kind: "url",
      storagePath: "orders/order-1/file.pdf",
      uploadUrl: "https://cos.example/upload",
    } }), { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  render(<OrderFileUpload orderId="order-1" />);
  fireEvent.change(screen.getByLabelText("附件"), { target: { files: [new File(["x"], "file.pdf", {
    type: "application/pdf",
  })] } });

  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
    "https://cos.example/upload",
    expect.objectContaining({ method: "PUT" }),
  ));
  expect(screen.getByDisplayValue("orders/order-1/file.pdf")).toBeInTheDocument();
});
~~~

- [x] **Step 2: Run the order boundary test to verify it fails**

Run: \`corepack pnpm vitest run tests/unit/orders/storage-provider-boundary.test.ts\`

Expected: FAIL because services do not accept a provider argument.

- [x] **Step 3: Refactor domain storage calls without weakening checks**

Add an optional provider dependency as the final service argument for unit tests; production callers obtain it through \`getStorageProvider({ supabase: service })\`. Keep \`assertCanAccessOrder\`, \`assertOrderNotFrozen\`, and the attachment query before any provider method. Return an explicit upload kind so the client cannot mistake a COS URL for a Supabase token. In \`OrderFileUpload\`, add \`aria-label="附件"\` to the file input, retain the existing Supabase SDK call for \`kind: "supabase"\`; for \`kind: "url"\`, call \`fetch(uploadUrl, { body: file, headers: { "Content-Type": file.type || "application/octet-stream" }, method: "PUT" })\` and require an OK response. Do not instantiate a Supabase browser client in the COS branch.

- [x] **Step 4: Run focused tests to verify they pass**

Run: \`corepack pnpm vitest run tests/unit/orders/storage-provider-boundary.test.ts tests/unit/components/order-file-upload.test.tsx tests/integration/orders/collaboration.test.ts\`

Expected: unit tests PASS; the integration test remains skipped unless local Supabase test credentials are configured.

- [x] **Step 5: Commit the order storage refactor**

~~~bash
git add app/api/files/sign/route.ts app/api/files/download/route.ts components/workspace/order-file-upload.tsx lib/domain/orders/service.ts tests/unit/components/order-file-upload.test.tsx tests/unit/orders/storage-provider-boundary.test.ts
git commit -m "feat(orders): route private files through storage provider"
~~~

### Task 4: Deterministic Offline Object Rehearsal

**Files:**
- Create: \`tests/unit/storage/rehearsal.test.ts\`
- Create: \`tests/unit/storage/file-system-store.test.ts\`
- Create: \`lib/storage/rehearsal/types.ts\`
- Create: \`lib/storage/rehearsal/manifest.ts\`
- Create: \`lib/storage/rehearsal/runner.ts\`
- Create: \`lib/storage/rehearsal/in-memory-store.ts\`
- Create: \`lib/storage/rehearsal/file-system-store.ts\`

**Interfaces:**
- Consumes \`StorageObject\` from Task 1.
- Produces \`createPlan\`, \`copyManifest\`, and \`verifyManifest\` that accept explicit adapters and never construct an application provider.

- [ ] **Step 1: Write failing rehearsal tests**

~~~ts
it("writes a sorted deterministic plan without mutating the target", async () => {
  const source = new InMemoryObjectStore([
    object("orders/b.txt", "b"),
    object("orders/a.txt", "a"),
  ]);
  const target = new InMemoryObjectStore();

  const plan = await createPlan(source, { prefix: "orders/" });

  expect(plan.objects.map((entry) => entry.key)).toEqual([
    "orders/a.txt",
    "orders/b.txt",
  ]);
  expect(await target.list()).toEqual([]);
});

it("fails verification when a sampled SHA-256 differs", async () => {
  const source = new InMemoryObjectStore([object("orders/a.txt", "source")]);
  const target = new InMemoryObjectStore([object("orders/a.txt", "target")]);

  await expect(verifyManifest(source, target, await createPlan(source)))
    .rejects.toThrow("对象摘要不一致");
});
~~~

- [ ] **Step 2: Run rehearsal tests to verify they fail**

Run: \`corepack pnpm vitest run tests/unit/storage/rehearsal.test.ts\`

Expected: FAIL because rehearsal modules do not exist.

- [ ] **Step 3: Implement manifest, copy, and verification primitives**

Represent manifest lines as \`{ key, sizeBytes, sourceEtag }\`. Sort keys lexicographically, reject duplicates, and compute SHA-256 from adapter bytes only during verification samples. Add a local \`FileSystemObjectStore(root)\` that rejects symlinks and keys escaping \`root\`; it maps normalized relative paths to adapter objects. \`copyManifest\` copies only absent or size-different keys, never deletes, and returns \`copied\` or \`unchanged\`. \`verifyManifest\` compares counts, total bytes, every key, and a deterministic sample selected from the sorted keys; throw specific Chinese errors for missing, size, and digest mismatches.

- [ ] **Step 4: Run rehearsal tests to verify they pass**

Run: \`corepack pnpm vitest run tests/unit/storage/rehearsal.test.ts tests/unit/storage/file-system-store.test.ts\`

Expected: PASS for deterministic plan, idempotent copy, duplicate rejection, missing object, byte mismatch, digest mismatch, local key normalization, and symlink rejection coverage.

- [ ] **Step 5: Commit rehearsal primitives**

~~~bash
git add lib/storage/rehearsal tests/unit/storage/rehearsal.test.ts tests/unit/storage/file-system-store.test.ts
git commit -m "feat(storage): add offline object rehearsal checks"
~~~

### Task 5: Local-Only CLI, Documentation, And Full Verification

**Files:**
- Create: \`tests/unit/storage/rehearsal-cli.test.ts\`
- Create: \`scripts/run-cos-object-rehearsal.ts\`
- Modify: \`package.json\`
- Modify: \`pnpm-lock.yaml\`
- Modify: \`docs/deployment/generated/tencent-cloud-domestic-env.example\`
- Modify: \`docs/deployment/tencent-cloud-domestic-infra-runbook.md\`

**Interfaces:**
- Consumes Task 4 manifest primitives through \`tsx\`, which executes the TypeScript CLI without compiling application code.
- Produces \`pnpm storage:cos:rehearse -- --mode plan|copy|verify\` with only local \`--source-root\`, \`--target-root\`, and \`--report-dir\` paths.

- [ ] **Step 1: Write failing CLI safety tests**

~~~ts
it("rejects a mode that is not plan, copy, or verify", async () => {
  await expect(runCli(["--mode", "production-copy"]))
    .rejects.toThrow("不支持的预演模式");
});

it("rejects a report directory outside the configured local root", async () => {
  await expect(runCli([
    "--mode", "plan",
    "--source-root", fixturePath,
    "--report-dir", "/tmp/unapproved",
  ])).rejects.toThrow("预演报告目录不安全");
});
~~~

- [ ] **Step 2: Run CLI tests to verify they fail**

Run: \`corepack pnpm vitest run tests/unit/storage/rehearsal-cli.test.ts\`

Expected: FAIL because the CLI runner does not exist.

- [ ] **Step 3: Implement the local-only CLI and document guardrails**

Add \`tsx\` as a development dependency. Parse arguments without shell interpolation. Require a \`COS_REHEARSAL_ROOT\` directory; resolve every source, target, and report path beneath it; create report directories with mode \`0700\`; write JSONL manifests and summary JSON. Use \`FileSystemObjectStore\` for local directories only. Reject URLs, environment-selected production modes, empty source directories, symlinks, and paths outside the root. Add a package script and document that live source and COS operations are unavailable until separate read-only export approval and secret-management setup exist.

- [ ] **Step 4: Run CLI and full storage verification**

Run: \`corepack pnpm vitest run tests/unit/storage && corepack pnpm lint && corepack pnpm typecheck\`

Expected: all storage tests, lint, and typecheck PASS without contacting a cloud service.

- [ ] **Step 5: Commit the CLI and operational documentation**

~~~bash
git add docs/deployment/generated/tencent-cloud-domestic-env.example docs/deployment/tencent-cloud-domestic-infra-runbook.md package.json pnpm-lock.yaml scripts/run-cos-object-rehearsal.ts tests/unit/storage/rehearsal-cli.test.ts
git commit -m "feat(storage): add local COS rehearsal command"
~~~

## Final Verification

- [ ] Run \`corepack pnpm vitest run tests/unit/storage tests/unit/orders/storage-provider-boundary.test.ts\`.
- [ ] Run \`corepack pnpm lint\`.
- [ ] Run \`corepack pnpm typecheck\`.
- [ ] Run \`git diff --check\` and verify no credentials, production endpoints, or unexpected files are present.
- [ ] Confirm no command in the implementation reads production Supabase data, calls Tencent COS, or changes PM2/Nginx.
