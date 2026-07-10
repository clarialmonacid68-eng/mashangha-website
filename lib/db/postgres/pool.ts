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

export async function checkPostgresHealth(
  pool: Pick<Pool, "query"> = getPostgresPool(),
) {
  const result = await pool.query<{ ok: number }>("select 1 as ok");
  return result.rows[0]?.ok === 1;
}
