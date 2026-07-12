# Domestic Dispute Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move participant dispute reads, dispute opening and administrator rulings behind a backend-neutral repository with PostgreSQL transactions.

**Architecture:** A `DisputeRepository` contract separates domain validation and post-commit notifications from Supabase and PostgreSQL adapters. PostgreSQL queries enforce participant or administrator authorization in SQL, while opening and ruling transactions atomically update disputes, orders, history and audit records.

**Tech Stack:** TypeScript, Next.js, Supabase transition adapter, native `pg`, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- No production connection, deployment, backend switch or remote push.
- Do not add an evidence-upload product flow.
- Keep COS file bytes and signing outside the repository.
- Keep payment-provider refund execution outside this batch.
- Every participant read applies its actor predicate inside SQL.
- Every administrator operation verifies an active admin role in SQL.
- Notifications and business logs run only after repository success.

---

## File Map

- Create `lib/domain/disputes/repository.ts`: shared types, contract and backend factory.
- Create `lib/domain/disputes/repositories/supabase.ts`: transitional Supabase adapter.
- Create `lib/domain/disputes/repositories/postgres.ts`: PostgreSQL reads and transactions.
- Create `lib/domain/disputes/errors.ts`: stable PostgreSQL error mapping.
- Refactor `lib/domain/disputes/service.ts`: validation, repository delegation and post-commit side effects.
- Modify participant and admin dispute entrypoints to remove direct database clients.
- Modify the Supabase Playwright dispute flow to pass the transition adapter explicitly.
- Add unit, source-boundary and PostgreSQL integration tests.
- Add a pinned local rehearsal script, runbook and handoff document.

### Task 1: Contract, Domain Service And Supabase Adapter

**Files:**
- Create: `lib/domain/disputes/repository.ts`
- Create: `lib/domain/disputes/repositories/supabase.ts`
- Modify: `lib/domain/disputes/service.ts`
- Test: `tests/unit/disputes/repository-service.test.ts`
- Test: `tests/unit/disputes/service.test.ts`
- Test: `tests/unit/disputes/decision-router.test.ts`

**Interfaces:**
- Produces: `DisputeRepository`, `DisputeDecision`, `OpenOrderDisputeInput`, `getDisputeRepository()`.
- Produces repository methods `open`, `getParticipantDetail`, `listParticipantEvidence`, `listAdminDisputes`, and `resolve`.

- [ ] **Step 1: Write service RED tests with a fake repository**

```ts
const repository: DisputeRepository = {
  getParticipantDetail: vi.fn(),
  listAdminDisputes: vi.fn(),
  listParticipantEvidence: vi.fn(),
  open: vi.fn(async () => ({ id: "dispute-1", status: "open" }) as never),
  resolve: vi.fn(async () => ({
    customerId: "customer-1",
    developerId: "developer-1",
    dispute: { id: "dispute-1", status: "resolved_refund" },
    order: { id: "order-1", status: "refund_review" },
  }) as never),
};

await openOrderDispute("actor-1", "order-1", {
  reason: "Detailed dispute reason",
  requestedResolution: "refund",
}, repository);
expect(repository.open).toHaveBeenCalledWith("actor-1", "order-1", {
  reason: "Detailed dispute reason",
  requestedResolution: "refund",
});
```

- [ ] **Step 2: Run the RED tests**

Run: `pnpm exec vitest run tests/unit/disputes/repository-service.test.ts`

Expected: FAIL because the repository contract and repository-injected service signatures do not exist.

- [ ] **Step 3: Define exact contract and shared types**

```ts
export type DisputeRepository = {
  getParticipantDetail(actorId: string, disputeId: string): Promise<DisputeDetail | null>;
  listAdminDisputes(adminId: string): Promise<AdminDispute[]>;
  listParticipantEvidence(actorId: string, disputeId: string): Promise<DisputeEvidence[]>;
  open(actorId: string, orderId: string, input: OpenOrderDisputeInput): Promise<DisputeRow>;
  resolve(adminId: string, disputeId: string, decision: DisputeDecision, notes: string): Promise<ResolvedDispute>;
};
```

The factory must require `DATA_BACKEND`, construct `SupabaseDisputeRepository` for `supabase`, construct `PostgresDisputeRepository` for non-production `postgres`, and retain the existing production guard.

- [ ] **Step 4: Move current Supabase queries and writes into the adapter**

Preserve existing selected columns, RPC arguments and decision mappings. `listParticipantEvidence` must accept `actorId` and verify the parent dispute before reading evidence. `listAdminDisputes` must verify the actor has an `admin` row in `user_roles` before returning records.

- [ ] **Step 5: Refactor service functions to validate and delegate**

```ts
export async function openOrderDispute(
  actorId: string,
  orderId: string,
  input: OpenOrderDisputeInput,
  repository: DisputeRepository = getDisputeRepository(),
) {
  const reason = input.reason.trim();
  if (reason.length < 10) throw new Error("仲裁原因至少 10 个字符");
  if (!DISPUTE_DECISIONS.includes(input.requestedResolution)) throw new Error("仲裁诉求不合法");
  return repository.open(actorId, orderId, { ...input, reason });
}
```

`resolveDisputeByDecision` validates first, calls `repository.resolve`, then sends both notifications and logs `dispute.resolved`. Compatibility wrappers `resolveDisputeAsContinue`, `resolveDisputeAsAccept`, and `resolveDisputeAsFullRefund` delegate to the same repository operation.

- [ ] **Step 6: Run dispute unit tests**

Run: `pnpm exec vitest run tests/unit/disputes`

Expected: all dispute unit tests PASS.

- [ ] **Step 7: Commit the contract batch**

```bash
git add lib/domain/disputes tests/unit/disputes
git commit -m "refactor(disputes): extract repository contract"
```

### Task 2: PostgreSQL Reads, Opening And Resolution

**Files:**
- Create: `lib/domain/disputes/errors.ts`
- Create: `lib/domain/disputes/repositories/postgres.ts`
- Test: `tests/unit/disputes/postgres-repository.test.ts`

**Interfaces:**
- Consumes: `DisputeRepository` and shared row/result types from Task 1.
- Produces: `PostgresDisputeRepository` implementing every contract method.

- [ ] **Step 1: Write RED SQL-boundary tests**

Assert participant detail and evidence SQL contain joins to `orders` and both `customer_id=$1` and `developer_id=$1`. Assert admin list SQL joins `profiles` and `user_roles` with `role='admin'` and `not is_suspended`.

- [ ] **Step 2: Write RED transaction tests**

Use a fake connectable executor to verify opening runs actor check, `FOR UPDATE`, dispute insert, order update and history insert in that order. Verify each ruling maps to the required dispute/order statuses and inserts history plus audit before commit.

- [ ] **Step 3: Run PostgreSQL repository RED tests**

Run: `pnpm exec vitest run tests/unit/disputes/postgres-repository.test.ts`

Expected: FAIL because `PostgresDisputeRepository` does not exist.

- [ ] **Step 4: Implement stable error mapping**

```ts
export async function runDisputeOperation<T>(operation: string, callback: () => Promise<T>) {
  try {
    return await callback();
  } catch (error) {
    const value = error as { code?: string; message?: string };
    if (value.message?.startsWith("dispute_")) throw error;
    if (value.code?.startsWith("08")) throw new Error("dispute_database_unavailable", { cause: error });
    throw new Error("dispute_repository_failed", { cause: error });
  }
}
```

- [ ] **Step 5: Implement participant and administrator reads**

Use explicit columns and parameterized SQL. Participant evidence must join `dispute_evidence -> disputes -> orders` in one statement. Administrator list must return no rows unless the supplied actor is an active admin.

- [ ] **Step 6: Implement the opening transaction**

Lock the order, validate actor/status/frozen state, insert the unique dispute, update order status/version, then insert history. Return the inserted dispute.

- [ ] **Step 7: Implement the ruling transaction**

Use this exact mapping:

```ts
const resolution = {
  continue: { dispute: "resolved_continue", order: "in_progress" },
  accept: { dispute: "resolved_accept", order: "accepted" },
  refund: { dispute: "resolved_refund", order: "refund_review" },
} as const;
```

Verify admin, lock dispute, lock order, validate open/investigating and disputed states, update order and dispute, insert history and audit, and return both participant IDs.

- [ ] **Step 8: Run repository tests and commit**

Run: `pnpm exec vitest run tests/unit/disputes/postgres-repository.test.ts tests/unit/disputes/repository-service.test.ts`

Expected: PASS.

```bash
git add lib/domain/disputes tests/unit/disputes
git commit -m "feat(disputes): add PostgreSQL repository"
```

### Task 3: Runtime Entrypoints And Source Boundaries

**Files:**
- Modify: `app/api/orders/[id]/disputes/route.ts`
- Modify: `app/(workspace)/workspace/disputes/[id]/page.tsx`
- Modify: `app/admin/disputes/page.tsx`
- Modify: `tests/e2e/dispute-flow.spec.ts`
- Modify: `tests/unit/auth/domestic-order-read-entrypoints.test.ts`
- Modify: `tests/unit/auth/domestic-order-write-entrypoints.test.ts`
- Create: `tests/unit/disputes/postgres-entrypoints.test.ts`

**Interfaces:**
- Consumes: repository-backed domain functions from Task 1.
- Produces: dispute runtime entrypoints with no direct Supabase client creation.

- [ ] **Step 1: Write source-boundary RED tests**

For all three migrated entrypoints, require imports from `@/lib/domain/disputes/service` and reject `createServiceClient`, `.from(` and `.rpc(`. Preserve `requireRequestActor` for participant entrypoints and `requireAdmin` for the admin page.

- [ ] **Step 2: Run source-boundary RED tests**

Run: `pnpm exec vitest run tests/unit/disputes/postgres-entrypoints.test.ts tests/unit/auth/domestic-order-read-entrypoints.test.ts tests/unit/auth/domestic-order-write-entrypoints.test.ts`

Expected: FAIL because the entrypoints still create Supabase service clients.

- [ ] **Step 3: Switch participant entrypoints**

Call `openOrderDispute(actor.id, id, input)`, `getWorkspaceDisputeDetail(actor.id, id)`, and `listWorkspaceDisputeEvidence(actor.id, id)` without passing a database client.

- [ ] **Step 4: Switch the administrator page**

Call `listAdminDisputes(admin.id)` and `resolveDisputeByDecision({ adminId, decision, disputeId, notes })` without passing a database client.

Update `tests/e2e/dispute-flow.spec.ts` to construct `SupabaseDisputeRepository(admin)` and inject it into the repository-backed open and refund compatibility functions. This keeps the explicit Supabase end-to-end fixture while production entrypoints remain backend-neutral.

- [ ] **Step 5: Run entrypoint and dispute tests, then commit**

Run: `pnpm exec vitest run tests/unit/disputes tests/unit/auth/domestic-order-read-entrypoints.test.ts tests/unit/auth/domestic-order-write-entrypoints.test.ts`

Expected: PASS.

```bash
git add app/api/orders app/admin/disputes 'app/(workspace)/workspace/disputes' tests/unit tests/e2e/dispute-flow.spec.ts
git commit -m "refactor(disputes): switch runtime entrypoints"
```

### Task 4: PostgreSQL Rehearsal, Runbook And Handoff

**Files:**
- Create: `tests/integration/disputes/postgres-workflow.test.ts`
- Create: `scripts/run-domestic-dispute-rehearsal.mjs`
- Modify: `package.json`
- Create: `docs/deployment/domestic-dispute-repository-runbook.md`
- Create: `docs/agent-handoffs/2026-07-12-codex-domestic-dispute-repository.md`

**Interfaces:**
- Consumes: `PostgresDisputeRepository` and existing demand, developer, quote repositories.
- Produces: `pnpm run db:domestic:rehearse-disputes`.

- [ ] **Step 1: Write the skipped-by-default integration test**

Require `DOMESTIC_DISPUTE_TEST_DATABASE_URL` to target only `localhost`, `127.0.0.1` or `::1`, database `mshcode_domestic_dispute_test`, with no URL query. Create customer, developer, outsider and administrator identities; create an order; open a dispute; seed one evidence metadata row; prove outsider isolation; resolve refund; verify one history row for opening, one for ruling, one audit record and rejection of a second ruling.

- [ ] **Step 2: Add the pinned PostgreSQL 17 rehearsal script**

Clone the established marketplace/order rehearsal safety pattern. The script creates an isolated Docker database, applies domestic migrations, runs the integration test with the application role URL, prints:

```text
domestic_dispute_rehearsal_passed
role=application participant_scope=verified evidence_scope=verified ruling_atomicity=verified audit=verified
```

and removes the container in `finally`.

- [ ] **Step 3: Add package command and operational docs**

```json
"db:domestic:rehearse-disputes": "node scripts/run-domestic-dispute-rehearsal.mjs"
```

Document local-only prerequisites, command, expected output, failure handling, excluded COS/payment boundaries and explicit prohibition on production URLs.

- [ ] **Step 4: Run targeted and full validation**

Run in order:

```bash
pnpm exec vitest run tests/unit/disputes tests/unit/auth/domestic-order-read-entrypoints.test.ts tests/unit/auth/domestic-order-write-entrypoints.test.ts
DATA_BACKEND=supabase pnpm lint
DATA_BACKEND=supabase pnpm typecheck
DATA_BACKEND=supabase pnpm test
DATA_BACKEND=supabase pnpm build
pnpm run db:domestic:rehearse-disputes
git diff --check
```

Expected: every command exits `0`; the rehearsal prints both success lines.

- [ ] **Step 5: Update handoff evidence and commit**

Record exact test counts, page count, rehearsal output, remaining Storage/payment boundaries and the next recommended repository batch.

```bash
git add package.json scripts tests/integration/disputes docs/deployment docs/agent-handoffs docs/superpowers/plans/2026-07-12-domestic-dispute-repository.md
git commit -m "test(disputes): rehearse PostgreSQL workflow"
```

## Plan Self-Review

- Every design requirement maps to one task.
- Contract names and method signatures are consistent across tasks.
- Opening and ruling transactions have deterministic lock and write order.
- Participant evidence authorization is enforced inside its SQL query.
- Admin role verification remains defense in depth behind `requireAdmin`.
- COS signing and provider refund execution remain outside the batch.
