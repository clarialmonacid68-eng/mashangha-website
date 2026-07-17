# Domestic Auth Release Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the domestic Auth production release gate by preventing disabled-account reactivation, making one forward migration the final Auth RPC definition, reconciling the recorded production bootstrap state, and preserving the reviewed FK cutover package.

**Architecture:** Keep the already-applied additive bootstrap immutable and add a new forward hardening migration. The application adds a matching status guard before issuing verification tokens, while PostgreSQL remains the authoritative enforcement layer. The unapplied FK cutover migration is renumbered after the hardening migration, and all release documents point to one ordered execution path.

**Tech Stack:** TypeScript 5, Next.js 16 Server Actions, Vitest 4, PostgreSQL 17, native `pg`, Supabase CLI 2.106 for local tooling only.

## Global Constraints

- Work only in `codex/domestic-auth-production-cutover`.
- Do not connect to production, execute linked database commands, deploy the application, push, or merge during this plan.
- Do not modify or delete production users, Auth rows, profiles, roles, business data, or Supabase resources.
- Keep `DATA_BACKEND=supabase` and `PAYMENT_PROVIDER=mock` in production examples.
- Do not rewrite the already-executed `202607110001_domestic_auth_supabase_bootstrap.sql`.
- Add one forward hardening migration and make it the final definition of the three atomic Auth RPCs.
- Preserve every user UUID and the invariant `auth_identities.id = profiles.id`.
- Tests that use a real database may connect only to loopback PostgreSQL database `mshcode_cutover_test` with no URL query parameters.
- Never record plaintext passwords, raw email tokens, raw Session cookies, database URLs, access tokens, or service keys.

---

## File Map

- `lib/auth/service.ts`: application guard for verification-email resend.
- `tests/unit/auth/domestic-token-flow.test.ts`: service-level status matrix.
- `supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql`: final verified definitions for email verification, Session creation, and password reset.
- `supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql`: fail-closed replay guard after bootstrap exists.
- `supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql`: renamed, still-unapplied FK cutover.
- `tests/unit/auth/domestic-auth-release-gate.test.ts`: static migration, permissions, documentation, and path contracts.
- `tests/unit/auth/domestic-auth-production-cutover.test.ts`: renamed cutover-path contract.
- `tests/integration/auth/production-cutover.test.ts`: real PostgreSQL status and migration-order regressions.
- `README.md`: canonical production Auth migration gate.
- `docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md`: superseded migration guidance.
- `docs/agent-handoffs/2026-07-11-codex-domestic-auth-production-cutover-package.md`: updated migration filename and evidence scope.
- `docs/deployment/domestic-auth-production-cutover-checklist.md`: ordered hardening, Actor RPC, FK cutover, and deployment sequence.
- `docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md`: durable record that separates thread evidence from current verification.
- `docs/superpowers/plans/2026-07-11-domestic-auth-production-cutover.md`: renamed migration references.

---

### Task 1: Block verification resend for non-pending identities

**Files:**
- Modify: `tests/unit/auth/domestic-token-flow.test.ts:1-103`
- Modify: `lib/auth/service.ts:54-73`

**Interfaces:**
- Consumes: `DomesticIdentity.status` with values `active | disabled | pending_verification`.
- Produces: `resendVerificationEmail()` that issues a token only for an unverified `pending_verification` identity.

- [ ] **Step 1: Reset the email mock before every token-flow test**

Change the Vitest import and add the reset immediately before the `describe` block:

~~~ts
import { beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  sendAuthEmailMock.mockReset();
});
~~~

- [ ] **Step 2: Add failing status-matrix tests**

Append these tests after `resending verification replaces the old unconsumed token`:

~~~ts
it.each([
  {
    label: "disabled",
    status: "disabled" as const,
  },
  {
    label: "already active",
    status: "active" as const,
  },
])("does not resend verification for a $label identity", async ({ status }) => {
  const repository = createRepository({
    findIdentityByEmail: vi.fn().mockResolvedValue({
      email: "user@example.com",
      emailVerifiedAt: null,
      id: "user-1",
      passwordHash: "hash",
      status,
    }),
  });

  await resendVerificationEmail({
    email: "user@example.com",
    origin: "https://www.mshcode.com",
    repository,
  });

  expect(repository.replaceEmailToken).not.toHaveBeenCalled();
  expect(sendAuthEmailMock).not.toHaveBeenCalled();
});
~~~

- [ ] **Step 3: Run the focused test and verify RED**

Run:

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-token-flow.test.ts
~~~

Expected: both new parameterized cases fail because `replaceEmailToken` and `sendAuthEmail` are called.

- [ ] **Step 4: Implement the minimal service guard**

Replace the guard in `resendVerificationEmail()` with:

~~~ts
if (
  !identity ||
  identity.emailVerifiedAt ||
  identity.status !== "pending_verification"
) {
  return;
}
~~~

- [ ] **Step 5: Run the focused test and verify GREEN**

Run:

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-token-flow.test.ts
~~~

Expected: one file passes and all token-flow tests pass.

- [ ] **Step 6: Commit the application guard**

~~~bash
git add lib/auth/service.ts tests/unit/auth/domestic-token-flow.test.ts
git commit -m "fix(auth): block verification resend for disabled identities"
~~~

---

### Task 2: Add the canonical Auth RPC hardening migration

**Files:**
- Create: `tests/unit/auth/domestic-auth-release-gate.test.ts`
- Create: `supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql`
- Modify: `supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql:1-5`
- Rename: `supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql` to `supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql`

**Interfaces:**
- Consumes: tables created by `202607110001_domestic_auth_supabase_bootstrap.sql`.
- Produces:
  - `verify_domestic_email_token(target_token_hash text) returns table(identity_id uuid)`
  - `create_domestic_session(target_identity_id uuid, target_session_hash text, target_expires_at timestamptz, target_expected_password_hash text) returns boolean`
  - `reset_domestic_password(target_token_hash text, target_password_hash text) returns table(identity_id uuid)`

- [ ] **Step 1: Write the static release-gate test**

Create `tests/unit/auth/domestic-auth-release-gate.test.ts`:

~~~ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const hardeningPath = join(
  process.cwd(),
  "supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql",
);
const cutoverPath = join(
  process.cwd(),
  "supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql",
);
const legacyPath = join(
  process.cwd(),
  "supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql",
);
const read = (path: string) =>
  existsSync(path) ? readFileSync(path, "utf8").toLowerCase() : "";
const normalized = read(hardeningPath)
  .replace(/--.*$/gm, "")
  .replace(/\s+/g, " ");

function definition(name: string) {
  return read(hardeningPath).match(
    new RegExp(
      "create or replace function public\\\\." +
        name +
        "\\\\([\\\\s\\\\S]*?\\\\n\\\\$\\\\$;",
    ),
  )?.[0];
}

describe("domestic Auth release gate migration", () => {
  it("ships after the bootstrap and before the FK cutover", () => {
    expect(existsSync(hardeningPath)).toBe(true);
    expect(existsSync(cutoverPath)).toBe(true);
    expect(normalized.trim()).toMatch(/^begin;/);
    expect(normalized.trim()).toMatch(/commit;$/);
  });

  it("verifies only a locked pending identity", () => {
    const verify = definition("verify_domestic_email_token");

    expect(verify).toBeDefined();
    expect(verify).toContain("ai.status = 'pending_verification'");
    expect(verify).toContain("ai.email_verified_at is null");
    expect(verify).toContain("for update of token, ai");
    expect(verify).toContain("where id = verification_token_id");
    expect(verify).toContain("where id = verified_identity_id");
  });

  it("keeps migrated-password and Session revocation gates", () => {
    const createSession = definition("create_domestic_session");
    const resetPassword = definition("reset_domestic_password");

    expect(createSession).toContain("and not ai.password_reset_required");
    expect(resetPassword).toContain("password_reset_required = false");
    expect(resetPassword).toContain("update public.auth_sessions");
    expect(resetPassword).toContain("revoked_at is null");
    expect(createSession).toContain(":auth_session");
    expect(resetPassword).toContain(":auth_session");
  });

  it("keeps every RPC service-role-only", () => {
    for (const signature of [
      "verify_domestic_email_token(text)",
      "create_domestic_session(uuid, text, timestamp with time zone, text)",
      "reset_domestic_password(text, text)",
    ]) {
      expect(normalized).toContain(
        "revoke execute on function public." +
          signature +
          " from public, anon, authenticated;",
      );
      expect(normalized).toContain(
        "grant execute on function public." +
          signature +
          " to service_role;",
      );
    }
  });

  it("fails closed if the superseded migration is replayed after bootstrap", () => {
    const legacy = read(legacyPath);

    expect(legacy).toContain("to_regclass('public.auth_identities')");
    expect(legacy).toContain("password_reset_required");
    expect(legacy).toContain(
      "domestic_auth_atomic_rpcs_superseded_use_202607110002",
    );
  });
});
~~~

- [ ] **Step 2: Run the static test and verify RED**

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-release-gate.test.ts
~~~

Expected: the test fails because the hardening migration and renumbered FK migration are absent.

- [ ] **Step 3: Create the forward hardening migration**

Create `supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql`:

~~~sql
begin;

create or replace function public.verify_domestic_email_token(
  target_token_hash text
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  verification_token_id uuid;
  verified_identity_id uuid;
begin
  select token.id, token.identity_id
  into verification_token_id, verified_identity_id
  from public.auth_email_tokens token
  join public.auth_identities ai on ai.id = token.identity_id
  where token.purpose = 'email_verification'
    and token.token_hash = target_token_hash
    and token.consumed_at is null
    and token.expires_at > clock_timestamp()
    and ai.status = 'pending_verification'
    and ai.email_verified_at is null
  for update of token, ai;

  if verification_token_id is null then
    return;
  end if;

  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where id = verification_token_id
    and consumed_at is null;

  update public.auth_identities
  set email_verified_at = clock_timestamp(),
      status = 'active'
  where id = verified_identity_id
    and status = 'pending_verification'
    and email_verified_at is null
  returning auth_identities.id into verified_identity_id;

  if verified_identity_id is null then
    raise exception 'identity_state_changed_during_verification';
  end if;

  return query select verified_identity_id;
end;
$$;

create or replace function public.create_domestic_session(
  target_identity_id uuid,
  target_session_hash text,
  target_expires_at timestamptz,
  target_expected_password_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  insert into public.auth_sessions (
    identity_id,
    session_hash,
    expires_at
  )
  select
    ai.id,
    target_session_hash,
    target_expires_at
  from public.auth_identities ai
  where ai.id = target_identity_id
    and ai.status = 'active'
    and ai.email_verified_at is not null
    and not ai.password_reset_required
    and ai.password_hash = target_expected_password_hash;

  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;

create or replace function public.reset_domestic_password(
  target_token_hash text,
  target_password_hash text
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  reset_identity_id uuid;
begin
  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where purpose = 'password_reset'
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > clock_timestamp()
  returning auth_email_tokens.identity_id into reset_identity_id;

  if reset_identity_id is null then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(reset_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash,
      password_reset_required = false
  where id = reset_identity_id;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where auth_sessions.identity_id = reset_identity_id
    and revoked_at is null;

  return query select reset_identity_id;
end;
$$;

revoke execute on function public.verify_domestic_email_token(text)
from public, anon, authenticated;
revoke execute on function public.create_domestic_session(
  uuid, text, timestamp with time zone, text
) from public, anon, authenticated;
revoke execute on function public.reset_domestic_password(text, text)
from public, anon, authenticated;

grant execute on function public.verify_domestic_email_token(text)
to service_role;
grant execute on function public.create_domestic_session(
  uuid, text, timestamp with time zone, text
) to service_role;
grant execute on function public.reset_domestic_password(text, text)
to service_role;

commit;
~~~

- [ ] **Step 4: Add a fail-closed replay guard to the superseded migration**

Insert this block at the top of `202607100003_domestic_auth_atomic_rpcs.sql`, after its opening comments and before the first function definition:

~~~sql
do $$
begin
  if to_regclass('public.auth_identities') is not null
     and exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'auth_identities'
         and column_name = 'password_reset_required'
     ) then
    raise exception
      'domestic_auth_atomic_rpcs_superseded_use_202607110002';
  end if;
end;
$$;
~~~

This guard permits a clean migration chain where the bootstrap table does not yet exist, but prevents the old file from replacing hardened RPCs on a bootstrapped database.

- [ ] **Step 5: Renumber the still-unapplied FK migration**

~~~bash
git mv \
  supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql \
  supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql
~~~

- [ ] **Step 6: Run the static test and verify GREEN**

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-release-gate.test.ts
~~~

Expected: one file passes and five tests pass.

- [ ] **Step 7: Commit the canonical migration**

~~~bash
git add \
  supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql \
  supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql \
  supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql \
  tests/unit/auth/domestic-auth-release-gate.test.ts
git commit -m "fix(auth): add domestic release gate hardening"
~~~

---

### Task 3: Prove the release gate on real PostgreSQL and repair renamed references

**Files:**
- Modify: `tests/integration/auth/production-cutover.test.ts:14-20,47-72,88-207`
- Modify: `tests/unit/auth/domestic-auth-production-cutover.test.ts:6-18`
- Modify: `docs/superpowers/plans/2026-07-11-domestic-auth-production-cutover.md`
- Modify: `docs/agent-handoffs/2026-07-11-codex-domestic-auth-production-cutover-package.md`

**Interfaces:**
- Consumes: bootstrap, hardening, renumbered FK cutover, rollback, and loopback `mshcode_cutover_test`.
- Produces: real PostgreSQL evidence that disabled identities stay disabled and the FK package remains idempotent.

- [ ] **Step 1: Update integration migration sources**

Add the hardening source and replace the cutover filename:

~~~ts
const bootstrap = source(
  "supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql",
);
const hardening = source(
  "supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql",
);
const cutover = source(
  "supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql",
);
~~~

In `resetFixture()`, apply hardening immediately after bootstrap:

~~~ts
await pool.query(fixture);
await pool.query(bootstrap);
await pool.query(hardening);
~~~

- [ ] **Step 2: Add real PostgreSQL status tests**

Add these tests before the FK-specific cases:

~~~ts
it("does not activate a disabled identity or consume its verification token", async () => {
  const identityId = "00000000-0000-4000-8000-000000000001";

  await pool?.query(
    `update public.auth_identities
     set status = 'disabled', email_verified_at = null
     where id = $1`,
    [identityId],
  );
  await pool?.query(
    `insert into public.auth_email_tokens
       (identity_id, purpose, token_hash, expires_at)
     values ($1, 'email_verification', $2, clock_timestamp() + interval '1 hour')`,
    [identityId, "disabled-verification-token"],
  );

  const result = await pool?.query<{ identity_id: string }>(
    "select identity_id from public.verify_domestic_email_token($1)",
    ["disabled-verification-token"],
  );
  const identity = await pool?.query<{
    email_verified_at: Date | null;
    status: string;
  }>(
    `select email_verified_at, status
     from public.auth_identities
     where id = $1`,
    [identityId],
  );
  const token = await pool?.query<{ consumed_at: Date | null }>(
    `select consumed_at
     from public.auth_email_tokens
     where token_hash = $1`,
    ["disabled-verification-token"],
  );

  expect(result?.rows).toEqual([]);
  expect(identity?.rows[0]).toEqual({
    email_verified_at: null,
    status: "disabled",
  });
  expect(token?.rows[0]?.consumed_at).toBeNull();
});

it("activates a pending identity exactly once", async () => {
  const identityId = "00000000-0000-4000-8000-000000000001";

  await pool?.query(
    `update public.auth_identities
     set status = 'pending_verification', email_verified_at = null
     where id = $1`,
    [identityId],
  );
  await pool?.query(
    `insert into public.auth_email_tokens
       (identity_id, purpose, token_hash, expires_at)
     values ($1, 'email_verification', $2, clock_timestamp() + interval '1 hour')`,
    [identityId, "pending-verification-token"],
  );

  const first = await pool?.query<{ identity_id: string }>(
    "select identity_id from public.verify_domestic_email_token($1)",
    ["pending-verification-token"],
  );
  const second = await pool?.query<{ identity_id: string }>(
    "select identity_id from public.verify_domestic_email_token($1)",
    ["pending-verification-token"],
  );
  const identity = await pool?.query<{ status: string }>(
    "select status from public.auth_identities where id = $1",
    [identityId],
  );

  expect(first?.rows).toEqual([{ identity_id: identityId }]);
  expect(second?.rows).toEqual([]);
  expect(identity?.rows[0]?.status).toBe("active");
});

it("serializes password reset with Session creation and revokes the race Session", async () => {
  const identityId = "00000000-0000-4000-8000-000000000001";
  const oldHash = "pbkdf2_sha256$210000$old$hash";
  const newHash = "pbkdf2_sha256$210000$new$hash";

  await pool?.query(
    `update public.auth_identities
     set status = 'active',
         email_verified_at = clock_timestamp(),
         password_hash = $2,
         password_reset_required = false
     where id = $1`,
    [identityId, oldHash],
  );
  await pool?.query(
    `insert into public.auth_email_tokens
       (identity_id, purpose, token_hash, expires_at)
     values ($1, 'password_reset', $2, clock_timestamp() + interval '1 hour')`,
    [identityId, "race-reset-token"],
  );

  const [session, reset] = await Promise.all([
    pool?.query<{ created: boolean }>(
      `select public.create_domestic_session(
         $1, $2, clock_timestamp() + interval '1 day', $3
       ) as created`,
      [identityId, "race-session-hash", oldHash],
    ),
    pool?.query<{ identity_id: string }>(
      "select identity_id from public.reset_domestic_password($1, $2)",
      ["race-reset-token", newHash],
    ),
  ]);
  const identity = await pool?.query<{
    password_hash: string;
    password_reset_required: boolean;
  }>(
    `select password_hash, password_reset_required
     from public.auth_identities
     where id = $1`,
    [identityId],
  );
  const activeSessions = await pool?.query<{ count: string }>(
    `select count(*)::text as count
     from public.auth_sessions
     where identity_id = $1 and revoked_at is null`,
    [identityId],
  );

  expect(session).toBeDefined();
  expect(reset?.rows).toEqual([{ identity_id: identityId }]);
  expect(identity?.rows[0]).toEqual({
    password_hash: newHash,
    password_reset_required: false,
  });
  expect(activeSessions?.rows[0]?.count).toBe("0");
});
~~~

- [ ] **Step 3: Update static and document references to the renumbered cutover**

Replace:

~~~text
202607110002_domestic_auth_profiles_cutover.sql
~~~

with:

~~~text
202607110003_domestic_auth_profiles_cutover.sql
~~~

in exactly these files:

~~~text
tests/unit/auth/domestic-auth-production-cutover.test.ts
docs/superpowers/plans/2026-07-11-domestic-auth-production-cutover.md
docs/agent-handoffs/2026-07-11-codex-domestic-auth-production-cutover-package.md
~~~

Do not rewrite historical commit hashes or reported test counts.

- [ ] **Step 4: Run unit contracts**

~~~bash
corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-release-gate.test.ts \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts
~~~

Expected: three files pass and all tests pass.

- [ ] **Step 5: Start a disposable PostgreSQL 17 target**

~~~bash
docker run --rm -d \
  --name mshcode-release-gate-test \
  -e POSTGRES_PASSWORD=release_gate_local_only \
  -e POSTGRES_DB=mshcode_cutover_test \
  -p 127.0.0.1:55433:5432 \
  postgres:17-alpine
~~~

Wait until:

~~~bash
docker exec mshcode-release-gate-test \
  pg_isready -U postgres -d mshcode_cutover_test
~~~

Expected: `accepting connections`.

- [ ] **Step 6: Run the real PostgreSQL suite**

~~~bash
CUTOVER_TEST_DATABASE_URL=postgres://postgres:release_gate_local_only@127.0.0.1:55433/mshcode_cutover_test \
  corepack pnpm exec vitest run tests/integration/auth/production-cutover.test.ts
~~~

Expected: one integration file passes, including both Auth status tests and all existing FK tests.

- [ ] **Step 7: Remove the disposable database**

~~~bash
docker rm -f mshcode-release-gate-test
~~~

Expected: Docker prints `mshcode-release-gate-test` and no review container remains.

- [ ] **Step 8: Commit PostgreSQL regressions and path repair**

~~~bash
git add \
  tests/integration/auth/production-cutover.test.ts \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  docs/superpowers/plans/2026-07-11-domestic-auth-production-cutover.md \
  docs/agent-handoffs/2026-07-11-codex-domestic-auth-production-cutover-package.md
git commit -m "test(auth): verify domestic release gate on postgres"
~~~

---

### Task 4: Reconcile release documents and the production bootstrap record

**Files:**
- Create: `docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md`
- Modify: `README.md:137-150`
- Modify: `docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md:20-38`
- Modify: `docs/deployment/domestic-auth-production-cutover-checklist.md:20-31,104-170,231-286`
- Modify: `tests/unit/auth/domestic-auth-release-gate.test.ts`

**Interfaces:**
- Consumes: thread-recorded bootstrap outcome, current migration SHA-256, hardening migration, and renumbered FK migration.
- Produces: one non-contradictory operator path and a durable record that distinguishes reported facts from fresh verification.

- [ ] **Step 1: Extend the static test with documentation contracts**

Append to `tests/unit/auth/domestic-auth-release-gate.test.ts`:

~~~ts
describe("domestic Auth release documentation", () => {
  const readProjectFile = (path: string) =>
    readFileSync(join(process.cwd(), path), "utf8").toLowerCase();

  it("uses hardening as the only production Auth RPC entrypoint", () => {
    const readme = readProjectFile("README.md");
    const adapter = readProjectFile(
      "docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md",
    );
    const checklist = readProjectFile(
      "docs/deployment/domestic-auth-production-cutover-checklist.md",
    );

    for (const document of [readme, adapter, checklist]) {
      expect(document).toContain(
        "202607110002_domestic_auth_release_gate_hardening.sql",
      );
    }
    expect(readme).toMatch(
      /do not manually reapply\s+`202607100003_domestic_auth_atomic_rpcs\.sql`/,
    );
    expect(adapter).toContain("superseded for production execution");
    expect(checklist).toContain(
      "202607110003_domestic_auth_profiles_cutover.sql",
    );
  });

  it("records reported production state without claiming a fresh recheck", () => {
    const record = readProjectFile(
      "docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md",
    );

    expect(record).toContain("evidence source: total designer thread");
    expect(record).toContain("not independently reverified");
    expect(record).toContain("sha-256");
    expect(record).toContain("temporary access token");
    expect(record).not.toMatch(/supabase_service_role_key|postgres:\/\/|sbp_/);
  });
});
~~~

- [ ] **Step 2: Run documentation contracts and verify RED**

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-release-gate.test.ts
~~~

Expected: documentation tests fail because the old migration guidance remains and the bootstrap record does not exist.

- [ ] **Step 3: Create the production bootstrap record**

Calculate the committed migration digest:

~~~bash
shasum -a 256 supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql
~~~

Expected digest: `e2fef21f35dbb4c5eee01ab04b1118a080e8c48c7ee4eaa4f85660783bda7e20`.

Create `docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md` with this exact content:

~~~markdown
# Production Domestic Auth Bootstrap Record

Date: 2026-07-11

Evidence source: Total Designer thread

## Reported Operation

The thread reports that `202607110001_domestic_auth_supabase_bootstrap.sql` was
executed against the production Supabase project through the linked Management
API after explicit user authorization.

Reported results:

- Three additive domestic Auth tables were created.
- Six service-role-only Auth RPCs were installed.
- Ten existing profile-backed users kept their UUIDs in `auth_identities`.
- Migrated identities were marked `password_reset_required=true`.
- `profiles_id_fkey` was not changed.
- The domestic-session application was not deployed.

## Repository Artifact

- Commit: `68431645 feat(auth): add production domestic auth bootstrap`
- File: `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`
- SHA-256: `e2fef21f35dbb4c5eee01ab04b1118a080e8c48c7ee4eaa4f85660783bda7e20`

## Verification Boundary

The reported production results were not independently reverified while
writing this record. Before any further production write, the operator must
rerun the read-only table, function, ACL, RLS, UUID-parity, and FK checks in
`docs/deployment/domestic-auth-production-cutover-checklist.md`.

The production migration history is not synchronized with the local migration
directory. Do not use `supabase db push` and do not fabricate migration-history
rows.

## Credential Cleanup

The thread reports that the local Supabase CLI was logged out and local
credentials were removed. It also reports that deletion of the temporary
access token was submitted, but the dashboard token list failed to refresh.
The temporary access token therefore remains unverified until a human confirms
that it is absent from the Supabase Access Tokens page.

No credential value is stored in this record.
~~~

- [ ] **Step 4: Replace README migration guidance**

Replace the current Auth RPC release bullet with:

~~~markdown
- 生产 Auth bootstrap 的线程记录见 `docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md`。部署国内会话应用前，必须应用并验证 `202607110002_domestic_auth_release_gate_hardening.sql`。Do not manually reapply `202607100003_domestic_auth_atomic_rpcs.sql`；该文件已被生产 hardening 迁移取代。
~~~

- [ ] **Step 5: Replace the adapter handoff migration gate**

Change the `Supabase Migration Gate` section to:

~~~markdown
## Supabase Migration Gate

`202607100003_domestic_auth_atomic_rpcs.sql` was the original adapter contract
but is superseded for production execution by
`202607110002_domestic_auth_release_gate_hardening.sql`. The hardening migration
is the final definition of:

- `public.verify_domestic_email_token(target_token_hash)`
- `public.create_domestic_session(target_identity_id, target_session_hash, target_expires_at, target_expected_password_hash)`
- `public.reset_domestic_password(target_token_hash, target_password_hash)`

Before deploying the domestic-session application, apply and read back the
hardening migration through the separately approved production workflow.
Verify all signatures, `service_role` grants, client-role revocations,
disabled-identity verification behavior, `password_reset_required` handling,
and old-Session revocation. Application deployment does not apply DDL.
~~~

- [ ] **Step 6: Correct the production cutover checklist order**

The required-file order must become:

~~~markdown
1. `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`（线程记录为已执行，必须先只读复核）
2. `supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql`
3. `supabase/migrations/202607100001_domestic_actor_marketplace.sql`
4. `supabase/migrations/202607100002_domestic_actor_orders.sql`
5. `supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql`
6. `docs/deployment/generated/domestic-auth-cutover-rollback.sql`（仅回滚时）
~~~

Add this hardening execution stage before Actor RPC installation:

~~~bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql
~~~

Its continuation conditions must be:

~~~text
- verify_domestic_email_token does not consume a token or activate an identity whose status is disabled.
- create_domestic_session requires password_reset_required=false.
- reset_domestic_password clears password_reset_required and revokes active Sessions.
- Only service_role can execute the three functions.
~~~

Update the FK command to:

~~~bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql
~~~

- [ ] **Step 7: Run documentation contracts and verify GREEN**

~~~bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-release-gate.test.ts
~~~

Expected: the release-gate file passes all migration and documentation contracts.

- [ ] **Step 8: Commit reconciled facts and operator path**

~~~bash
git add \
  README.md \
  docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md \
  docs/deployment/domestic-auth-production-cutover-checklist.md \
  docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md \
  tests/unit/auth/domestic-auth-release-gate.test.ts
git commit -m "docs(auth): reconcile domestic production release gate"
~~~

---

### Task 5: Run the complete release gate and prepare integration

**Files:**
- Verify only; no new implementation file is required.

**Interfaces:**
- Consumes: Tasks 1-4 and the existing full-site domestic-session application.
- Produces: clean local evidence suitable for independent review and a merge/push decision.

- [ ] **Step 1: Run focused Auth and database contracts**

~~~bash
DATA_BACKEND=supabase corepack pnpm exec vitest run \
  tests/unit/auth/domestic-token-flow.test.ts \
  tests/unit/auth/domestic-auth-release-gate.test.ts \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts \
  tests/unit/auth/domestic-auth-supabase-migration.test.ts \
  tests/unit/auth/domestic-auth-atomic-schema.test.ts
~~~

Expected: all listed files and tests pass.

- [ ] **Step 2: Repeat the real PostgreSQL release-gate run**

Start the disposable container:

~~~bash
docker run --rm -d \
  --name mshcode-release-gate-final \
  -e POSTGRES_PASSWORD=release_gate_local_only \
  -e POSTGRES_DB=mshcode_cutover_test \
  -p 127.0.0.1:55433:5432 \
  postgres:17-alpine
~~~

Run:

~~~bash
CUTOVER_TEST_DATABASE_URL=postgres://postgres:release_gate_local_only@127.0.0.1:55433/mshcode_cutover_test \
  corepack pnpm exec vitest run tests/integration/auth/production-cutover.test.ts
~~~

Remove the container:

~~~bash
docker rm -f mshcode-release-gate-final
~~~

Expected: the integration file passes and Docker has no `mshcode-release-gate-*` container.

- [ ] **Step 3: Run the complete application gates**

~~~bash
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
~~~

Expected: every command exits 0 and the build completes all application routes.

- [ ] **Step 4: Check migration and document hygiene**

~~~bash
git diff --check
rg -n "202607110002_domestic_auth_profiles_cutover" \
  README.md docs/deployment docs/agent-handoffs tests supabase
rg -n "must first apply.*202607100003|必须先.*202607100003" \
  README.md docs/deployment docs/agent-handoffs
rg -n "sbp_|SUPABASE_SERVICE_ROLE_KEY=.+|postgres://[^[:space:]]+:[^[:space:]]+@" \
  README.md docs/deployment docs/agent-handoffs lib supabase
~~~

Expected:

- `git diff --check` prints nothing.
- Both obsolete-reference searches print nothing.
- The sensitive-value scan finds no actual credential values. Variable-name-only documentation is acceptable only when the value is empty.

- [ ] **Step 5: Confirm branch and worktree state**

~~~bash
git status --short --branch
git log --oneline --decorate -8
git rev-list --left-right --count codex/boundary-merge-smoke...HEAD
docker ps --filter name=mshcode-release-gate --format '{{.Names}}'
~~~

Expected:

- The branch is `codex/domestic-auth-production-cutover`.
- No implementation files are uncommitted.
- The branch is a direct descendant of `codex/boundary-merge-smoke`.
- No disposable release-gate container remains.

- [ ] **Step 6: Request independent review before integration**

Review scope:

~~~text
lib/auth/service.ts
supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql
supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql
tests/unit/auth/domestic-auth-release-gate.test.ts
tests/integration/auth/production-cutover.test.ts
README.md
docs/deployment/domestic-auth-production-cutover-checklist.md
docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md
~~~

The review must explicitly answer:

~~~text
1. Can any disabled identity become active through verification or resend?
2. Can an older migration overwrite password_reset_required semantics?
3. Are hardening, Actor RPC, FK cutover, application deployment, and rollback ordered safely?
4. Does any document claim unverified production state as current fact?
5. Did this implementation avoid every production connection and write?
~~~

Expected: no Critical or Important finding remains before merge, push, or production approval.

---

## Execution Boundary

Completing this plan does not authorize:

- `supabase db query --linked`
- any production SQL Editor action
- production environment changes
- PM2/Nginx restart
- push, merge, or Pull Request
- Supabase token creation or deletion

Those actions require a separate explicit user decision after the local implementation and independent review are complete.
