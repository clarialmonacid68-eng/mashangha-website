type PostgresError = {
  cause?: unknown;
  code?: string;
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

function isUnavailable(error: PostgresError): boolean {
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
      isUnavailable(error.cause as PostgresError),
  );
}

export async function runNotificationOperation<T>(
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
    const value = error as PostgresError;
    console.error("postgres_operation_failed", {
      code: value.code ?? null,
      durationMs: Date.now() - startedAt,
      operation,
    });
    if (value.message?.startsWith("notification_")) throw error;
    if (isUnavailable(value)) {
      throw new Error("notification_database_unavailable", { cause: error });
    }
    throw new Error("notification_repository_failed", { cause: error });
  }
}
