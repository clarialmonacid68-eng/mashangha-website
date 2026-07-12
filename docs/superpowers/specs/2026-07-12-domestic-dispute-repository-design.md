# Domestic Dispute Repository Design

Date: 2026-07-12

## Goal

Move the existing dispute workflow behind a backend-neutral `DisputeRepository` so the domestic PostgreSQL backend can open, read and resolve disputes without runtime Supabase table or RPC access.

The batch covers:

- participant dispute opening;
- participant-scoped dispute detail and evidence metadata reads;
- administrator dispute listing;
- continue, accept and full-refund decisions;
- order status history and audit logging associated with a decision.

## Non-Goals

- COS upload, download or signed URL generation;
- a new evidence-upload product flow;
- payment-provider refund execution;
- notification and audit-log domain migration beyond the records required by dispute decisions;
- general administrator governance screens;
- production deployment, backend cutover or remote database access.

Evidence storage remains a separate provider boundary. This repository reads existing `dispute_evidence` metadata but does not own file bytes or signing.

## Current Risks

The current resolution service updates the order, dispute, status history and audit log through separate Supabase writes. A failure after the first write can leave the records inconsistent. Participant evidence reads also rely on the caller first loading an authorized dispute rather than enforcing participation in the evidence query itself.

The PostgreSQL implementation must remove both risks by using one transaction for resolution and participant predicates inside every participant-facing query.

## Architecture

### Contract

`DisputeRepository` exposes these operations:

- `open(actorId, orderId, input)`;
- `getParticipantDetail(actorId, disputeId)`;
- `listParticipantEvidence(actorId, disputeId)`;
- `listAdminDisputes(adminId)`;
- `resolve(adminId, disputeId, decision, notes)`.

The repository factory follows the existing `DATA_BACKEND` selection pattern. A Supabase adapter preserves transitional behavior while a PostgreSQL adapter owns native SQL and transactions.

Domain functions validate and normalize user input, delegate database work to the repository, and emit notifications or business logs only after repository success. Runtime pages and routes depend on domain functions or repository-backed queries, never on a concrete database client.

### Participant Reads

Dispute detail is selected by joining `disputes` to `orders` and requiring the actor to be either `customer_id` or `developer_id` in the same SQL statement.

Evidence metadata is selected by joining `dispute_evidence` to `disputes` and `orders`, with the same participant predicate. An outsider receives an empty list even if a valid dispute ID is known.

### Opening A Dispute

The PostgreSQL adapter opens a dispute in one transaction:

1. Confirm the actor exists and is not suspended.
2. Lock the target order with `FOR UPDATE`.
3. Reject frozen orders and non-participants.
4. Require order status `in_progress`, `delivered` or `accepted`.
5. Insert the unique dispute row.
6. Move the order to `disputed` and increment its version.
7. Insert order status history using the original status.

The domain layer requires a trimmed reason of at least 10 characters and one of `continue`, `accept` or `refund`.

### Administrator Reads And Resolution

Administrator operations verify an active actor with the `admin` role through `profiles` and `user_roles`. `requireAdmin` remains at the request boundary, while SQL verification provides defense in depth for the broad application database role.

Resolution uses one PostgreSQL transaction and locks the dispute before its order. The transaction:

1. Verifies the administrator.
2. Locks the dispute and rejects missing or already resolved records.
3. Locks the associated order and requires status `disputed`.
4. Maps the decision to both dispute and order status:
   - `continue` -> `resolved_continue` and `in_progress`;
   - `accept` -> `resolved_accept` and `accepted`;
   - `refund` -> `resolved_refund` and `refund_review`.
5. Updates the order and increments its version. Acceptance also sets `accepted_at`.
6. Updates resolution notes, administrator and timestamp on the dispute.
7. Inserts order status history.
8. Inserts the dispute audit log.

The transaction returns customer and developer IDs. Notifications to both participants and the business event log run after commit. Notification failure does not roll back a completed ruling, matching the existing post-write side-effect boundary.

## Error Model

Repository failures use stable domain-facing error codes internally and map database uniqueness, foreign-key and invalid-state failures without exposing SQL text. User-facing validation messages remain Chinese and preserve current behavior.

Concurrent open attempts serialize on the order lock; the unique `disputes.order_id` constraint is the final guard. Concurrent rulings serialize on the dispute lock; only the first valid ruling can update an open or investigating dispute.

## Runtime Changes

- The participant dispute page obtains detail and evidence through repository-backed queries and no longer creates a Supabase service client.
- The dispute-opening API delegates to the repository-backed domain function and no longer creates a Supabase service client.
- The administrator dispute page lists and resolves disputes through repository-backed functions and no longer creates a Supabase service client for this workflow.
- Existing file signing routes remain unchanged.

## Testing

Unit tests cover:

- domain validation and decision mapping with a fake repository;
- participant predicates in PostgreSQL detail and evidence SQL;
- administrator verification;
- transaction order and status mappings;
- source boundaries that reject direct Supabase access in migrated entrypoints.

A PostgreSQL 17 rehearsal runs with the least-privilege application role and proves:

- a participant can open a dispute;
- an outsider cannot read the dispute or evidence;
- a participant can read seeded evidence metadata;
- an administrator can list and resolve the dispute;
- order, dispute, status history and audit log agree after resolution;
- a second ruling is rejected.

Final validation runs lint, typecheck, the complete test suite, production build, the dispute rehearsal and `git diff --check`.

## Acceptance Criteria

- Migrated runtime entrypoints have no direct Supabase client creation.
- Every participant-facing read proves order participation inside SQL.
- Opening and resolving disputes are atomic PostgreSQL transactions.
- Administrator SQL verifies the active admin role.
- Notifications happen only after successful repository work.
- Storage signing and provider refund execution remain explicit external boundaries.
- No production, deployment, backend switch or remote push occurs in this batch.
