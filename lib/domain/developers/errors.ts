type PostgresErrorShape = {
  cause?: unknown;
  code?: string;
  constraint?: string;
  message?: string;
};

const unavailableCodes = new Set([
  "53300",
  "57P01",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
]);

function isUnavailable(error: PostgresErrorShape): boolean {
  if (
    error.code &&
    (error.code.startsWith("08") || unavailableCodes.has(error.code))
  ) {
    return true;
  }
  return Boolean(
    error.cause &&
      error.cause !== error &&
      typeof error.cause === "object" &&
      isUnavailable(error.cause as PostgresErrorShape),
  );
}

export async function runDeveloperPostgresOperation<T>(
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
    if (dbError.message === "developer_actor_unavailable") throw error;
    if (isUnavailable(dbError)) {
      throw new Error("developer_database_unavailable", { cause: error });
    }
    throw new Error("developer_repository_failed", { cause: error });
  }
}
