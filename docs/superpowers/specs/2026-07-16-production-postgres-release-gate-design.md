# Production PostgreSQL Release Gate Design

## Goal

Allow the fully migrated PostgreSQL repositories to run in production when
`DATA_BACKEND=postgres`, while retaining the existing database connection,
TLS, deployment, and payment safety controls.

## Scope

- Remove the temporary production-only PostgreSQL rejection from the domestic
  authentication, notification, and business repository factories.
- Replace tests that assert rejection with tests that assert each factory can
  select its PostgreSQL implementation in production mode.
- Update the deployment examples and README so they describe the new release
  state accurately.
- Remove whitespace that currently makes `git diff --check` fail.

## Non-goals

- Do not change production environment variables, database data, cloud
  services, payment behavior, or deployment processes.
- Do not relax TLS, database URL validation, transaction boundaries, or
  migration/cutover prerequisites.

## Behavior

Each repository factory continues to require an explicit `DATA_BACKEND` value.
With `DATA_BACKEND=postgres`, it selects the native PostgreSQL repository in
both test and production mode. Invalid or missing values keep failing as they
do today. Supabase remains selectable only when explicitly configured for the
transition path.

## Verification

Tests will first demonstrate that production-mode PostgreSQL selection is
currently rejected. After the gate removal, they will assert the PostgreSQL
repository is selected. The focused suites, full test suite, type check, lint,
production build, and `git diff --check` must pass before this branch is ready
for review.
