# Domestic Auth Marketplace Actor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove Supabase Auth identity lookups from demand, quote, developer, and product flows while preserving ownership, developer approval, suspension, and transactional state checks.

**Architecture:** Server entry points resolve `RequestActor` from `msh_session` and use a server-only service client. Reads always include actor ownership filters. High-risk writes call service-role-only PostgreSQL RPCs whose `target_actor_id` is supplied only by the server and whose transaction validates actor status, ownership, resource state, and conflicts.

**Tech Stack:** Next.js 16, TypeScript 5, Supabase PostgREST transition client, PostgreSQL PL/pgSQL, Vitest 4.

## Global Constraints

- Browser input never determines the current actor id.
- Actor-aware RPCs are revoked from `public`, `anon`, and `authenticated`, and granted only to `service_role`.
- Public marketplace reads remain anonymous and do not require a Request Actor.
- `PAYMENT_PROVIDER=mock` stays unchanged; product purchase remains a non-money intent record.
- Existing RLS functions remain available for old test fixtures until all callers migrate, but application pages and APIs use actor-aware functions.
- No production migration execution is part of this plan.

---

### Task 1: Add Actor-aware Marketplace RPCs

**Files:**
- Create: `supabase/migrations/202607100001_domestic_actor_marketplace.sql`
- Modify: `lib/db/types.ts`
- Create: `tests/unit/auth/domestic-marketplace-rpcs.test.ts`

**Interfaces:**
- Produces:
  - `apply_for_developer_as_actor(target_actor_id uuid)`
  - `submit_developer_application_as_actor(...)`
  - `create_quote_as_actor(...)`
  - `select_quote_for_order_as_actor(target_actor_id uuid, quote_id uuid)`
  - `create_product_for_review_as_actor(...)`
  - `purchase_product_as_actor(target_actor_id uuid, target_product_id uuid)`

- [ ] **Step 1: Write a failing SQL contract test**

Create a test that reads the migration and asserts every function name, `target_actor_id uuid`, `security definer`, and service-role-only grants are present. It must also assert the migration does not assign `target_actor_id := auth.uid()`.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-marketplace-rpcs.test.ts
```

Expected: FAIL because the migration file does not exist.

- [ ] **Step 3: Implement the migration**

Each function must start with the equivalent of:

```sql
if target_actor_id is null then
  raise exception 'Authentication required';
end if;

if not exists (
  select 1
  from public.profiles
  where id = target_actor_id
    and not is_suspended
) then
  raise exception 'Actor is unavailable';
end if;
```

Developer-only functions must additionally require an approved developer profile. Quote selection must preserve the established lock order `demands -> quotes`. Product purchase must reject self-purchase and create only `pending_payment` intent records. All functions must end with explicit revoke/grant statements such as:

```sql
revoke execute on function public.purchase_product_as_actor(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.purchase_product_as_actor(uuid, uuid)
to service_role;
```

- [ ] **Step 4: Add generated TypeScript function contracts**

Add exact RPC entries to `Database["public"]["Functions"]` with snake_case argument names matching the SQL migration. Returned table rows must match the existing `developer_profiles`, `quotes`, `orders`, `products`, and `product_purchases` row return types already represented in `lib/db/types.ts`.

- [ ] **Step 5: Verify and commit**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-marketplace-rpcs.test.ts
pnpm typecheck
git add supabase/migrations/202607100001_domestic_actor_marketplace.sql lib/db/types.ts tests/unit/auth/domestic-marketplace-rpcs.test.ts
git commit -m "feat(auth): add actor-aware marketplace RPCs"
```

### Task 2: Refactor Demand and Quote Services

**Files:**
- Modify: `lib/domain/demands/service.ts`
- Modify: `lib/domain/demands/form.ts`
- Modify: `lib/domain/quotes/service.ts`
- Modify: `lib/domain/quotes/form.ts`
- Modify: `tests/unit/demands/service.test.ts`
- Modify: `tests/unit/quotes/service.test.ts`
- Modify: `tests/unit/quotes/form.test.ts`

**Interfaces:**
- `createDemandDraft(service, actorId, input)`
- `submitDemandForReview(service, actorId, demandId)`
- `createAndSubmitDemandFromForm(service, actorId, fields)`
- `createQuote(service, actorId, demandId, input)` calls `create_quote_as_actor`
- `createQuoteFromForm(service, actorId, demandId, fields)`
- `selectQuoteForOrder(service, actorId, quoteId)` calls `select_quote_for_order_as_actor`

- [ ] **Step 1: Change unit tests to require explicit actor ids**

Tests must assert inserted `customer_id`/RPC `target_actor_id` equal the supplied actor and that no fake client `auth.getUser` method is needed.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/demands/service.test.ts tests/unit/quotes/service.test.ts tests/unit/quotes/form.test.ts
```

Expected: FAIL because service signatures still derive identity from Supabase Auth.

- [ ] **Step 3: Implement explicit actor signatures**

Demand creation uses the supplied actor id:

```ts
export async function createDemandDraft(
  service: SupabaseClient,
  actorId: string,
  input: DemandInput,
) {
  const demand = parseDemandInput(input);
  return service.from("demands").insert({
    ...demandPayload(demand),
    customer_id: actorId,
    status: "draft",
  });
}
```

Demand submission must restrict the update with both `.eq("customer_id", actorId)` and `.eq("status", "draft")`. Quote creation and selection must call the actor-aware RPC names and pass `target_actor_id: actorId`.

- [ ] **Step 4: Verify and commit**

Run:

```bash
pnpm exec vitest run tests/unit/demands tests/unit/quotes
pnpm typecheck
git add lib/domain/demands lib/domain/quotes tests/unit/demands tests/unit/quotes
git commit -m "refactor(auth): pass actors through demand and quote services"
```

### Task 3: Refactor Developer and Product Services

**Files:**
- Modify: `lib/domain/developers/service.ts`
- Modify: `lib/domain/products/service.ts`
- Modify: `tests/unit/developers/service.test.ts`
- Modify: `tests/unit/products/service.test.ts`

**Interfaces:**
- `submitDeveloperApplication(service, actorId, input)`
- `listSellerProducts(service, actorId)`
- `createProductForReview(service, actorId, input)`
- `purchaseProduct(service, actorId, productId)`
- `listBuyerPurchases(service, actorId)`

- [ ] **Step 1: Write failing explicit-actor tests**

Tests assert developer submission calls `submit_developer_application_as_actor`, product creation calls `create_product_for_review_as_actor`, and purchase calls `purchase_product_as_actor`. Every call must include `target_actor_id` from the function argument.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/developers/service.test.ts tests/unit/products/service.test.ts
```

Expected: FAIL because services still use Supabase Auth or legacy RPC names.

- [ ] **Step 3: Implement actor-aware service calls**

Use exact service boundaries:

```ts
await service.rpc("submit_developer_application_as_actor", {
  target_actor_id: actorId,
  target_bio: application.bio,
  target_city: application.city,
  target_contact: application.contact,
  target_display_name: application.displayName,
  target_headline: application.headline,
  target_payout_subject_name: application.payoutSubjectName,
  target_payout_subject_type: application.payoutSubjectType,
  target_portfolio_description: application.portfolio.description,
  target_portfolio_image_url: application.portfolio.imageUrl,
  target_portfolio_title: application.portfolio.title,
  target_portfolio_url: application.portfolio.url,
  target_service_scopes: application.serviceScopes,
  target_skills: application.skills,
});
```

Product read queries use explicit `.eq("seller_id", actorId)` or `.eq("buyer_id", actorId)` filters. No optional actor id fallback remains.

- [ ] **Step 4: Verify and commit**

Run:

```bash
pnpm exec vitest run tests/unit/developers tests/unit/products
pnpm typecheck
git add lib/domain/developers/service.ts lib/domain/products/service.ts tests/unit/developers tests/unit/products
git commit -m "refactor(auth): pass actors through developer and product services"
```

### Task 4: Migrate Marketplace Pages and APIs

**Files:**
- Modify: customer demand pages under `app/(workspace)/workspace/customer/demands/**`
- Modify: developer pages under `app/(workspace)/workspace/developer/**`
- Modify: `app/(marketing)/products/[id]/page.tsx`
- Modify: `app/api/demands/**`
- Modify: `app/api/developers/apply/route.ts`
- Modify: `app/api/quotes/[id]/select/route.ts`
- Create: `tests/unit/auth/domestic-marketplace-entrypoints.test.ts`

**Interfaces:**
- Consumes: `requireRequestActor()`, `requireActorRole()`, `createServiceClient()`, and Tasks 2-3 service signatures.
- Produces: marketplace pages and routes with no `auth.getUser()`.

- [ ] **Step 1: Write a failing source guard**

The test reads every listed page/API and asserts authenticated entry points contain `requireRequestActor`, use `createServiceClient`, and do not contain `auth.getUser` or `createClient()`.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-marketplace-entrypoints.test.ts
```

Expected: FAIL on current Supabase Auth callers.

- [ ] **Step 3: Migrate entry points**

Use this server pattern:

```ts
const actor = await requireRequestActor();
const service = createServiceClient();
await createQuote(service, actor.id, demandId, input);
```

Developer quote and product writes must call `requireActorRole(actor, "developer")`; customer demand and quote-selection writes must call `requireActorRole(actor, "customer")`. APIs map `domestic_auth_required` to 401 and `forbidden` to 403.

- [ ] **Step 4: Update integration and E2E call signatures**

Update existing direct service calls to pass each fixture's `userId`. Do not weaken the existing RLS integration assertions; they continue to test legacy policies until the database cutover suite replaces them.

- [ ] **Step 5: Verify and commit**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-marketplace-entrypoints.test.ts tests/unit/demands tests/unit/quotes tests/unit/developers tests/unit/products
pnpm typecheck
pnpm lint
git add app lib/domain tests supabase/migrations/202607100001_domestic_actor_marketplace.sql lib/db/types.ts
git commit -m "feat(auth): migrate marketplace flows to domestic actors"
```

### Task 5: Marketplace Slice Verification

- [ ] **Step 1: Run full unit, type, lint, and build gates**

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

- [ ] **Step 2: Verify dependency reduction**

```bash
rg -n "auth\.getUser\(\)" app lib/domain lib/payments lib/security
```

Expected: no demand, quote, developer, or product matches remain. Only order/payment/audit and their pages remain.

- [ ] **Step 3: Write and commit an evidence handoff**

Create `docs/agent-handoffs/2026-07-10-codex-domestic-auth-marketplace-actor.md` with commit ids, RED-GREEN evidence, command results, remaining inventory, and database deployment prerequisites.
