export async function runDisputeOperation<T>(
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
    const value = error as { code?: string; constraint?: string; message?: string };
    console.error("postgres_operation_failed", {
      code: value.code ?? null,
      constraint: value.constraint ?? null,
      durationMs: Date.now() - startedAt,
      operation,
    });
    if (value.message?.startsWith("dispute_")) throw error;
    if (value.code === "23505" && value.constraint?.includes("disputes_order_id")) {
      throw new Error("dispute_already_exists", { cause: error });
    }
    if (value.code?.startsWith("08")) {
      throw new Error("dispute_database_unavailable", { cause: error });
    }
    throw new Error("dispute_repository_failed", { cause: error });
  }
}
