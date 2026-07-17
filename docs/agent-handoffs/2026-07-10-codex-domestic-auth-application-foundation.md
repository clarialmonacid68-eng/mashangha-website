# Codex Domestic Auth Application Foundation Result

Date: 2026-07-10
Branch: `codex/domestic-auth-application`

## Verdict

Accepted for the application-foundation slice.

The accepted domestic Auth, database RPC, dry-run, and Tencent SES work is now committed. Marketing identity, global logout, workspace layout, workspace logout, role switching, and workspace settings now use the domestic `msh_session` path without a Supabase Auth fallback.

This is not the full-site cutover. Domain services and business pages listed below still depend on `supabase.auth.getUser()` and must be migrated before production Auth cutover.

## Commits

- `8905f43 docs(auth): design full-site domestic auth cutover`
- `51e598e docs(auth): plan domestic application identity foundation`
- `07b9e47 feat(auth): add domestic email authentication foundation`
- `68b5f0d docs(auth): add domestic migration and SES controls`
- `1a64ade feat(auth): add domestic request actor boundary`
- `e491bb8 feat(auth): migrate global identity and logout to domestic sessions`
- `a883dcd feat(auth): require domestic sessions for workspace identity`

## Files Changed

Identity boundary:

- `lib/auth/actor.ts`
- `tests/unit/auth/request-actor.test.ts`

Global entry points:

- `app/(marketing)/layout.tsx`
- `app/actions/auth.ts`
- `components/workspace/workspace-shell.tsx`
- `tests/unit/auth/domestic-entrypoints.test.ts`
- `tests/unit/components/layout-shells.test.tsx`

Workspace identity:

- `app/(workspace)/workspace/layout.tsx`
- `app/(workspace)/workspace/settings/page.tsx`
- `tests/unit/workspace-settings-ui.test.ts`

The earlier accepted domestic Auth/SQL/SES foundation is recorded in commits `07b9e47` and `68b5f0d`.

## RED-GREEN Evidence

Request Actor:

- RED: `request-actor.test.ts` failed because `@/lib/auth/actor` did not exist.
- GREEN: `request-actor.test.ts` and `domestic-session.test.ts` passed, 7 tests total.

Global identity and logout:

- RED: both source guards failed while marketing and logout still used Supabase Auth.
- GREEN: `domestic-entrypoints.test.ts` and `layout-shells.test.tsx` passed, 9 tests total.

Workspace identity:

- RED: settings and workspace source guards failed while the Supabase Auth fallback remained.
- GREEN: four focused files passed, 10 tests total; typecheck and lint also passed.

## Verification Commands and Results

```bash
pnpm exec vitest run tests/unit/auth tests/unit/components/layout-shells.test.tsx tests/unit/workspace-settings-ui.test.ts
```

Result: 13 files passed, 55 tests passed.

```bash
pnpm typecheck
```

Result: passed.

```bash
pnpm lint
```

Result: passed.

```bash
pnpm build
```

Result: passed; Next.js generated 45 application pages. Build emitted a non-blocking warning that the worktree and repository both contain workspace lockfiles, so Next.js inferred the parent repository as the Turbopack root.

## Remaining auth.getUser Inventory

Domain services and forms:

- `lib/domain/demands/service.ts`
- `lib/domain/demands/form.ts`
- `lib/domain/developers/service.ts`
- `lib/domain/quotes/service.ts`
- `lib/domain/products/service.ts`
- `lib/domain/orders/service.ts`
- `lib/payments/service.ts`
- `lib/security/audit.ts`

Business pages:

- customer demands list and quote context
- developer demands, quotes, products, and profile
- orders list and detail
- disputes detail
- notifications and purchases
- marketing product detail purchase state

The inventory contains 20 matches. Global marketing layout, global logout, workspace layout, and workspace settings contain zero matches.

## Security Notes

- The browser no longer calls Supabase Auth to log out from the workspace.
- Request Actor identity comes from the server-validated domestic Session.
- No client-supplied user id is introduced by this slice.
- Service-role access has not yet replaced business RLS calls in this slice; business pages continue to use their existing path until each domain receives explicit actor authorization.
- `PAYMENT_PROVIDER=mock` is unchanged and mock payment confirmation remains disabled.

## Next Slice

Implement explicit Request Actor authorization for demand, quote, developer, and product pages and services. Each write path must receive actor identity from the server and enforce ownership, role, review status, and suspension before using a service-role data client or actor-aware RPC.
