# Whole-Branch PostgreSQL Auth Adapter Fix Report

Date: 2026-07-11

Scope: Full-branch review repair on top of `d14aec74`. The review retained the
previous implementer's uncommitted work and added only the missing regression
coverage, timestamp hardening, release gate documentation, and this report.
No production deployment, production migration, production connection, or real
payment operation occurred.

## Findings Resolved

1. `supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql` now has a
   static contract test. It binds all three migration signatures to the
   Supabase repository RPC argument names and checks `security definer`,
   `set search_path = ''`, qualified Auth tables, `clock_timestamp()`, the
   shared Session/reset advisory lock, expected password hash, Session
   revocation, and service-role-only grants.
2. `DATABASE_URL` accepts only `postgres:` and `postgresql:` URLs and rejects
   query strings and fragments so URL options cannot override the explicit SSL
   or timeout settings. Coverage includes `sslmode`, `statement_timeout`, and
   `host` overrides, malformed URLs, invalid protocols, TLS `require`, and an
   invalid TLS mode.
3. Idle pool errors emit only `postgres_pool_idle_error` plus the stable code.
   The listener does not throw and its mock regression test proves that an error
   message, connection string, and secret are not logged.
4. Database availability mapping includes `ENOTFOUND`, `ECONNRESET`, `57P03`,
   `53300`, and every SQLSTATE `08` subclass via the `08` class prefix. The
   tests enumerate all standard `08` SQLSTATE subclasses. The exact code-less
   timeout messages emitted by `pg-pool` are also mapped to
   `auth_database_unavailable`, including timeout errors whose cause carries a
   connection code.
5. Factory tests remove `globalThis.__mshPostgresPool` before and after each
   case, reset loaded modules, and prove the production guard rejects before
   `Pool` construction.
6. The real PostgreSQL lifecycle test races Session creation and password reset
   with `Promise.all`, then proves zero active Sessions, no valid race Session,
   and no Session creation with the old password hash.

## Required Release Order

Before an application release calls the Supabase atomic Auth RPCs, apply and
verify `202607100003_domestic_auth_atomic_rpcs.sql` through the approved
Supabase migration workflow. Verify the recorded migration version, three
function signatures, service-role grants, and revocations for `public`, `anon`,
and `authenticated`; only then release the application. This review did not
apply that migration to production.

## Verification Evidence

Focused unit tests:

```bash
DATA_BACKEND=supabase corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-supabase-migration.test.ts \
  tests/unit/db/postgres-config.test.ts \
  tests/unit/db/postgres-pool.test.ts \
  tests/unit/db/postgres-errors.test.ts \
  tests/unit/auth/domestic-repository-factory.test.ts \
  tests/unit/auth/domestic-repository.test.ts \
  tests/unit/auth/postgres-repository.test.ts
```

Result: 7 files passed, 73 tests passed.

Disposable local database:

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml down -v
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d --wait
CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
  DATA_BACKEND=postgres corepack pnpm test:postgres-auth
```

Result: `down -v` exit 0, `up -d --wait` exit 0 and healthy, then 1 file
passed, 1 test passed, 0 skipped.

Supabase-default matrix:

```bash
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
```

Result: each command exited 0. The suite reported 64 files passed, 9 skipped,
282 tests passed, and 34 skipped. The build generated 45 static pages and only
reported the pre-existing multiple-lockfile workspace-root warning.
