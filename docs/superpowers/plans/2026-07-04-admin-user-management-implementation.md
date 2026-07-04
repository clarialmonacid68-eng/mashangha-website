# Admin User Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an admin-only user management console with user list, user detail, full demand history, full order history, and audited suspend/unsuspend actions.

**Architecture:** Reuse the existing admin pattern: pages call `requireAdmin()`, read data through service-role query helpers in `lib/domain/admin/queries.ts`, and write governance actions through `lib/domain/admin/governance.ts`. Keep `/admin/users` as the list page and `/admin/users/[id]` as the detail page.

**Tech Stack:** Next.js App Router, Supabase service-role server client, TypeScript, Vitest, Testing Library.

---

### Task 1: Admin Navigation

**Files:**
- Modify: `components/admin/admin-shell.tsx`
- Test: `tests/unit/components/layout-shells.test.tsx`

- [ ] Add a failing test that expects an admin navigation link named `用户管理` with `href="/admin/users"`.
- [ ] Run `pnpm test tests/unit/components/layout-shells.test.tsx` and verify the test fails because the link is missing.
- [ ] Add `{ href: "/admin/users", label: "用户管理" }` to `adminLinks`.
- [ ] Re-run the same test and verify it passes.

### Task 2: Admin User Query Helpers

**Files:**
- Modify: `lib/domain/admin/queries.ts`
- Test: `tests/unit/admin/queries.test.ts`

- [ ] Add failing tests for:
  - `listAdminUsers` reading `profiles` with list limit and optional filters.
  - `getAdminUserDetail` reading one profile by `id`.
  - `listAdminUserDemands` reading all demands by `customer_id`.
  - `listAdminUserOrders` reading orders where `customer_id` or `developer_id` equals the user id.
  - `listAdminUserAuditLogs` reading audit rows where the user is either actor or entity.
- [ ] Run `pnpm test tests/unit/admin/queries.test.ts` and verify the new imports/functions fail.
- [ ] Implement the query helpers with bounded service-role reads and exported result-shaping helpers for roles/developer status.
- [ ] Re-run `pnpm test tests/unit/admin/queries.test.ts` and verify it passes.

### Task 3: User List Page

**Files:**
- Create: `app/admin/users/page.tsx`
- Test through query helpers and layout test.

- [ ] Implement `/admin/users` with `requireAdmin()`, `createServiceClient()`, `listAdminUsers()`, query-string filters, status messages, user cards, and inline suspend/unsuspend forms.
- [ ] Reuse `setUserSuspension()` for writes, require a note, revalidate `/admin/users`, and redirect with `updated=<userId>`.
- [ ] Keep high-risk role edits out of the page.

### Task 4: User Detail Page

**Files:**
- Create: `app/admin/users/[id]/page.tsx`

- [ ] Implement `/admin/users/[id]` with `requireAdmin()`, profile details, roles, developer status, audit rows, all demands, and all participant orders.
- [ ] Include links back to `/admin/users`, `/admin/demands`, and `/admin/orders`.
- [ ] Do not expose attachments, delivery secrets, auth tokens, email reset tokens, or payment mutation actions.

### Task 5: Verification

**Files:**
- All touched files.

- [ ] Run targeted tests: `pnpm test tests/unit/components/layout-shells.test.tsx tests/unit/admin/queries.test.ts`.
- [ ] Run `pnpm typecheck`.
- [ ] Run `pnpm lint`.
- [ ] Inspect `git diff` to confirm only intended implementation and plan files changed.
