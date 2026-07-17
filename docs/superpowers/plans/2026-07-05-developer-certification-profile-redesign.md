# Developer Certification Profile Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign developer certification fields and profile display around public profile, service capability, representative work, and review/contact information.

**Architecture:** Use existing `developer_profiles` columns and add `headline` to the application form/domain flow. Keep sensitive review/contact information grouped separately in the applicant profile page. No database migration is required.

**Tech Stack:** Next.js App Router, React components, Zod schema validation, Vitest, React Testing Library.

---

### Task 1: Certification Form

**Files:**
- Modify: `tests/unit/developers/application-form.test.tsx`
- Modify: `tests/unit/developers/form.test.ts`
- Modify: `components/developers/developer-application-form.tsx`
- Modify: `lib/domain/developers/form.ts`
- Modify: `lib/domain/developers/schema.ts`
- Modify: `lib/domain/developers/service.ts`

- [ ] Add tests that expect the form to render public profile, service capability, representative work, and review/contact sections.
- [ ] Add tests that expect `headline` to parse from form data.
- [ ] Implement the field and section copy.
- [ ] Persist `headline` to the existing `developer_profiles.headline` column.

### Task 2: Profile Display

**Files:**
- Modify: `app/(workspace)/workspace/developer/profile/page.tsx`
- Modify: `lib/domain/developers/service.ts`
- Modify: `tests/unit/developers/service.test.ts`

- [ ] Add `headline` to own-profile loading.
- [ ] Redesign the profile page into status, public preview, capability, representative work, and platform-only sections.
- [ ] Preserve old profiles by falling back from `headline` to `display_name`.

### Task 3: Verification

**Files:**
- Verify only.

- [ ] Run `pnpm test tests/unit/developers/application-form.test.tsx tests/unit/developers/form.test.ts tests/unit/developers/service.test.ts`.
- [ ] Run `pnpm typecheck && pnpm lint && pnpm build`.
