# Home Login Account Header Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make direct password login return to the homepage by default and show the signed-in account plus logout controls in the public site header.

**Architecture:** Keep the marketing header as a server-rendered component that receives the current user email from the marketing layout. Use a server action for public-header sign out so Supabase auth cookies are cleared without adding a client-only header. Preserve safe `next` redirects for protected flows.

**Tech Stack:** Next.js App Router, Supabase SSR auth, React Testing Library, Vitest, CSS in `app/globals.css`.

---

### Task 1: Login Redirect Behavior

**Files:**
- Modify: `tests/unit/auth/login-page.test.tsx`
- Modify: `app/(auth)/login/page.tsx`

- [ ] Add a failing unit test that logs in without a `next` query and expects `window.location.assign("/")`.
- [ ] Run `pnpm test tests/unit/auth/login-page.test.tsx` and verify the new test fails because the page currently redirects to `/workspace/settings`.
- [ ] Change the fallback destination in `app/(auth)/login/page.tsx` from `/workspace/settings` to `/`.
- [ ] Re-run `pnpm test tests/unit/auth/login-page.test.tsx` and verify all login tests pass.

### Task 2: Public Header Auth State

**Files:**
- Modify: `tests/unit/components/layout-shells.test.tsx`
- Modify: `components/marketing/site-header.tsx`
- Modify: `app/(marketing)/layout.tsx`
- Create: `app/actions/auth.ts`
- Modify: `app/globals.css`

- [ ] Add a failing unit test that renders `SiteHeader` with `userEmail="signed-in@example.com"` and expects the email, `进入工作台`, and `退出登录`, while hiding the `登录` link.
- [ ] Run `pnpm test tests/unit/components/layout-shells.test.tsx` and verify the new test fails because `SiteHeader` does not accept or render a user email.
- [ ] Add `signOutToHome` server action that calls `createClient().auth.signOut()` and redirects to `/`.
- [ ] Update `SiteHeader` to accept `userEmail?: string | null`; render guest actions when absent, and render account actions plus a logout form when present. Mirror this in mobile navigation.
- [ ] Update marketing layout to fetch the current Supabase user and pass `user.email` to `SiteHeader`.
- [ ] Add focused CSS for `.site-account`, `.site-account-email`, and `.site-sign-out-form`.
- [ ] Re-run `pnpm test tests/unit/components/layout-shells.test.tsx` and verify all layout shell tests pass.

### Task 3: Verification

**Files:**
- Verify only.

- [ ] Run `pnpm test tests/unit/auth/login-page.test.tsx tests/unit/components/layout-shells.test.tsx`.
- [ ] Run `pnpm typecheck && pnpm lint && pnpm build`.
- [ ] Deploy to production only after local checks pass.
- [ ] Verify production login without `next` lands on `/` and the homepage header shows the signed-in account and logout button.
