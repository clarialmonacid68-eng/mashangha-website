# Domestic Financial Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move active no-settlement completion and historical full-refund workflows behind a backend-neutral financial repository with short PostgreSQL transactions around, but never across, provider calls.

**Architecture:** A `FinancialRepository` exposes one completion transaction plus refund preparation/finalization transactions. Domain services own validation, the external `PaymentProvider` call and post-commit notifications; Supabase remains a transition adapter while PostgreSQL enforces actors, administrators, states and profit-share guards in SQL.

**Tech Stack:** TypeScript, Next.js, native `pg`, Supabase transition adapter, PostgreSQL 17, Vitest, Docker, existing `PaymentProvider` and `MockPaymentProvider`.

## Global Constraints

- Keep public payment and mock-confirmation routes HTTP `410`.
- Do not create payments or profit shares for new orders.
- Do not call WeChat Pay or any real provider.
- Do not hold a database transaction during `provider.refund`.
- Verify active customer/admin actors in SQL.
- Block ordinary refunds when a profit share is already `succeeded`.
- No production connection, deployment, backend switch or remote push.

---

## File Map

- Create `lib/domain/finance/repository.ts`: financial contract, result types and backend factory.
- Create `lib/domain/finance/repositories/supabase.ts`: transition adapter.
- Create `lib/domain/finance/repositories/postgres.ts`: native transactions.
- Create `lib/domain/finance/errors.ts`: stable PostgreSQL error mapping.
- Create `lib/domain/orders/completion.ts`: backend-neutral completion service and notifications.
- Refactor `lib/domain/refunds/service.ts`: three-stage refund orchestration.
- Modify active order/admin actions and source-boundary tests.
- Add unit tests, PostgreSQL workflow rehearsal, runbook and handoff.

### Task 1: Contract And Domain Services

**Files:**
- Create: `lib/domain/finance/repository.ts`
- Create: `lib/domain/orders/completion.ts`
- Modify: `lib/domain/refunds/service.ts`
- Test: `tests/unit/finance/service.test.ts`

**Interfaces:**
- Produces `FinancialRepository`, `PreparedRefund`, `FinalizeRefundOutcome`, `FinalizeRefundResult` and `getFinancialRepository()`.
- Produces `completeAcceptedOrderWithoutPlatformSettlementForCustomer(actorId, orderId, repository?)`.
- Produces `executeOrderRefund(provider, input, repository?)`.

- [ ] **Step 1: Write completion and refund RED tests with a fake repository**

```ts
const repository: FinancialRepository = {
  completeAcceptedWithoutSettlement: vi.fn(async () => ({
    customerId: "customer-1",
    developerId: "developer-1",
    order: { id: "order-1", status: "completed" },
  }) as never),
  prepareFullRefund: vi.fn(async () => ({
    amountCents: 120000,
    customerId: "customer-1",
    developerId: "developer-1",
    kind: "call_provider",
    platformRefundNo: "mock-refund-order-1",
    providerPaymentId: "mock-pay-1",
    refundId: "refund-1",
  })),
  finalizeFullRefund: vi.fn(async () => ({
    customerId: "customer-1",
    developerId: "developer-1",
    orderId: "order-1",
    orderStatus: "refunded",
    refundId: "refund-1",
    refundStatus: "succeeded",
  })),
};
```

Assert completion delegates actor/order. Assert refund calls `prepareFullRefund`, then `provider.refund`, then `finalizeFullRefund` in order. Add provider success, non-success, exception and `already_succeeded` tests. Assert blank reasons fail before repository access.

- [ ] **Step 2: Run service RED tests**

Run: `pnpm exec vitest run tests/unit/finance/service.test.ts`

Expected: FAIL because the contract and services do not exist.

- [ ] **Step 3: Define exact contract types**

```ts
export type PreparedRefund =
  | {
      kind: "call_provider";
      refundId: string;
      amountCents: number;
      platformRefundNo: string;
      providerPaymentId: string;
      customerId: string;
      developerId: string;
    }
  | {
      kind: "already_succeeded";
      refundId: string;
      orderId: string;
      customerId: string;
      developerId: string;
    };

export type FinancialRepository = {
  completeAcceptedWithoutSettlement(actorId: string, orderId: string): Promise<CompletedWithoutSettlement>;
  prepareFullRefund(adminId: string, orderId: string, reason: string): Promise<PreparedRefund>;
  finalizeFullRefund(adminId: string, refundId: string, outcome: FinalizeRefundOutcome): Promise<FinalizeRefundResult>;
};
```

The factory mirrors existing `DATA_BACKEND` selection and production guards.

- [ ] **Step 4: Implement backend-neutral services**

Completion calls the repository, sends customer/developer notifications and logs `order.completed_without_platform_settlement` after success.

Refund trims the reason, prepares, skips the provider for `already_succeeded`, seeds a seedable mock provider, calls:

```ts
await provider.refund({
  amountCents: prepared.amountCents,
  idempotencyKey: prepared.platformRefundNo,
  paymentProviderId: prepared.providerPaymentId,
  reason,
});
```

It then finalizes `succeeded: true` only when the provider returns `status === "succeeded"`; exceptions and other statuses finalize failure. Notify both participants only after successful finalization and log both outcomes.

- [ ] **Step 5: Run service tests and commit**

Run: `pnpm exec vitest run tests/unit/finance/service.test.ts tests/unit/refunds/policy.test.ts`

Expected: PASS.

```bash
git add lib/domain/finance lib/domain/orders/completion.ts lib/domain/refunds/service.ts tests/unit/finance
git commit -m "refactor(finance): extract repository contract"
```

### Task 2: Supabase Adapter And PostgreSQL Transactions

**Files:**
- Create: `lib/domain/finance/repositories/supabase.ts`
- Create: `lib/domain/finance/repositories/postgres.ts`
- Create: `lib/domain/finance/errors.ts`
- Modify: `lib/domain/finance/repository.ts`
- Test: `tests/unit/finance/postgres-repository.test.ts`

**Interfaces:**
- Consumes the Task 1 contract.
- Produces complete `SupabaseFinancialRepository` and `PostgresFinancialRepository` implementations.

- [ ] **Step 1: Write PostgreSQL RED tests**

Use a fake connectable executor. Assert:

- completion checks active customer, locks the order, updates `accepted -> completed`, and inserts history before commit;
- preparation checks admin, locks order/payment/share, rejects succeeded shares, upserts one refund, moves `refund_review -> refunding`, and writes history/audit;
- successful finalization writes refund, `refunding -> refunded`, history and audit atomically;
- failed finalization writes refund, `refunding -> refund_review`, history and audit atomically;
- repeated matching finalization is idempotent and a conflicting outcome is rejected.

- [ ] **Step 2: Run PostgreSQL RED tests**

Run: `pnpm exec vitest run tests/unit/finance/postgres-repository.test.ts`

Expected: FAIL because PostgreSQL implementation does not exist.

- [ ] **Step 3: Implement stable financial error mapping**

```ts
if (value.message?.startsWith("financial_")) throw error;
if (value.code?.startsWith("08")) {
  throw new Error("financial_database_unavailable", { cause: error });
}
throw new Error("financial_repository_failed", { cause: error });
```

- [ ] **Step 4: Implement PostgreSQL completion transaction**

Verify actor, lock order, enforce customer/frozen/accepted constraints, update status/completed timestamp/version, insert status history, and return the full updated order plus participant IDs.

- [ ] **Step 5: Implement PostgreSQL preparation transaction**

Use deterministic order: admin verification, order lock, latest succeeded payment lock, profit-share lock, refund lookup/lock. Apply the exact retry/idempotency rules from the design. Insert or update the refund to `processing`, transition the order to `refunding`, then insert history and `refund.started` audit in the same transaction.

- [ ] **Step 6: Implement PostgreSQL finalization transaction**

Lock refund before order. Map:

```ts
const state = outcome.succeeded
  ? { refund: "succeeded", order: "refunded", action: "refund.succeeded" }
  : { refund: "failed", order: "refund_review", action: "refund.failed" };
```

Store provider refund ID, update both rows, insert history and audit, then return participant IDs and statuses.

- [ ] **Step 7: Implement Supabase transition adapter**

Move the current Supabase checks/writes into the same three contract methods. Explicitly verify customer/admin and preserve the provider boundary. Do not add new payment/share creation behavior.

- [ ] **Step 8: Run repository and service tests, then commit**

Run: `pnpm exec vitest run tests/unit/finance tests/unit/refunds/policy.test.ts`

Expected: PASS.

```bash
git add lib/domain/finance tests/unit/finance
git commit -m "feat(finance): add PostgreSQL transactions"
```

### Task 3: Runtime Cutover And Closed-Payment Boundaries

**Files:**
- Modify: `app/(workspace)/workspace/orders/[id]/page.tsx`
- Modify: `app/admin/orders/page.tsx`
- Modify: `tests/unit/auth/domestic-order-read-entrypoints.test.ts`
- Modify: `tests/unit/auth/domestic-order-write-entrypoints.test.ts`
- Modify: `tests/unit/auth/domestic-order-write-services.test.ts`
- Create: `tests/unit/finance/postgres-entrypoints.test.ts`
- Modify Supabase integration callers of the old completion/refund signatures as reported by `rg` and typecheck.

**Interfaces:**
- Consumes Task 1 services and Task 2 adapters.
- Produces active actions without concrete Supabase finance clients while preserving closed payment routes.

- [ ] **Step 1: Write source-boundary RED tests**

Assert order completion imports `@/lib/domain/orders/completion` and does not create a service client. Assert admin refund calls `executeOrderRefund(new MockPaymentProvider(), input)` without a Supabase argument. Assert both API routes retain HTTP `410`, the pay page remains redirect-only, and none of these three files imports an active financial service:

- `app/api/orders/[id]/pay/route.ts`;
- `app/api/payments/mock/confirm/route.ts`;
- `app/(workspace)/workspace/orders/[id]/pay/page.tsx` (redirect-only and no reopening UI).

- [ ] **Step 2: Run source-boundary RED tests**

Run: `pnpm exec vitest run tests/unit/finance/postgres-entrypoints.test.ts`

Expected: FAIL because active actions still pass Supabase clients.

- [ ] **Step 3: Switch active actions**

Call completion with `(actor.id, orderId)`. Call refund with `(new MockPaymentProvider(), { adminId, orderId, reason })`. Keep the admin page's separate service client for list/freeze operations.

- [ ] **Step 4: Update explicit Supabase integration callers**

Construct `SupabaseFinancialRepository` in tests that intentionally exercise Supabase and inject it into the new services. Remove old concrete-client finance signatures from source tests.

- [ ] **Step 5: Run targeted tests and typecheck, then commit**

Run:

```bash
pnpm exec vitest run tests/unit/finance tests/unit/auth/domestic-order-write-entrypoints.test.ts tests/unit/auth/domestic-order-write-services.test.ts
DATA_BACKEND=supabase pnpm typecheck
```

Expected: PASS.

```bash
git add app tests lib/domain/orders/service.ts
git commit -m "refactor(finance): switch active runtime actions"
```

### Task 4: PostgreSQL Rehearsal, Runbook And Handoff

**Files:**
- Create: `tests/integration/finance/postgres-workflow.test.ts`
- Create: `scripts/run-domestic-financial-rehearsal.mjs`
- Modify: `package.json`
- Create: `docs/deployment/domestic-financial-repository-runbook.md`
- Create: `docs/agent-handoffs/2026-07-13-codex-domestic-financial-repository.md`
- Modify: `docs/superpowers/plans/2026-07-13-domestic-financial-repository.md`

**Interfaces:**
- Produces `pnpm run db:domestic:rehearse-finance`.

- [ ] **Step 1: Write skipped-by-default PostgreSQL workflow test**

Require `DOMESTIC_FINANCIAL_TEST_DATABASE_URL` to use only a local host, database `mshcode_domestic_financial_test`, and no query parameters. With the application role:

- create customer, developer and administrator identities;
- complete one accepted order without creating payment/share records;
- reject non-customer completion;
- seed a historical succeeded payment for a `refund_review` order;
- execute a successful mock refund and verify order/refund/history/audit consistency;
- verify repeated finalization is idempotent;
- create another order with a succeeded profit share and verify preparation is blocked;
- exercise a failed finalization and verify return to `refund_review`.

- [ ] **Step 2: Add pinned PostgreSQL 17 rehearsal script**

Follow the existing disposable-container safety pattern and print:

```text
domestic_financial_rehearsal_passed
role=application completion_atomicity=verified provider_boundary=verified refund_atomicity=verified share_guard=verified payment_routes=closed
```

- [ ] **Step 3: Add package command and documentation**

```json
"db:domestic:rehearse-finance": "node scripts/run-domestic-financial-rehearsal.mjs"
```

Document local-only execution, expected output, transaction/provider boundary, closed payment routes, excluded real funds and production prohibition.

- [ ] **Step 4: Run full validation**

Run in order:

```bash
DATA_BACKEND=supabase pnpm lint
DATA_BACKEND=supabase pnpm typecheck
DATA_BACKEND=supabase pnpm test
DATA_BACKEND=supabase pnpm build
pnpm run db:domestic:rehearse-finance
git diff --check
```

Expected: every command exits `0`; rehearsal prints both success lines.

- [ ] **Step 5: Record evidence and commit**

Update the handoff with exact test/page counts, rehearsal output, closed payment status, remaining Product/Admin/Notification/COS/SES work and next recommended batch.

```bash
git add package.json scripts tests/integration/finance docs/deployment docs/agent-handoffs docs/superpowers/plans/2026-07-13-domestic-financial-repository.md
git commit -m "test(finance): rehearse PostgreSQL workflow"
```

## Plan Self-Review

- Every active workflow in the approved design maps to a task.
- Contract signatures are consistent across services, adapters and runtime callers.
- Provider calls are outside both refund transactions.
- Profit shares are read only as a succeeded-refund guard.
- New payment and profit-share creation remain excluded.
- Payment routes remain closed and covered by source tests.
