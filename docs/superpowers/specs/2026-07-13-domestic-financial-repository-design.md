# Domestic Financial Repository Design

Date: 2026-07-13

## Goal

Move the currently active financial-record workflows behind backend-neutral repositories so domestic PostgreSQL can complete accepted orders without platform settlement and process eligible historical mock refunds without runtime Supabase database access.

The batch migrates:

- customer confirmation of an accepted order without platform settlement;
- administrator execution of a full refund for an eligible historical successful payment;
- payment and profit-share checks required to decide refund eligibility;
- refund, order status history and audit records produced by the refund workflow.

## Safety Position

Public payment and mock-confirmation routes remain closed with HTTP `410`. New selected quotes continue to create `in_progress` orders without platform payment. This batch must not create a new payment entrypoint, enable a mock checkout, call WeChat Pay, create a real profit share, or imply that platform custody is available.

Real payment, refund, profit sharing and bill APIs remain blocked until merchant onboarding, product permissions, contracts, certificates and finance/legal approval are complete.

## Non-Goals

- payment creation, confirmation or closing for new orders;
- real WeChat Pay integration;
- real provider refund or profit-share execution;
- creation of new `profit_shares` rows;
- migration of general administrator order lists, freezing, risk screens or audit-log browsing;
- production deployment, backend cutover or remote database access.

## Current Risks

The customer completion action still calls a Supabase RPC from the order detail page. The historical refund workflow performs several independent Supabase writes before and after a provider call. A failure can leave the order, refund row, status history and audit log inconsistent.

Calling a provider while holding a database transaction would replace that inconsistency risk with long locks and uncertain transaction duration. The domestic design therefore uses two short database transactions separated by the provider call.

## Architecture

### Repository Boundaries

Create a `FinancialRepository` with these operations:

- `completeAcceptedWithoutSettlement(actorId, orderId)`;
- `prepareFullRefund(adminId, orderId, reason)`;
- `finalizeFullRefund(adminId, refundId, outcome)`.

`completeAcceptedWithoutSettlement` returns the completed order and both participant IDs. `prepareFullRefund` returns a discriminated result: `call_provider` with immutable provider-call inputs and refund identity, or `already_succeeded` with the completed refund result. `finalizeFullRefund` returns the resulting order/refund status and participant IDs.

A Supabase adapter preserves the current backend during transition. A PostgreSQL adapter uses native parameterized SQL and transactions. A factory selects the adapter through `DATA_BACKEND` and retains the existing production PostgreSQL guard until all business repositories and infrastructure gates pass.

Domain services validate input, call the repository, invoke the external `PaymentProvider` outside transactions, then call finalization. Notifications and business logs run only after a repository transaction succeeds.

### Accepted Order Completion

The PostgreSQL completion transaction:

1. Confirms the actor exists and is not suspended.
2. Locks the order with `FOR UPDATE`.
3. Requires the actor to be the customer.
4. Rejects frozen orders.
5. Requires status `accepted`.
6. Updates the order to `completed`, sets `completed_at` and increments `version`.
7. Inserts `accepted -> completed` order status history with the customer as actor.

No payment or profit-share record is created. Participant notifications and `order.completed_without_platform_settlement` logging occur after commit.

### Refund Preparation Transaction

The PostgreSQL preparation transaction:

1. Verifies an active administrator through `profiles` and `user_roles`.
2. Locks the order and requires status `refund_review`.
3. Locks the latest successful payment for the order and requires a provider transaction ID.
4. Reads and locks any profit-share row.
5. Rejects a succeeded profit share.
6. Requires the refund amount to equal the successful payment amount.
7. Creates or reuses one refund row identified by `platform_refund_no = mock-refund-<orderId>` and sets it to `processing`.
8. Moves the order from `refund_review` to `refunding`, increments `version` and inserts status history.
9. Writes a `refund.started` audit record.

The transaction returns `refundId`, `platformRefundNo`, `amountCents`, `providerPaymentId`, `customerId` and `developerId`.

Preparation is idempotent for retries. A pre-existing `failed` refund can move from `refund_review` back to `processing`. A pre-existing `processing` refund with the same platform number returns the same provider-call inputs only when the order is already `refunding`. A succeeded refund returns `already_succeeded` without a second provider call. Other conflicting states fail with a stable domain error.

### Provider Call

After preparation commits, the service optionally seeds the existing mock provider from the stored successful payment snapshot and calls `provider.refund` with the prepared amount, provider payment ID, platform refund number and reason.

No database transaction remains open during this network/provider operation. Provider exceptions and non-succeeded results are normalized to a failed finalization outcome. The provider refund ID is retained when available.

### Refund Finalization Transaction

The PostgreSQL finalization transaction:

1. Verifies the administrator again.
2. Locks the refund row and associated order in deterministic order.
3. Requires refund status `processing` and order status `refunding`, unless the same final outcome is already stored.
4. On success, updates the refund to `succeeded`, stores the provider refund ID, moves the order to `refunded`, increments `version`, and inserts history.
5. On failure, updates the refund to `failed`, stores any provider refund ID, returns the order to `refund_review`, increments `version`, and inserts retryable failure history.
6. Writes `refund.succeeded` or `refund.failed` audit metadata in the same transaction.

Successful finalization sends both participant notifications after commit. Both outcomes write business logs after commit.

## Profit-Share Rule

This batch reads `profit_shares` only as a refund guard. A row with status `succeeded` blocks ordinary refund execution. No new share is created or advanced. Existing mock-settlement helpers remain test-only transition code and receive no runtime entrypoint.

## Supabase Transition Adapter

The Supabase adapter implements the same contract so production can remain on `DATA_BACKEND=supabase` during development. It must preserve explicit actor/admin checks and the same two-phase provider boundary. It cannot provide PostgreSQL-level atomicity across its legacy independent writes, so the final production switch remains blocked until the PostgreSQL adapter and rehearsal pass.

## Runtime Changes

- The order detail completion action delegates to a backend-neutral completion service and no longer creates a Supabase client for that action.
- The administrator refund action delegates to the backend-neutral refund service and no longer passes a Supabase client.
- The administrator order page may retain its Supabase client for the separately scoped list and freeze operations.
- `/api/orders/[id]/pay`, `/workspace/orders/[id]/pay` and `/api/payments/mock/confirm` remain closed and unchanged.

## Error Model

Repository errors use stable internal codes for unavailable actors, forbidden administrators, missing payments, succeeded profit shares, invalid order/refund states, duplicate/conflicting refunds and database unavailability. Provider failures are not treated as database failures; they produce a failed finalization so the order returns to `refund_review` for an explicit retry.

Uniqueness on `platform_refund_no` and row locks protect concurrent retries. A second finalization with the same stored outcome is idempotent; an attempt to change a final outcome is rejected.

## Testing

Unit tests cover:

- completion and refund service validation with a fake repository;
- proof that provider calls happen between preparation and finalization;
- provider success, failure and exception outcomes;
- participant and administrator SQL checks;
- transaction order, state guards and profit-share blocking;
- idempotent preparation/finalization;
- source boundaries that keep payment routes closed and remove direct Supabase use from migrated actions.

A PostgreSQL 17 application-role rehearsal proves:

- a customer can complete an accepted order without payment/share creation;
- a non-customer cannot complete it;
- a historical succeeded payment can enter refund processing;
- a succeeded profit share blocks refund preparation;
- successful finalization updates refund, order, history and audit consistently;
- failed finalization returns the order to retryable `refund_review`;
- duplicate finalization does not produce duplicate transitions.

Final validation runs lint, typecheck, the complete test suite, production build, the financial rehearsal and `git diff --check`.

## Acceptance Criteria

- Active completion and refund actions no longer require a concrete Supabase client.
- Completion is one PostgreSQL transaction.
- Refund preparation and finalization are separate atomic transactions.
- No provider call occurs inside a database transaction.
- Active admin and customer permissions are verified in SQL.
- Succeeded profit shares block ordinary refunds.
- Payment and mock-confirmation routes remain HTTP `410`.
- No real payment, refund, share, production, deployment or remote push occurs.
