# Domestic PostgreSQL Auth Adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a native `pg` foundation and a PostgreSQL implementation of `DomesticAuthRepository` that can be verified against a non-production clone without switching production away from Supabase.

**Architecture:** Keep Auth pages and `lib/auth/service.ts` dependent on the existing repository interface. Split the Supabase transition implementation from the interface/factory, add a parameterized PostgreSQL implementation backed by a lazy pool, and select it with `DATA_BACKEND`. Tighten email verification and password reset into atomic repository use cases shared by both backends.

**Tech Stack:** Next.js 16 Node.js runtime, TypeScript 5, `pg`, PostgreSQL 17, Vitest 4, Docker Compose, existing Supabase transition client.

## Global Constraints

- Use native `pg`; do not add Prisma, Drizzle, PostgREST, or another ORM/query builder.
- `auth_identities.id = profiles.id = existing business user UUID` remains invariant.
- Auth tables and business identity tables live in the same PostgreSQL database.
- `DATA_BACKEND=postgres` is non-production-only in this phase; production remains `DATA_BACKEND=supabase`.
- Do not dual-write Supabase and PostgreSQL in one request.
- Do not expose `DATABASE_URL`, CA material, password hashes, Session hashes, Token hashes, or full email addresses in client code or logs.
- Keep `PAYMENT_PROVIDER=mock`; do not add real payment, refund, settlement, or profit-sharing behavior.
- Use `CLONE_DATABASE_URL` only for non-production integration tests; reject URLs without an explicit clone/test marker.
- Preserve all existing unrelated worktree changes and untracked files.

## File Map

- `lib/db/postgres/config.ts`: parse and validate server-only PostgreSQL configuration.
- `lib/db/postgres/pool.ts`: lazy singleton pool, explicit test pool construction, and health probe.
- `lib/db/postgres/transaction.ts`: transaction lifecycle helper.
- `lib/db/postgres/errors.ts`: sanitized operation telemetry and stable error mapping.
- `lib/auth/repository.ts`: Auth repository types and backend factory only.
- `lib/auth/repositories/supabase.ts`: current Supabase transition implementation.
- `lib/auth/repositories/postgres.ts`: parameterized PostgreSQL implementation.
- `lib/auth/service.ts`: call atomic verify/reset repository methods.
- `docs/deployment/generated/domestic-auth-schema.sql`: additive Auth schema and atomic functions.
- `docs/deployment/generated/domestic-auth-integration-cutover.sql`: persistent non-production fixture cutover.
- `docs/deployment/generated/domestic-auth-local-fixture.sql`: complete identity tables needed by integration tests.
- `docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml`: mount schema and integration cutover for the disposable test database.
- `tests/unit/db/postgres-config.test.ts`: config and SSL rules.
- `tests/unit/db/postgres-transaction.test.ts`: commit, rollback, and release behavior.
- `tests/unit/db/postgres-errors.test.ts`: stable sanitized errors.
- `tests/unit/auth/domestic-token-flow.test.ts`: atomic service contract.
- `tests/unit/auth/domestic-repository.test.ts`: Supabase transition RPC contract.
- `tests/unit/auth/postgres-repository.test.ts`: SQL and row mapping contract.
- `tests/unit/auth/domestic-repository-factory.test.ts`: backend selection and production guard.
- `tests/integration/auth/postgres-repository.test.ts`: real PostgreSQL Auth lifecycle.

---

### Task 1: PostgreSQL configuration and pool foundation

**Files:**
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Create: `lib/db/postgres/config.ts`
- Create: `lib/db/postgres/pool.ts`
- Create: `tests/unit/db/postgres-config.test.ts`

**Interfaces:**
- Produces: `readPostgresConfig(env?)`, `createPostgresPool(config?)`, `getPostgresPool()`, `checkPostgresHealth(pool?)`, and `PostgresRuntimeConfig`.
- Consumes: server environment variables listed in Global Constraints and the design spec.

- [ ] **Step 1: Install the minimal PostgreSQL dependencies**

Run:

```bash
pnpm add pg
pnpm add -D @types/pg
```

Expected: `package.json` contains `pg` under dependencies and `@types/pg` under devDependencies; `pnpm-lock.yaml` changes only for these packages and their transitive dependencies.

- [ ] **Step 2: Write failing config tests**

Create `tests/unit/db/postgres-config.test.ts` with these cases:

```ts
import { describe, expect, it } from "vitest";

import { readPostgresConfig } from "@/lib/db/postgres/config";

const baseEnv = {
  DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----\\nca\\n-----END CERTIFICATE-----",
  DATABASE_CONNECT_TIMEOUT_MS: "5000",
  DATABASE_IDLE_TIMEOUT_MS: "30000",
  DATABASE_POOL_MAX: "10",
  DATABASE_SSL_MODE: "verify-full",
  DATABASE_STATEMENT_TIMEOUT_MS: "10000",
  DATABASE_URL: "postgres://user:secret@clone.internal:5432/mshcode_clone",
  NODE_ENV: "test",
};

describe("PostgreSQL config", () => {
  it("parses verified TLS and pool limits", () => {
    expect(readPostgresConfig(baseEnv)).toMatchObject({
      connectionString: baseEnv.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      max: 10,
      ssl: {
        ca: "-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----",
        rejectUnauthorized: true,
      },
      statementTimeout: 10000,
    });
  });

  it("allows disabled TLS only outside production", () => {
    expect(
      readPostgresConfig({
        ...baseEnv,
        DATABASE_CA_CERT: "",
        DATABASE_SSL_MODE: "disable",
      }).ssl,
    ).toBe(false);
  });

  it("rejects disabled TLS in production", () => {
    expect(() =>
      readPostgresConfig({
        ...baseEnv,
        DATABASE_CA_CERT: "",
        DATABASE_SSL_MODE: "disable",
        NODE_ENV: "production",
      }),
    ).toThrow("database_ssl_required_in_production");
  });

  it("rejects missing URLs, CA data, and non-positive limits", () => {
    expect(() => readPostgresConfig({ ...baseEnv, DATABASE_URL: "" })).toThrow(
      "database_url_required",
    );
    expect(() =>
      readPostgresConfig({ ...baseEnv, DATABASE_CA_CERT: "" }),
    ).toThrow("database_ca_cert_required");
    expect(() =>
      readPostgresConfig({ ...baseEnv, DATABASE_POOL_MAX: "0" }),
    ).toThrow("database_pool_max_invalid");
  });
});
```

- [ ] **Step 3: Run the test and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/db/postgres-config.test.ts
```

Expected: FAIL because `@/lib/db/postgres/config` does not exist.

- [ ] **Step 4: Implement config parsing**

Create `lib/db/postgres/config.ts` with these exported shapes and rules:

```ts
import type { PoolConfig } from "pg";

export type PostgresRuntimeConfig = Pick<
  PoolConfig,
  | "connectionString"
  | "connectionTimeoutMillis"
  | "idleTimeoutMillis"
  | "max"
  | "ssl"
  | "statement_timeout"
> & {
  statementTimeout: number;
};

export function readPostgresConfig(
  env: Record<string, string | undefined> = process.env,
): PostgresRuntimeConfig {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("database_url_required");

  const sslMode = env.DATABASE_SSL_MODE ?? "verify-full";
  if (!new Set(["disable", "require", "verify-full"]).has(sslMode)) {
    throw new Error("database_ssl_mode_invalid");
  }
  if (env.NODE_ENV === "production" && sslMode === "disable") {
    throw new Error("database_ssl_required_in_production");
  }

  const ssl =
    sslMode === "disable"
      ? false
      : sslMode === "require"
        ? { rejectUnauthorized: false }
        : {
            ca: requireCa(env.DATABASE_CA_CERT),
            rejectUnauthorized: true,
          };

  const statementTimeout = positiveInt(
    env.DATABASE_STATEMENT_TIMEOUT_MS,
    10_000,
    "database_statement_timeout_invalid",
  );

  return {
    connectionString,
    connectionTimeoutMillis: positiveInt(
      env.DATABASE_CONNECT_TIMEOUT_MS,
      5_000,
      "database_connect_timeout_invalid",
    ),
    idleTimeoutMillis: positiveInt(
      env.DATABASE_IDLE_TIMEOUT_MS,
      30_000,
      "database_idle_timeout_invalid",
    ),
    max: positiveInt(env.DATABASE_POOL_MAX, 10, "database_pool_max_invalid"),
    ssl,
    statement_timeout: statementTimeout,
    statementTimeout,
  };
}

function requireCa(value: string | undefined) {
  if (!value?.trim()) throw new Error("database_ca_cert_required");
  return value.replaceAll("\\n", "\n");
}

function positiveInt(value: string | undefined, fallback: number, code: string) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(code);
  return parsed;
}
```

Reject unknown `DATABASE_SSL_MODE` values before constructing `ssl`; accepted values are exactly `disable`, `require`, and `verify-full`.

- [ ] **Step 5: Implement the lazy pool and health probe**

Create `lib/db/postgres/pool.ts`:

```ts
import { Pool } from "pg";

import {
  readPostgresConfig,
  type PostgresRuntimeConfig,
} from "@/lib/db/postgres/config";

const globalPools = globalThis as typeof globalThis & {
  __mshPostgresPool?: Pool;
};

export function createPostgresPool(
  config: PostgresRuntimeConfig = readPostgresConfig(),
) {
  return new Pool({
    connectionString: config.connectionString,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    idleTimeoutMillis: config.idleTimeoutMillis,
    max: config.max,
    ssl: config.ssl,
    statement_timeout: config.statementTimeout,
  });
}

export function getPostgresPool() {
  globalPools.__mshPostgresPool ??= createPostgresPool();
  return globalPools.__mshPostgresPool;
}

export async function checkPostgresHealth(pool: Pick<Pool, "query"> = getPostgresPool()) {
  const result = await pool.query<{ ok: number }>("select 1 as ok");
  return result.rows[0]?.ok === 1;
}
```

Do not import these files from Client Components. The pool must not connect at import time.

- [ ] **Step 6: Run focused tests and typecheck**

Run:

```bash
pnpm exec vitest run tests/unit/db/postgres-config.test.ts
pnpm typecheck
```

Expected: config tests PASS and TypeScript exits 0.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-lock.yaml lib/db/postgres/config.ts lib/db/postgres/pool.ts tests/unit/db/postgres-config.test.ts
git commit -m "feat(db): add PostgreSQL pool foundation"
```

### Task 2: Transaction lifecycle and sanitized database errors

**Files:**
- Create: `lib/db/postgres/transaction.ts`
- Create: `lib/db/postgres/errors.ts`
- Create: `tests/unit/db/postgres-transaction.test.ts`
- Create: `tests/unit/db/postgres-errors.test.ts`

**Interfaces:**
- Consumes: `pg.Pool`, `pg.PoolClient`, and PostgreSQL errors with `code` and `constraint`.
- Produces: `withTransaction(pool, callback)`, `runPostgresOperation(operation, callback)`, and `mapPostgresAuthError(operation, error)`.

- [ ] **Step 1: Write failing transaction tests**

Create `tests/unit/db/postgres-transaction.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

import { withTransaction } from "@/lib/db/postgres/transaction";

function harness() {
  const client = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn().mockResolvedValue(client) };
  return { client, pool };
}

describe("withTransaction", () => {
  it("commits and releases after success", async () => {
    const { client, pool } = harness();
    await expect(
      withTransaction(pool, async () => "ok"),
    ).resolves.toBe("ok");
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "COMMIT",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back and releases after failure", async () => {
    const { client, pool } = harness();
    await expect(
      withTransaction(pool, async () => {
        throw new Error("write_failed");
      }),
    ).rejects.toThrow("write_failed");
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("preserves the original failure when rollback also fails", async () => {
    const { client, pool } = harness();
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "ROLLBACK") throw new Error("rollback_failed");
      return { rows: [] };
    });
    const original = new Error("write_failed");
    await expect(
      withTransaction(pool, async () => {
        throw original;
      }),
    ).rejects.toMatchObject({
      cause: original,
      message: "transaction_rollback_failed",
    });
    expect(client.release).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Write failing error mapping tests**

Create `tests/unit/db/postgres-errors.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

import { mapPostgresAuthError, runPostgresOperation } from "@/lib/db/postgres/errors";

describe("PostgreSQL error mapping", () => {
  it("maps the email unique constraint", () => {
    expect(
      mapPostgresAuthError("register", {
        code: "23505",
        constraint: "auth_identities_email_key",
      }).message,
    ).toBe("email_already_registered");
  });

  it("maps duplicate Session hashes", () => {
    expect(
      mapPostgresAuthError("session_create", {
        code: "23505",
        constraint: "auth_sessions_session_hash_key",
      }).message,
    ).toBe("session_create_failed");
  });

  it("maps connection errors without exposing their message", () => {
    const error = mapPostgresAuthError("login", {
      code: "ECONNREFUSED",
      message: "postgres://user:password@host/database",
    });
    expect(error.message).toBe("auth_database_unavailable");
    expect(error.message).not.toContain("password");
  });

  it("logs sanitized operation metadata", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      runPostgresOperation("session_lookup", async () => {
        throw { code: "57P01", constraint: undefined, message: "secret" };
      }),
    ).rejects.toThrow("auth_database_unavailable");
    expect(log).toHaveBeenCalledWith("postgres_operation_failed", {
      code: "57P01",
      constraint: null,
      durationMs: expect.any(Number),
      operation: "session_lookup",
    });
    log.mockRestore();
  });

  it("records successful operation duration without query values", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await expect(
      runPostgresOperation("identity_lookup", async () => "ok"),
    ).resolves.toBe("ok");
    expect(log).toHaveBeenCalledWith("postgres_operation_completed", {
      durationMs: expect.any(Number),
      operation: "identity_lookup",
    });
    log.mockRestore();
  });
});
```

- [ ] **Step 3: Run focused tests and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/db/postgres-transaction.test.ts tests/unit/db/postgres-errors.test.ts
```

Expected: FAIL because both modules are missing.

- [ ] **Step 4: Implement transaction handling**

Create `lib/db/postgres/transaction.ts`:

```ts
import type { PoolClient } from "pg";

type Connectable = {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};

export async function withTransaction<T>(
  pool: Connectable,
  callback: (client: Pick<PoolClient, "query">) => Promise<T>,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "transaction_rollback_failed",
        { cause: error },
      );
    }
    throw error;
  } finally {
    client.release();
  }
}
```

- [ ] **Step 5: Implement sanitized operation telemetry and error mapping**

Create `lib/db/postgres/errors.ts` with no raw message logging:

```ts
type PostgresErrorShape = {
  code?: string;
  constraint?: string;
  message?: string;
};

const unavailableCodes = new Set([
  "08000",
  "08001",
  "08003",
  "08006",
  "57P01",
  "ECONNREFUSED",
  "ETIMEDOUT",
]);

export function mapPostgresAuthError(operation: string, error: unknown) {
  const dbError = error as PostgresErrorShape;
  if (
    dbError.code === "23505" &&
    dbError.constraint === "auth_identities_email_key"
  ) {
    return new Error("email_already_registered", { cause: error });
  }
  if (dbError.message?.includes("email_already_registered")) {
    return new Error("email_already_registered", { cause: error });
  }
  if (
    dbError.code === "23505" &&
    dbError.constraint === "auth_sessions_session_hash_key"
  ) {
    return new Error("session_create_failed", { cause: error });
  }
  if (dbError.code && unavailableCodes.has(dbError.code)) {
    return new Error("auth_database_unavailable", { cause: error });
  }
  return new Error("auth_repository_failed", { cause: error });
}

export async function runPostgresOperation<T>(
  operation: string,
  callback: () => Promise<T>,
) {
  const startedAt = Date.now();
  try {
    const result = await callback();
    console.info("postgres_operation_completed", {
      durationMs: Date.now() - startedAt,
      operation,
    });
    return result;
  } catch (error) {
    const dbError = error as PostgresErrorShape;
    console.error("postgres_operation_failed", {
      code: dbError.code ?? null,
      constraint: dbError.constraint ?? null,
      durationMs: Date.now() - startedAt,
      operation,
    });
    throw mapPostgresAuthError(operation, error);
  }
}
```

- [ ] **Step 6: Run focused tests and typecheck**

Run:

```bash
pnpm exec vitest run tests/unit/db/postgres-transaction.test.ts tests/unit/db/postgres-errors.test.ts
pnpm typecheck
```

Expected: both test files PASS and TypeScript exits 0.

- [ ] **Step 7: Commit**

```bash
git add lib/db/postgres/transaction.ts lib/db/postgres/errors.ts tests/unit/db/postgres-transaction.test.ts tests/unit/db/postgres-errors.test.ts
git commit -m "feat(db): add transaction and error boundaries"
```

### Task 3: Atomic email verification and password reset SQL

**Files:**
- Modify: `docs/deployment/generated/domestic-auth-schema.sql`
- Modify: `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`
- Create: `tests/unit/auth/domestic-auth-atomic-schema.test.ts`

**Interfaces:**
- Produces: `public.verify_domestic_email_token(target_token_hash)`, `public.create_domestic_session(target_identity_id, target_session_hash, target_expires_at, target_expected_password_hash)`, and `public.reset_domestic_password(target_token_hash, target_password_hash)`.
- Consumes: `auth_identities`, `auth_email_tokens`, `auth_sessions`, and existing token indexes.

- [ ] **Step 1: Write the failing schema contract test**

Create `tests/unit/auth/domestic-auth-atomic-schema.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const schema = readFileSync(
  join(process.cwd(), "docs/deployment/generated/domestic-auth-schema.sql"),
  "utf8",
);

function functionDefinition(name: string) {
  const match = schema.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
    ),
  );
  expect(match, `${name} definition`).not.toBeNull();
  return match?.[0] ?? "";
}

describe("domestic Auth atomic SQL", () => {
  it("defines atomic verify and reset functions", () => {
    expect(schema).toContain("function public.verify_domestic_email_token");
    expect(schema).toContain("function public.reset_domestic_password");
    expect(schema).toContain("status = 'active'");
    expect(schema).toContain("set revoked_at = coalesce(revoked_at, now())");
  });

  it("uses wall-clock time when claiming email tokens", () => {
    for (const definition of [
      functionDefinition("verify_domestic_email_token"),
      functionDefinition("reset_domestic_password"),
    ]) {
      expect(definition).toContain("set consumed_at = clock_timestamp()");
      expect(definition).toContain("and expires_at > clock_timestamp()");
    }
  });

  it("serializes Session creation with password reset", () => {
    const createSession = functionDefinition("create_domestic_session");
    const resetPassword = functionDefinition("reset_domestic_password");

    expect(createSession).toContain("target_expected_password_hash text");
    expect(createSession).toContain(
      "hashtextextended(target_identity_id::text || ':auth_session', 0)",
    );
    expect(createSession).toContain(
      "ai.password_hash = target_expected_password_hash",
    );
    expect(resetPassword).toContain(
      "hashtextextended(reset_identity_id::text || ':auth_session', 0)",
    );
  });
});
```

- [ ] **Step 2: Run the test and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth-atomic-schema.test.ts
```

Expected: FAIL because the wall-clock token claims and shared-lock Session function are absent.

- [ ] **Step 3: Add the atomic functions and shared Session lock**

Add these functions to `docs/deployment/generated/domestic-auth-schema.sql` after `replace_auth_email_token`:

```sql
create or replace function public.verify_domestic_email_token(
  target_token_hash text
)
returns table(identity_id uuid)
language plpgsql
as $$
declare
  verified_identity_id uuid;
begin
  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where purpose = 'email_verification'
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > clock_timestamp()
  returning auth_email_tokens.identity_id into verified_identity_id;

  if verified_identity_id is null then
    return;
  end if;

  update public.auth_identities
  set email_verified_at = coalesce(email_verified_at, now()),
      status = 'active'
  where id = verified_identity_id;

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
as $$
declare
  inserted_count integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  insert into public.auth_sessions (identity_id, session_hash, expires_at)
  select ai.id, target_session_hash, target_expires_at
  from public.auth_identities ai
  where ai.id = target_identity_id
    and ai.status = 'active'
    and ai.email_verified_at is not null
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

  perform pg_advisory_xact_lock(
    hashtextextended(reset_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash
  where id = reset_identity_id;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, now())
  where auth_sessions.identity_id = reset_identity_id
    and revoked_at is null;

  return query select reset_identity_id;
end;
$$;
```

The existing `auth_identities_set_updated_at` trigger owns `updated_at`; do not duplicate it in these functions. Token claims use `clock_timestamp()` so validity follows wall-clock time even in a long transaction. Session creation and reset use the same identity-derived `:auth_session` advisory lock.

- [ ] **Step 4: Extend the rollback dry-run assertions**

In `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`, define the same three functions inside the transaction. Exercise expired verification/reset tokens, one-use and replay behavior, successful Session creation with the current password hash, stale-hash rejection after reset, and complete old-Session revocation. Keep the final assertions for first verification and no active old Session:

```sql
if consumed_count <> 1 then
  raise exception 'verify_domestic_email_token_first_call_failed';
end if;

if active_session_count <> 0 then
  raise exception 'reset_domestic_password_left_active_sessions:%', active_session_count;
end if;
```

Keep the final `rollback;` unchanged.

- [ ] **Step 5: Run the schema test and existing dry-run**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth-atomic-schema.test.ts
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d
CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
  node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production
```

Expected: Vitest PASS; dry-run prints `domestic auth cutover dry-run checks passed` and rolls back.

- [ ] **Step 6: Commit**

```bash
git add docs/deployment/generated/domestic-auth-schema.sql docs/deployment/generated/domestic-auth-cutover-dry-run.sql tests/unit/auth/domestic-auth-atomic-schema.test.ts
git commit -m "feat(auth): make token consumption flows atomic"
```

### Task 4: Tighten the repository contract and preserve the Supabase transition backend

**Files:**
- Modify: `lib/auth/repository.ts`
- Create: `lib/auth/repositories/supabase.ts`
- Modify: `lib/auth/service.ts`
- Modify: `tests/unit/auth/domestic-token-flow.test.ts`
- Modify: `tests/unit/auth/domestic-repository.test.ts`
- Modify: `tests/unit/auth/domestic-session.test.ts`

**Interfaces:**
- Produces: atomic `createSession({ expectedPasswordHash, ... })`, `verifyEmailWithToken({ tokenHash })`, and `resetPasswordWithToken({ passwordHash, tokenHash })` repository methods.
- Consumes: the three database functions created in Task 3 and the existing Supabase service client.

- [ ] **Step 1: Change the token-flow tests to the atomic contract**

Replace the fake repository methods in `tests/unit/auth/domestic-token-flow.test.ts` and `tests/unit/auth/domestic-session.test.ts` with:

```ts
createSession: vi.fn().mockResolvedValue(true),
resetPasswordWithToken: vi.fn().mockResolvedValue({ identityId: "user-1" }),
verifyEmailWithToken: vi.fn().mockResolvedValue({ identityId: "user-1" }),
```

Update the successful login assertion to require the expected password hash, and add a rejection case when atomic Session creation returns `false`:

```ts
expect(repository.createSession).toHaveBeenCalledWith({
  expectedPasswordHash: identity.passwordHash,
  expiresAt: expect.any(String),
  identityId: identity.id,
  sessionHash: expect.any(String),
});

repository.createSession = vi.fn().mockResolvedValue(false);
await expect(
  loginEmailAccount({ email: identity.email, password: "Valid-Password-Aa1!", repository }),
).rejects.toThrow("invalid_credentials");
```

Update the verification assertion to:

```ts
expect(repository.verifyEmailWithToken).toHaveBeenCalledWith({
  tokenHash: expect.any(String),
});
```

Update the reset assertion to:

```ts
expect(repository.resetPasswordWithToken).toHaveBeenCalledWith({
  passwordHash: expect.stringMatching(/^pbkdf2_sha256\$/),
  tokenHash: expect.any(String),
});
```

Replace the second-use test body with:

```ts
const verifyEmailWithToken = vi
  .fn()
  .mockResolvedValueOnce({ identityId: "user-1" })
  .mockResolvedValueOnce(null);
const repository = createRepository({ verifyEmailWithToken });

await verifyEmailToken("msh_verify_token", { repository });
await expect(
  verifyEmailToken("msh_verify_token", { repository }),
).rejects.toThrow("token_invalid_or_expired");

expect(verifyEmailWithToken).toHaveBeenCalledTimes(2);
```

Remove assertions against `consumeEmailTokenOnce`, `updateIdentityEmailVerified`, `updateIdentityPasswordHash`, and `revokeSessionsForIdentity` because those methods leave the public contract.

- [ ] **Step 2: Run focused tests and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/domestic-session.test.ts
```

Expected: FAIL because the repository interface and service still use the old multi-step methods.

- [ ] **Step 3: Define the new repository contract**

Keep domain types in `lib/auth/repository.ts`, remove the four internal mutation methods, and expose this contract:

```ts
export type CreateIdentityInput = {
  email: string;
  id: string;
  passwordHash: string;
  status: DomesticIdentityStatus;
  verificationToken?: {
    expiresAt: string;
    tokenHash: string;
  };
};

export type CreateSessionInput = {
  expectedPasswordHash: string;
  expiresAt: string;
  identityId: string;
  sessionHash: string;
};

export type DomesticAuthRepository = {
  createIdentityWithCustomerRole(input: CreateIdentityInput): Promise<void>;
  createSession(input: CreateSessionInput): Promise<boolean>;
  findCurrentUserBySessionHash(sessionHash: string): Promise<DomesticCurrentUser | null>;
  findIdentityByEmail(email: string): Promise<DomesticIdentity | null>;
  replaceEmailToken(input: ReplaceEmailTokenInput): Promise<void>;
  resetPasswordWithToken(input: {
    passwordHash: string;
    tokenHash: string;
  }): Promise<DomesticEmailTokenConsumption | null>;
  revokeSession(sessionHash: string): Promise<void>;
  verifyEmailWithToken(input: {
    tokenHash: string;
  }): Promise<DomesticEmailTokenConsumption | null>;
};
```

- [ ] **Step 4: Move the existing implementation and add atomic RPC calls**

Move all Supabase query types, row mappers, and `SupabaseTransitionDomesticAuthRepository` to `lib/auth/repositories/supabase.ts`. Export the class. Replace direct Session insertion and the old token methods with atomic RPC calls:

```ts
async createSession(input: CreateSessionInput) {
  const { data, error } = await createTransitionDbClient().rpc(
    "create_domestic_session",
    {
      target_expected_password_hash: input.expectedPasswordHash,
      target_expires_at: input.expiresAt,
      target_identity_id: input.identityId,
      target_session_hash: input.sessionHash,
    },
  );
  if (error) throw new Error(`session_create_failed:${error.message}`);
  return data === true;
}

async verifyEmailWithToken(input: { tokenHash: string }) {
  const { data, error } = await createTransitionDbClient().rpc(
    "verify_domestic_email_token",
    { target_token_hash: input.tokenHash },
  );
  if (error) throw new Error(`verify_email_failed:${error.message}`);
  const row = normalizeSingleRow<ConsumeTokenRow>(data);
  return row ? { identityId: row.identity_id } : null;
}

async resetPasswordWithToken(input: {
  passwordHash: string;
  tokenHash: string;
}) {
  const { data, error } = await createTransitionDbClient().rpc(
    "reset_domestic_password",
    {
      target_password_hash: input.passwordHash,
      target_token_hash: input.tokenHash,
    },
  );
  if (error) throw new Error(`password_reset_failed:${error.message}`);
  const row = normalizeSingleRow<ConsumeTokenRow>(data);
  return row ? { identityId: row.identity_id } : null;
}
```

At this task boundary, `lib/auth/repository.ts` imports the Supabase class and its factory still returns that class unconditionally. Backend selection arrives in Task 6.

- [ ] **Step 5: Make Auth service use atomic methods**

In `lib/auth/service.ts`, implement verification as:

```ts
const token = await repository.verifyEmailWithToken({
  tokenHash: hashToken(rawToken),
});
if (!token) throw new Error("token_invalid_or_expired");
return { identityId: token.identityId };
```

Implement reset as:

```ts
assertPasswordPolicy(input.password);
const passwordHash = await createPasswordHash(input.password);
const token = await repository.resetPasswordWithToken({
  passwordHash,
  tokenHash: hashToken(input.token),
});
if (!token) throw new Error("token_invalid_or_expired");
```

Update `loginEmailAccount` so the password hash that was just verified is revalidated by the atomic Session function:

```ts
const sessionCreated = await repository.createSession({
  expectedPasswordHash: identity.passwordHash,
  expiresAt: expiresAt.toISOString(),
  identityId: identity.id,
  sessionHash: hashToken(rawSessionToken),
});
if (!sessionCreated) throw new Error("invalid_credentials");
```

- [ ] **Step 6: Update Supabase repository tests**

Add tests in `tests/unit/auth/domestic-repository.test.ts` asserting the exact RPC calls:

```ts
expect(serviceClientMock.rpc).toHaveBeenCalledWith(
  "create_domestic_session",
  {
    target_expected_password_hash: "pbkdf2_sha256$210000$salt$hash",
    target_expires_at: "2026-08-10T00:00:00.000Z",
    target_identity_id: "user-1",
    target_session_hash: "session-hash",
  },
);
expect(serviceClientMock.rpc).toHaveBeenCalledWith(
  "verify_domestic_email_token",
  { target_token_hash: "verify-token-hash" },
);
expect(serviceClientMock.rpc).toHaveBeenCalledWith(
  "reset_domestic_password",
  {
    target_password_hash: "pbkdf2_sha256$210000$salt$hash",
    target_token_hash: "reset-token-hash",
  },
);
```

- [ ] **Step 7: Run focused and full Auth unit tests**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/domestic-repository.test.ts tests/unit/auth/domestic-session.test.ts
pnpm exec vitest run tests/unit/auth
pnpm typecheck
```

Expected: all Auth unit tests PASS and TypeScript exits 0.

- [ ] **Step 8: Commit**

```bash
git add lib/auth/repository.ts lib/auth/repositories/supabase.ts lib/auth/service.ts tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/domestic-repository.test.ts tests/unit/auth/domestic-session.test.ts
git commit -m "refactor(auth): make verification and reset atomic"
```

### Task 5: Native PostgreSQL Auth repository

**Files:**
- Create: `lib/auth/repositories/postgres.ts`
- Create: `tests/unit/auth/postgres-repository.test.ts`

**Interfaces:**
- Consumes: `DomesticAuthRepository`, `getPostgresPool()`, `runPostgresOperation()`, and SQL functions from Task 3.
- Produces: `PostgresDomesticAuthRepository` with an injectable query executor.

- [ ] **Step 1: Write failing PostgreSQL repository tests**

Create `tests/unit/auth/postgres-repository.test.ts` with a `query` spy and cover these exact contracts:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PostgresDomesticAuthRepository,
  type PostgresQueryExecutor,
} from "@/lib/auth/repositories/postgres";

const query = vi.fn();
const repository = new PostgresDomesticAuthRepository({
  query: query as PostgresQueryExecutor["query"],
});

describe("PostgresDomesticAuthRepository", () => {
  beforeEach(() => query.mockReset());

  it("uses the atomic registration function", async () => {
    query.mockResolvedValue({ rows: [{ identity_id: "user-1" }] });
    await repository.createIdentityWithCustomerRole({
      email: "user@example.com",
      id: "user-1",
      passwordHash: "pbkdf2_sha256$210000$salt$hash",
      status: "pending_verification",
      verificationToken: {
        expiresAt: "2026-07-11T00:00:00.000Z",
        tokenHash: "verify-hash",
      },
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("create_domestic_identity_with_customer_role"),
      [
        "user-1",
        "user@example.com",
        "pbkdf2_sha256$210000$salt$hash",
        "pending_verification",
        "verify-hash",
        "2026-07-11T00:00:00.000Z",
      ],
    );
  });

  it("maps identity rows", async () => {
    query.mockResolvedValue({
      rows: [{
        email: "user@example.com",
        email_verified_at: null,
        id: "user-1",
        password_hash: "hash",
        status: "pending_verification",
      }],
    });
    await expect(repository.findIdentityByEmail("user@example.com")).resolves.toEqual({
      email: "user@example.com",
      emailVerifiedAt: null,
      id: "user-1",
      passwordHash: "hash",
      status: "pending_verification",
    });
  });

  it("maps a current user with filtered roles", async () => {
    query.mockResolvedValue({
      rows: [{
        developer_review_status: "approved",
        email: "user@example.com",
        id: "user-1",
        is_suspended: false,
        roles: ["customer", "developer", "unknown"],
        status: "active",
      }],
    });
    await expect(repository.findCurrentUserBySessionHash("session-hash")).resolves.toEqual({
      developerReviewStatus: "approved",
      email: "user@example.com",
      id: "user-1",
      isSuspended: false,
      roles: ["customer", "developer"],
      status: "active",
    });
  });

  it("returns null for missing tokens and identities", async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(repository.verifyEmailWithToken({ tokenHash: "missing" })).resolves.toBeNull();
    await expect(repository.findIdentityByEmail("missing@example.com")).resolves.toBeNull();
  });

  it("creates Sessions atomically with the expected password hash", async () => {
    query.mockResolvedValue({ rows: [{ created: true }] });
    await expect(repository.createSession({
      expectedPasswordHash: "pbkdf2_sha256$210000$salt$hash",
      expiresAt: "2026-08-10T00:00:00.000Z",
      identityId: "user-1",
      sessionHash: "session-hash",
    })).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("create_domestic_session"),
      [
        "user-1",
        "session-hash",
        "2026-08-10T00:00:00.000Z",
        "pbkdf2_sha256$210000$salt$hash",
      ],
    );
  });

  it("replaces tokens with bound parameters", async () => {
    query.mockResolvedValue({ rows: [] });
    await repository.replaceEmailToken({
      expiresAt: "2026-07-11T00:00:00.000Z",
      identityId: "user-1",
      purpose: "password_reset",
      tokenHash: "reset-hash",
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("replace_auth_email_token"),
      ["user-1", "password_reset", "reset-hash", "2026-07-11T00:00:00.000Z"],
    );
  });

  it("resets passwords atomically with bound parameters", async () => {
    query.mockResolvedValue({ rows: [{ identity_id: "user-1" }] });
    await expect(repository.resetPasswordWithToken({
      passwordHash: "pbkdf2_sha256$210000$salt$newhash",
      tokenHash: "reset-hash",
    })).resolves.toEqual({ identityId: "user-1" });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("reset_domestic_password"),
      ["reset-hash", "pbkdf2_sha256$210000$salt$newhash"],
    );
  });

  it("revokes one Session with a bound hash", async () => {
    query.mockResolvedValue({ rows: [] });
    await repository.revokeSession("session-hash");
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("revoke_auth_session"),
      ["session-hash"],
    );
  });
});
```

- [ ] **Step 2: Run the test and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/auth/postgres-repository.test.ts
```

Expected: FAIL because the PostgreSQL repository does not exist.

- [ ] **Step 3: Implement the injectable query executor and row types**

Start `lib/auth/repositories/postgres.ts` with:

```ts
import type { QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { runPostgresOperation } from "@/lib/db/postgres/errors";
import type {
  DomesticAuthRepository,
  DomesticCurrentUser,
  DomesticIdentity,
} from "@/lib/auth/repository";
import type { AccountRole } from "@/lib/auth/guards";

export type PostgresQueryExecutor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};

type IdentityRow = {
  email: string;
  email_verified_at: string | null;
  id: string;
  password_hash: string;
  status: string;
};

type CurrentUserRow = {
  developer_review_status: string | null;
  email: string;
  id: string;
  is_suspended: boolean;
  roles: string[];
  status: string;
};

type IdentityIdRow = { identity_id: string };

export class PostgresDomesticAuthRepository implements DomesticAuthRepository {
  constructor(private readonly db: PostgresQueryExecutor = getPostgresPool()) {}
}

function toIdentity(row: IdentityRow | undefined): DomesticIdentity | null {
  return row
    ? {
        email: row.email,
        emailVerifiedAt: row.email_verified_at,
        id: row.id,
        passwordHash: row.password_hash,
        status: toIdentityStatus(row.status),
      }
    : null;
}

function toCurrentUser(row: CurrentUserRow | undefined): DomesticCurrentUser | null {
  return row
    ? {
        developerReviewStatus: toReviewStatus(row.developer_review_status),
        email: row.email,
        id: row.id,
        isSuspended: row.is_suspended,
        roles: row.roles.filter(isAccountRole),
        status: toIdentityStatus(row.status),
      }
    : null;
}

function toIdentityStatus(status: string) {
  return status === "disabled" || status === "pending_verification"
    ? status
    : "active";
}

function toReviewStatus(status: string | null) {
  return status === "approved" || status === "draft" ||
    status === "pending" || status === "rejected" ? status : null;
}

function isAccountRole(role: string): role is AccountRole {
  return role === "customer" || role === "developer" || role === "admin";
}
```

In the unit test, cast the spy once as `query as PostgresQueryExecutor["query"]` when constructing the repository so the generic query contract remains type-safe.

- [ ] **Step 4: Implement parameterized identity and Session reads**

Use this identity query:

```sql
select id, email, password_hash, email_verified_at, status
from public.auth_identities
where email = $1
limit 1
```

Use one current-user query with `$1` as the Session hash:

```sql
select
  ai.id,
  ai.email,
  ai.status,
  coalesce(p.is_suspended, false) as is_suspended,
  coalesce(
    array_agg(distinct ur.role::text) filter (where ur.role is not null),
    '{}'::text[]
  ) as roles,
  dp.review_status::text as developer_review_status
from public.auth_sessions s
join public.auth_identities ai on ai.id = s.identity_id
left join public.profiles p on p.id = ai.id
left join public.user_roles ur on ur.user_id = ai.id
left join public.developer_profiles dp on dp.user_id = ai.id
where s.session_hash = $1
  and s.revoked_at is null
  and s.expires_at > now()
group by ai.id, ai.email, ai.status, p.is_suspended, dp.review_status
limit 1
```

Do not filter `ai.status` or `p.is_suspended` in SQL; `getCurrentDomesticUser()` owns that decision.

- [ ] **Step 5: Implement all command methods through fixed SQL**

Use these exact calls and parameter orders:

```ts
await this.db.query(
  "select identity_id from public.create_domestic_identity_with_customer_role($1, $2, $3, $4, $5, $6)",
  [input.id, input.email, input.passwordHash, input.status,
   input.verificationToken?.tokenHash ?? null,
   input.verificationToken?.expiresAt ?? null],
);

await this.db.query(
  "select public.create_domestic_session($1, $2, $3, $4) as created",
  [input.identityId, input.sessionHash, input.expiresAt, input.expectedPasswordHash],
);

await this.db.query(
  "select public.replace_auth_email_token($1, $2, $3, $4)",
  [input.identityId, input.purpose, input.tokenHash, input.expiresAt],
);

await this.db.query(
  "select identity_id from public.verify_domestic_email_token($1)",
  [input.tokenHash],
);

await this.db.query(
  "select identity_id from public.reset_domestic_password($1, $2)",
  [input.tokenHash, input.passwordHash],
);

await this.db.query(
  "select public.revoke_auth_session($1)",
  [sessionHash],
);
```

Map the `created` scalar from `create_domestic_session` to the repository's `Promise<boolean>` return. Wrap each public method in `runPostgresOperation` using stable names such as `auth_register`, `auth_session_lookup`, and `auth_password_reset`. Never log the `values` array.

- [ ] **Step 6: Run focused tests, Auth tests, and typecheck**

Run:

```bash
pnpm exec vitest run tests/unit/auth/postgres-repository.test.ts
pnpm exec vitest run tests/unit/auth
pnpm typecheck
```

Expected: PostgreSQL repository tests PASS, existing Auth tests remain green, and TypeScript exits 0.

- [ ] **Step 7: Commit**

```bash
git add lib/auth/repositories/postgres.ts tests/unit/auth/postgres-repository.test.ts
git commit -m "feat(auth): add native PostgreSQL repository"
```

### Task 6: Backend factory, production guard, and environment contract

**Files:**
- Modify: `lib/auth/repository.ts`
- Create: `tests/unit/auth/domestic-repository-factory.test.ts`
- Modify: `.env.example`
- Modify: `.env.production.example`
- Modify: `docs/deployment/generated/tencent-cloud-domestic-env.example`
- Modify: `README.md`

**Interfaces:**
- Consumes: `SupabaseTransitionDomesticAuthRepository`, `PostgresDomesticAuthRepository`, `DATA_BACKEND`, and `NODE_ENV`.
- Produces: explicit backend selection with no silent fallback and a temporary production PostgreSQL guard.

- [ ] **Step 1: Write failing factory tests**

Create `tests/unit/auth/domestic-repository-factory.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe("domestic Auth repository factory", () => {
  it("selects the Supabase transition backend explicitly", async () => {
    vi.stubEnv("DATA_BACKEND", "supabase");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(getDomesticAuthRepository().constructor.name).toBe(
      "SupabaseTransitionDomesticAuthRepository",
    );
  });

  it("selects PostgreSQL in non-production", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "test");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(getDomesticAuthRepository().constructor.name).toBe(
      "PostgresDomesticAuthRepository",
    );
  });

  it("fails closed for missing and unknown backends", async () => {
    vi.stubEnv("DATA_BACKEND", "invalid");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow("data_backend_invalid");
  });

  it("fails closed when DATA_BACKEND is missing", async () => {
    vi.stubEnv("DATA_BACKEND", "");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow("data_backend_required");
  });

  it("blocks a partial PostgreSQL cutover in production", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "production");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow(
      "postgres_auth_not_ready_for_production",
    );
  });
});
```

- [ ] **Step 2: Run the test and verify the red state**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-repository-factory.test.ts
```

Expected: FAIL because the factory always returns Supabase.

- [ ] **Step 3: Implement explicit selection and the temporary production guard**

In `lib/auth/repository.ts`, cache only after validation:

```ts
import { PostgresDomesticAuthRepository } from "@/lib/auth/repositories/postgres";
import { SupabaseTransitionDomesticAuthRepository } from "@/lib/auth/repositories/supabase";

let repository: DomesticAuthRepository | null = null;

export function getDomesticAuthRepository() {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseTransitionDomesticAuthRepository();
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_auth_not_ready_for_production");
    }
    repository = new PostgresDomesticAuthRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
```

The production guard is intentionally removed only by the final all-domain cutover plan, not by this Auth-only plan.

- [ ] **Step 4: Update tests that load the real factory**

In `tests/unit/auth/domestic-repository.test.ts`, set `DATA_BACKEND=supabase` before importing the repository and restore environment state afterward. Tests using injected fake repositories do not need the environment variable.

- [ ] **Step 5: Document exact environment values**

Add these non-secret entries to all three environment examples:

```dotenv
DATA_BACKEND=supabase
DATABASE_URL=
DATABASE_SSL_MODE=verify-full
DATABASE_CA_CERT=
DATABASE_POOL_MAX=10
DATABASE_CONNECT_TIMEOUT_MS=5000
DATABASE_IDLE_TIMEOUT_MS=30000
DATABASE_STATEMENT_TIMEOUT_MS=10000
```

In `README.md`, state that `postgres` is rejected in production during this phase and that `DATABASE_URL` must never use a `NEXT_PUBLIC_` prefix.

- [ ] **Step 6: Run factory, Auth, lint, and type checks**

Run:

```bash
DATA_BACKEND=supabase pnpm exec vitest run tests/unit/auth
DATA_BACKEND=supabase pnpm lint
DATA_BACKEND=supabase pnpm typecheck
```

Expected: all Auth tests PASS; lint and TypeScript exit 0.

- [ ] **Step 7: Commit**

```bash
git add lib/auth/repository.ts tests/unit/auth/domestic-repository-factory.test.ts tests/unit/auth/domestic-repository.test.ts .env.example .env.production.example docs/deployment/generated/tencent-cloud-domestic-env.example README.md
git commit -m "feat(auth): select data backend explicitly"
```

### Task 7: Disposable PostgreSQL integration environment and lifecycle verification

**Files:**
- Modify: `docs/deployment/generated/domestic-auth-local-fixture.sql`
- Create: `docs/deployment/generated/domestic-auth-integration-cutover.sql`
- Modify: `docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml`
- Create: `tests/integration/auth/postgres-repository.test.ts`
- Modify: `package.json`
- Create: `docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md`

**Interfaces:**
- Consumes: `CLONE_DATABASE_URL`, the PostgreSQL repository, Auth schema, and disposable Docker PostgreSQL.
- Produces: a repeatable real-database test of registration, verification, Session lookup, password reset, and cleanup.

- [ ] **Step 1: Complete the disposable business identity fixture**

Extend `domestic-auth-local-fixture.sql` with the enum and table needed by the current-user join:

```sql
create type public.review_status as enum ('draft', 'pending', 'approved', 'rejected');

create table if not exists public.developer_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  review_status public.review_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

- [ ] **Step 2: Create a persistent integration-only cutover fixture**

Create `domestic-auth-integration-cutover.sql` with this complete integration-only cutover:

```sql
-- Disposable PostgreSQL integration setup only.
-- Never run this fixture on production.

insert into public.auth_identities (
  id, email, password_hash, email_verified_at, status, created_at
)
select
  au.id,
  lower(au.email),
  'pbkdf2_sha256$1$integration$reset_required',
  au.email_confirmed_at,
  case when au.email_confirmed_at is null then 'pending_verification' else 'active' end,
  au.created_at
from auth.users au
join public.profiles p on p.id = au.id
where au.email is not null
on conflict (id) do nothing;

do $$
declare
  missing_identity_count integer;
begin
  select count(*)
  into missing_identity_count
  from public.profiles p
  left join public.auth_identities ai on ai.id = p.id
  where ai.id is null;

  if missing_identity_count <> 0 then
    raise exception 'profiles_without_auth_identities:%', missing_identity_count;
  end if;
end;
$$;

alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references public.auth_identities(id)
  on delete cascade;
```

This fixture intentionally persists inside the disposable Docker volume and must not contain `ROLLBACK`.

- [ ] **Step 3: Mount initialization files in deterministic order**

Update `docker-compose.domestic-auth-dry-run.yml` volumes to mount:

```yaml
- ./domestic-auth-local-fixture.sql:/docker-entrypoint-initdb.d/001-fixture.sql:ro
- ./domestic-auth-schema.sql:/docker-entrypoint-initdb.d/002-auth-schema.sql:ro
- ./domestic-auth-integration-cutover.sql:/docker-entrypoint-initdb.d/003-integration-cutover.sql:ro
```

Keep the existing disposable database name, password, port, and healthcheck.

- [ ] **Step 4: Write the integration test with a hard safety gate**

Create `tests/integration/auth/postgres-repository.test.ts` with the complete lifecycle below:

```ts
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { PostgresDomesticAuthRepository } from "@/lib/auth/repositories/postgres";

const cloneUrl = process.env.CLONE_DATABASE_URL;
const cloneDatabaseName = cloneUrl
  ? new URL(cloneUrl).pathname.replace(/^\//, "")
  : "";
const safeClone = /clone|test|dry_run/i.test(cloneDatabaseName);

if (cloneUrl && !safeClone) {
  throw new Error("refusing_non_clone_database_url");
}

const describeDatabase = safeClone ? describe : describe.skip;

describeDatabase("PostgreSQL domestic Auth lifecycle", () => {
  const pool = new Pool({ connectionString: cloneUrl, ssl: false });
  const repository = new PostgresDomesticAuthRepository(pool);
  const identityId = randomUUID();
  const email = `postgres-auth-${identityId}@example.invalid`;
  const firstPasswordHash = "pbkdf2_sha256$210000$firstsalt$firsthash";
  const resetPasswordHash = "pbkdf2_sha256$210000$resetsalt$resethash";
  const initialVerificationHash = `verify-initial-${identityId}`;
  const replacementVerificationHash = `verify-replacement-${identityId}`;
  const resetHash = `reset-${identityId}`;
  const firstSessionHash = `session-first-${identityId}`;
  const secondSessionHash = `session-second-${identityId}`;
  const staleSessionHash = `session-stale-${identityId}`;

  afterAll(async () => {
    await pool.query("delete from public.auth_identities where id = $1", [
      identityId,
    ]);
    await pool.end();
  });

  it("registers, verifies, restores identity, and revokes Sessions atomically", async () => {
    await repository.createIdentityWithCustomerRole({
      email,
      id: identityId,
      passwordHash: firstPasswordHash,
      status: "pending_verification",
      verificationToken: {
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        tokenHash: initialVerificationHash,
      },
    });

    const registration = await pool.query<{
      identity_count: string;
      profile_count: string;
      role_count: string;
    }>(
      `select
        (select count(*) from public.auth_identities where id = $1) as identity_count,
        (select count(*) from public.profiles where id = $1) as profile_count,
        (select count(*) from public.user_roles where user_id = $1 and role = 'customer') as role_count`,
      [identityId],
    );
    expect(registration.rows[0]).toEqual({
      identity_count: "1",
      profile_count: "1",
      role_count: "1",
    });

    await expect(
      repository.createIdentityWithCustomerRole({
        email,
        id: randomUUID(),
        passwordHash: firstPasswordHash,
        status: "pending_verification",
      }),
    ).rejects.toThrow("email_already_registered");

    await repository.replaceEmailToken({
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      identityId,
      purpose: "email_verification",
      tokenHash: replacementVerificationHash,
    });
    const activeVerificationTokens = await pool.query<{ count: string }>(
      `select count(*)
       from public.auth_email_tokens
       where identity_id = $1
         and purpose = 'email_verification'
         and consumed_at is null`,
      [identityId],
    );
    expect(Number(activeVerificationTokens.rows[0]?.count)).toBe(1);

    await expect(
      repository.verifyEmailWithToken({
        tokenHash: replacementVerificationHash,
      }),
    ).resolves.toEqual({ identityId });
    await expect(
      repository.verifyEmailWithToken({
        tokenHash: replacementVerificationHash,
      }),
    ).resolves.toBeNull();

    await expect(repository.createSession({
      expectedPasswordHash: firstPasswordHash,
      expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
      identityId,
      sessionHash: firstSessionHash,
    })).resolves.toBe(true);
    const customer = await repository.findCurrentUserBySessionHash(
      firstSessionHash,
    );
    expect(customer).toMatchObject({
      developerReviewStatus: null,
      email,
      id: identityId,
      isSuspended: false,
      roles: ["customer"],
      status: "active",
    });

    await pool.query(
      "insert into public.user_roles (user_id, role) values ($1, 'developer')",
      [identityId],
    );
    await pool.query(
      "insert into public.developer_profiles (user_id, review_status) values ($1, 'approved')",
      [identityId],
    );
    const developer = await repository.findCurrentUserBySessionHash(
      firstSessionHash,
    );
    expect(developer?.roles).toEqual(
      expect.arrayContaining(["customer", "developer"]),
    );
    expect(developer?.developerReviewStatus).toBe("approved");

    await repository.replaceEmailToken({
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      identityId,
      purpose: "password_reset",
      tokenHash: resetHash,
    });
    await expect(repository.createSession({
      expectedPasswordHash: firstPasswordHash,
      expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
      identityId,
      sessionHash: secondSessionHash,
    })).resolves.toBe(true);
    await expect(
      repository.resetPasswordWithToken({
        passwordHash: resetPasswordHash,
        tokenHash: resetHash,
      }),
    ).resolves.toEqual({ identityId });

    const resetState = await pool.query<{
      active_sessions: string;
      password_hash: string;
    }>(
      `select
        ai.password_hash,
        (select count(*) from public.auth_sessions s where s.identity_id = ai.id and s.revoked_at is null) as active_sessions
       from public.auth_identities ai
       where ai.id = $1`,
      [identityId],
    );
    expect(resetState.rows[0]).toEqual({
      active_sessions: "0",
      password_hash: resetPasswordHash,
    });
    await expect(repository.createSession({
      expectedPasswordHash: firstPasswordHash,
      expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
      identityId,
      sessionHash: staleSessionHash,
    })).resolves.toBe(false);
    await expect(
      repository.resetPasswordWithToken({
        passwordHash: resetPasswordHash,
        tokenHash: resetHash,
      }),
    ).resolves.toBeNull();
  });
});
```

Direct SQL in this test is limited to assertions, adding the developer fixture, and cleanup; all Auth behavior goes through `PostgresDomesticAuthRepository`.

- [ ] **Step 5: Add a focused package script**

Add to `package.json`:

```json
"test:postgres-auth": "vitest run tests/integration/auth/postgres-repository.test.ts"
```

- [ ] **Step 6: Recreate the disposable database and verify the full lifecycle**

Run:

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml down -v
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d --wait
CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
  DATA_BACKEND=postgres \
  pnpm test:postgres-auth
```

Expected: the integration test file runs without skips and all lifecycle cases PASS.

- [ ] **Step 7: Run the complete repository gate in Supabase transition mode**

Run:

```bash
DATA_BACKEND=supabase pnpm lint
DATA_BACKEND=supabase pnpm typecheck
DATA_BACKEND=supabase pnpm test
DATA_BACKEND=supabase pnpm build
```

Expected: lint and typecheck exit 0, all enabled tests PASS, and Next.js build completes. Existing integration tests without credentials may remain explicitly skipped; the PostgreSQL Auth integration test must already have passed unskipped in Step 6.

- [ ] **Step 8: Record the result and production prohibition**

Create `docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md` containing:

- commit list for Tasks 1-7;
- exact commands and pass/skip counts;
- schema functions added;
- confirmation that PostgreSQL mode no longer uses `SUPABASE_SERVICE_ROLE_KEY` for Auth;
- confirmation that production remains `DATA_BACKEND=supabase`;
- remaining modules before all-domestic cutover;
- confirmation that real funds remain blocked.

- [ ] **Step 9: Commit**

```bash
git add docs/deployment/generated/domestic-auth-local-fixture.sql docs/deployment/generated/domestic-auth-integration-cutover.sql docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml tests/integration/auth/postgres-repository.test.ts package.json docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md
git commit -m "test(auth): verify PostgreSQL Auth lifecycle"
```

## Final Review Checklist

- [ ] `git diff <base>...HEAD -- lib/db/postgres lib/auth docs/deployment/generated tests/unit tests/integration/auth package.json pnpm-lock.yaml README.md` contains no unrelated edits.
- [ ] `rg -n "DATABASE_URL|DATABASE_CA_CERT" app components` returns no client exposure.
- [ ] `rg -n "SUPABASE_SERVICE_ROLE_KEY|createServiceClient" lib/auth/repositories/postgres.ts lib/db/postgres` returns no matches.
- [ ] `rg -n "WECHATPAY|PAYMENT_PROVIDER.*wechat|confirm_mock_payment" lib/auth lib/db/postgres` returns no new real-funds behavior.
- [ ] PostgreSQL Auth integration test ran unskipped against the disposable clone.
- [ ] Full `lint`, `typecheck`, `test`, and `build` evidence is fresh.
- [ ] Production configuration still says `DATA_BACKEND=supabase`.
- [ ] The branch is not deployed to production as part of this plan.
