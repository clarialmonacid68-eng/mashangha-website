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

const unavailableMessages = new Set([
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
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
  if (isUnavailableError(dbError)) {
    return new Error("auth_database_unavailable", { cause: error });
  }
  return new Error("auth_repository_failed", { cause: error });
}

function isUnavailableError(error: PostgresErrorShape) {
  if (
    error.code &&
    (error.code.startsWith("08") || unavailableCodes.has(error.code))
  ) {
    return true;
  }

  if (error.message && unavailableMessages.has(error.message)) {
    return true;
  }

  if (error.cause && error.cause !== error && typeof error.cause === "object") {
    return isUnavailableError(error.cause as PostgresErrorShape);
  }

  return false;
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
