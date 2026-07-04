# Admin Users Console UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the admin user card stack with a compact, scannable table management console.

**Architecture:** Extract a pure `AdminUsersConsole` component that receives users, query state, and the server action. Keep the server page responsible for auth, data loading, and the existing governance action. Add focused unit coverage around the rendered structure.

**Tech Stack:** Next.js App Router, React, Vitest, Testing Library, existing CSS in `app/globals.css`.

---

### Task 1: Pure Admin Users Console

**Files:**
- Create: `components/admin/admin-users-console.tsx`
- Create: `tests/unit/admin/users-console.test.tsx`

- [ ] Write a failing test that renders two users and expects a table, compact filters, hidden-by-default governance details, and the detail link.
- [ ] Implement the component using a filter toolbar, table rows, status badges, and `<details>` for governance forms.
- [ ] Run `pnpm test tests/unit/admin/users-console.test.tsx` until it passes.

### Task 2: Wire Page and Styles

**Files:**
- Modify: `app/admin/users/page.tsx`
- Modify: `app/globals.css`

- [ ] Replace inline card rendering with `AdminUsersConsole` while preserving `toggleUserSuspension` and filtering behavior.
- [ ] Add CSS for `.admin-console`, `.admin-filter-bar`, `.admin-table`, and `.admin-governance`.
- [ ] Run `pnpm test tests/unit/admin/users-console.test.tsx`, `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
