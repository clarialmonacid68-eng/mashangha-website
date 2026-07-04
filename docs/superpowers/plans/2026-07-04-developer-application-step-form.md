# Developer Application Step Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert developer certification submission into a clear four-step form and remove starting price from the workflow.

**Architecture:** Extract a pure `DeveloperApplicationForm` component for testable markup. Keep the App Router page responsible for search params and server action. Remove `startingPriceCents` from form parsing and validation, while service submission writes nullable price fields to keep database compatibility.

**Tech Stack:** Next.js App Router, React, Zod, Vitest, Testing Library, existing CSS in `app/globals.css`.

---

### Task 1: Form Data Contract

**Files:**
- Modify: `tests/unit/developers/form.test.ts`
- Modify: `lib/domain/developers/form.ts`
- Modify: `lib/domain/developers/schema.ts`
- Modify: `lib/domain/developers/service.ts`
- Modify: `tests/integration/developers/apply.test.ts`

- [ ] Write failing tests proving starting price is not parsed or required.
- [ ] Remove `startingPriceCents` from application input/schema.
- [ ] Submit `starting_price_cents: null` and `hourly_rate_cents: null` for compatibility.
- [ ] Run `pnpm test tests/unit/developers/form.test.ts`.

### Task 2: Step Form UI

**Files:**
- Create: `components/developers/developer-application-form.tsx`
- Create: `tests/unit/developers/application-form.test.tsx`
- Modify: `app/(workspace)/workspace/developer/apply/page.tsx`
- Modify: `app/(workspace)/workspace/developer/profile/page.tsx`
- Modify: `app/globals.css`

- [ ] Write failing UI test expecting four step sections and no starting price field.
- [ ] Extract the form into the new component and wire the page to it.
- [ ] Remove starting price from the profile summary.
- [ ] Add compact stepper/card styles.
- [ ] Run targeted tests plus typecheck/lint/build.
