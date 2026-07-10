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
  validateDatabaseUrl(connectionString);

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

function validateDatabaseUrl(connectionString: string) {
  let databaseUrl: URL;

  try {
    databaseUrl = new URL(connectionString);
  } catch {
    throw new Error("database_url_invalid");
  }

  if (!new Set(["postgres:", "postgresql:"]).has(databaseUrl.protocol)) {
    throw new Error("database_url_invalid");
  }

  if (connectionString.includes("?") || connectionString.includes("#")) {
    throw new Error("database_url_options_not_allowed");
  }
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
