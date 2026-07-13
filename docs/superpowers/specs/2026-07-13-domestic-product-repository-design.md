# Domestic Product Repository Design

Date: 2026-07-13

## Goal

Move the active AI product marketplace workflows behind a backend-neutral `ProductRepository` so public browsing, developer submission, administrator moderation and offline purchase-intent records can run on domestic PostgreSQL without runtime Supabase database access.

The batch covers:

- public published-product list and detail;
- approved-developer product submission and private fulfillment storage;
- seller-owned product list;
- administrator product list, review and suspension;
- customer purchase-intent creation;
- buyer-owned purchase-intent list.

## Safety Position

The product marketplace records offline purchase intent only. It does not provide platform payment, custody, automatic fulfillment or guaranteed delivery. `product_purchases.status = 'pending_payment'` is retained for schema compatibility, but the UI and domain treat it as an intent awaiting offline contract, payment and delivery arrangements.

This batch must not expose `product_secrets`, call `confirm_product_purchase`, mark a purchase paid, populate `delivered_payload`, create payment records or reopen any payment route.

## Non-Goals

- platform payment or mock-payment confirmation;
- automatic secret/license delivery;
- real purchase settlement, refund or profit sharing;
- seller editing or resubmitting an existing rejected product;
- new product categories or UI redesign;
- general administrator governance migration outside product operations;
- production deployment, backend cutover or remote database access.

## Architecture

### Contract

`ProductRepository` exposes:

- `listPublished(filters)`;
- `getPublished(productId)`;
- `listSeller(actorId)`;
- `createForReview(actorId, input)`;
- `createPurchaseIntent(actorId, productId)`;
- `listBuyerPurchases(actorId)`;
- `listAdmin(adminId)`;
- `review(adminId, productId, decision, note)`;
- `setSuspended(adminId, productId, suspended, note)`.

A Supabase adapter preserves the transition backend. A PostgreSQL adapter uses explicit parameterized SQL and short transactions. A factory follows the existing `DATA_BACKEND` selection and production guard pattern.

Domain services parse product input, sanitize public filters, validate moderation input, delegate repository work and write business logs only after repository success. Runtime pages call domain services without constructing a concrete database client.

### Public Reads

Public list and detail select only these fields:

- `id`, `seller_id`, `title`, `summary`, `description`, `category`;
- `price_cents`, `delivery_type`, `published_at`.

Both reads require `status = 'published'` and `is_suspended = false` inside SQL. They never join or select from `product_secrets` or `product_purchases`.

List results are newest-published first and limited to 24. Category is an exact parameter. Keyword search uses a sanitized string and parameterized `ILIKE` against title and summary. Empty or punctuation-only keywords add no search predicate.

### Developer Submission

The PostgreSQL transaction:

1. Verifies an active profile with an approved developer profile.
2. Inserts a product draft with normalized public fields and price in cents.
3. Inserts the trimmed fulfillment payload into `product_secrets`.
4. Moves the product from `draft` to `pending_review`.
5. Returns the public/owner product row without secret payload.

The transaction rolls back both rows if any step fails. Seller list reads only products where `seller_id = actorId` and never returns the secret.

### Purchase Intent

The PostgreSQL transaction:

1. Verifies the buyer actor exists and is not suspended.
2. Locks the product.
3. Requires `published` and not suspended.
4. Rejects seller self-purchase.
5. Inserts one `product_purchases` intent with copied seller, amount, commission basis points, status `pending_payment` and an `intent-<uuid>` platform number.

No payment, purchase confirmation, secret lookup or delivery snapshot occurs. Buyer purchase reads require `buyer_id = actorId` in SQL and join only the product title. They preserve `delivered_payload` for the buyer's historical already-paid records, but a newly created intent always has a null payload.

The current product allows multiple intent records for the same buyer/product because no uniqueness constraint exists and each submission represents a separate contact intent. This behavior is preserved.

### Administrator Moderation

Administrator methods verify an active actor with the `admin` role through `profiles` and `user_roles` in SQL.

Review transaction:

1. Locks the product.
2. Requires status `pending_review`.
3. Maps `approve` to `published` with `published_at = now()`.
4. Maps `reject` to `rejected` with `published_at = null`.
5. Stores the trimmed review note.
6. Inserts `product.approve` or `product.reject` audit metadata in the same transaction.

Suspension transaction:

1. Locks the product.
2. Updates only `is_suspended`.
3. Inserts `product.suspend` or `product.resume` audit metadata in the same transaction.

Suspension does not alter product status or historical purchase intents. A resumed product becomes publicly visible again only if its status is still `published`.

Business logging runs after repository success.

## Secret Isolation

`product_secrets.payload` is written only during submission. No method in this contract reads or returns that table. Buyer history may return an existing `product_purchases.delivered_payload` snapshot to its owning buyer. The only existing function that creates such a snapshot, `confirmProductPurchase`, remains outside active runtime and is not part of the PostgreSQL contract.

Source-boundary tests reject `product_secrets` and `confirmProductPurchase` references in every active runtime entrypoint. Public and administrator entrypoints also reject `delivered_payload`; the buyer page may display historical snapshots returned by its actor-scoped repository query.

## Error Model

Stable repository errors distinguish unavailable actors, unapproved developers, unavailable products, self-purchase, invalid review state, forbidden administrators and database unavailability. Database text and secret payloads are never exposed through errors.

Product row locks serialize review, suspension and purchase availability checks. A purchase that begins after suspension sees the suspended state and fails. A transaction already holding the product lock completes before suspension; this matches normal serialized ordering.

## Runtime Changes

- Public product list/detail no longer create Supabase clients.
- Developer product page no longer creates a Supabase client.
- Product detail purchase-intent action no longer creates a Supabase client.
- Buyer purchases page no longer creates a Supabase client.
- Administrator products page lists, reviews and suspends through `ProductRepository` and no longer creates a Supabase client.
- Payment routes and pay pages remain unchanged and closed.

## Testing

Unit tests cover:

- filter sanitization and repository delegation;
- product input parsing and secret separation;
- public selected-column boundaries;
- approved-developer submission transaction and rollback;
- purchase availability and self-purchase guards;
- buyer-scoped purchase reads;
- administrator verification, review mappings, suspension and atomic audit writes;
- source boundaries that prohibit direct Supabase access and secret/confirmation references.

A PostgreSQL 17 application-role rehearsal proves:

- only an approved developer can submit a product;
- public reads hide pending, rejected and suspended products;
- public and seller rows never include fulfillment payload;
- an administrator can approve/reject and suspend/resume with audit records;
- a customer can create and list a purchase intent;
- seller self-purchase and suspended-product purchase fail;
- no payment is created and no delivered payload is populated.

Final validation runs lint, typecheck, the complete test suite, production build, product rehearsal and `git diff --check`.

## Acceptance Criteria

- All active product runtime entrypoints are backend-neutral.
- Public queries cannot access product secrets.
- Submission atomically creates product, secret and pending-review state.
- Purchase intent never confirms payment or delivers secrets.
- Moderation and audit records are atomic.
- SQL verifies seller, buyer and administrator actors.
- Payment and automatic fulfillment remain closed.
- No production, deployment, backend switch or remote push occurs.
