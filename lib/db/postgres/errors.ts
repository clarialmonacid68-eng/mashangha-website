type PostgresErrorShape = {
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
  if (
    dbError.code &&
    (dbError.code.startsWith("08") || unavailableCodes.has(dbError.code))
  ) {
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
