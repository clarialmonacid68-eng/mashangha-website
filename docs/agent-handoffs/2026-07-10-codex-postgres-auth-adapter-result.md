# Domestic PostgreSQL Auth Adapter Result

Date: 2026-07-10

Scope: Tasks 1-7 of the domestic PostgreSQL Auth adapter plan. This work was
verified only against the disposable local PostgreSQL database. It was not
deployed and did not connect to or modify a production database.

## Commits

- Task 1: `4a62c400` - PostgreSQL pool foundation.
- Task 2: `46f89fd5`, `b33a1866` - transaction/error boundaries and stable error mapping.
- Task 3: `d0e37ad2`, `c5043048` - atomic Auth functions and Session/reset serialization.
- Task 4: `f93d14bf`, `b0ebce5e` - atomic repository contract and Supabase RPC coverage.
- Task 5: `c1668dfa`, `e3363733` - native PostgreSQL repository and timestamp normalization.
- Task 6: `2b08a972` - explicit backend factory and production guard.
- Task 7: `149c3758`, `2d0b8453` - disposable PostgreSQL lifecycle test and independent-review safety hardening.
- Whole-branch review: `cdc11540`, `4bc6fb96`, `87e12fa4` - Supabase RPC release gate, PostgreSQL runtime hardening, and stable pool-timeout mapping.

## Supabase Migration Gate

The versioned migration `202607100003_domestic_auth_atomic_rpcs.sql` defines
these service-role-only atomic functions:

- `public.verify_domestic_email_token(target_token_hash)`
- `public.create_domestic_session(target_identity_id, target_session_hash, target_expires_at, target_expected_password_hash)`
- `public.reset_domestic_password(target_token_hash, target_password_hash)`

Session creation and password reset share an identity-scoped advisory lock.
Session creation returns a boolean and checks the password hash that the login
flow previously verified.

Before deploying an application version that calls these RPCs, first apply this
migration through the approved Supabase migration workflow and verify the
recorded version, all three function signatures, `service_role` grants, and
`public`/`anon`/`authenticated` revocations. Application deployment does not
apply DDL. This review did not apply the migration to production or connect to
production.

## Verification

The disposable database was recreated before the integration run:

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml down -v
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d --wait
```

Result: both commands exited 0. Container logs showed initialization in the
required order: `001-fixture.sql`, `002-auth-schema.sql`, then
`003-integration-cutover.sql`.

```bash
CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
  DATA_BACKEND=postgres \
  corepack pnpm test:postgres-auth
```

Result: 1 test file passed, 1 test passed, 0 skipped. The test exercised
registration, the exact initial verification-token hash and validity state,
duplicate email rejection, email-token replacement, email verification and
replay rejection, Session creation with `expectedPasswordHash`, expired Session
rejection, current-user restoration, suspended-profile mapping and restoration,
developer review status, explicit Session revocation, password reset,
reset-token replay rejection, old-Session revocation, and stale-password
Session rejection. Cleanup closes the pool in a `finally` block even if its
identity delete fails.

The reset race specifically runs `createSession()` and
`resetPasswordWithToken()` in `Promise.all`. It verifies that the identity has
zero active Sessions after both finish, the race Session hash is no longer
valid, and the old password hash cannot create a Session.

The same test contains a pure safety-target regression matrix. It rejects
`production_contest`, `latest`, a remote hostname, and a query-string host
override, while accepting the loopback `mshcode_auth_dry_run` target. The
runtime gate executes before `new Pool(...)`, accepts only PostgreSQL URLs on
`127.0.0.1`, `::1`, or `localhost`, rejects all query parameters, and requires
the database name to end with a distinct `_clone`, `_test`, or `_dry_run`
marker.

```bash
DATA_BACKEND=supabase corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-supabase-migration.test.ts \
  tests/unit/auth/postgres-repository.test.ts \
  tests/unit/auth/domestic-repository.test.ts \
  tests/unit/auth/domestic-repository-factory.test.ts \
  tests/unit/db/postgres-config.test.ts \
  tests/unit/db/postgres-errors.test.ts \
  tests/unit/db/postgres-pool.test.ts
```

Result: 7 test files passed and 73 tests passed. The migration test statically
binds the three function signatures to the Supabase repository RPC argument
names and validates `security definer`, an empty search path, qualified tables,
wall-clock token/reset timestamps, the shared advisory lock, expected-password
hash, Session revocation, and exact grants/revocations.

```bash
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
```

Results:

- Lint: exit 0.
- Typecheck: exit 0.
- Tests: 64 files passed and 9 skipped; 282 tests passed and 34 skipped.
- Build: exit 0; compilation, TypeScript, and 45 static pages completed. Next.js emitted the existing multiple-lockfile workspace-root warning.

Separate module-load checks used `production_contest` and a legal local path
with `?host=db.internal`. Both exited with 1 failed suite, 0 tests collected,
and `refusing_non_clone_database_url` at the top-level parser call. Because the
module stopped before the suite callback, neither reached Pool construction or
a database connection.

## Cutover State

- PostgreSQL Auth uses native `pg` and does not use
  `SUPABASE_SERVICE_ROLE_KEY` or `createServiceClient`.
- Production remains `DATA_BACKEND=supabase`; the factory still rejects
  `DATA_BACKEND=postgres` when `NODE_ENV=production`.
- `PAYMENT_PROVIDER=mock` remains in all environment examples. No real payment,
  refund, settlement, or profit-sharing behavior was introduced.
- No production deployment or production database operation was performed.

## Remaining Work

All-domestic cutover still requires native PostgreSQL migration of demands,
developer profiles, quotes, orders and collaboration, delivery and disputes,
products and purchases, notifications, admin governance and audit. COS object
migration, full data import and reconciliation, staging acceptance, backup and
rollback rehearsal, and a separately approved production cutover also remain.

## Residual Risks

- The integration cutover file changes `profiles.id` to reference
  `auth_identities.id`; it is explicitly integration-only and must never be run
  on production.
- The focused PostgreSQL test skips during the normal suite when
  `CLONE_DATABASE_URL` is absent, so the dedicated command remains mandatory
  for real-database evidence.
- The safety allowlist is intentionally local-only and rejects query strings;
  any future non-local clone environment needs a separately reviewed gate.
- Local Docker uses a disposable static password and `ssl: false`; neither is a
  production connection pattern.
