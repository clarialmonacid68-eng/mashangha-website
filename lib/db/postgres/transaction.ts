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
