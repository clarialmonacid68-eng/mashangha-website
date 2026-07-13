export async function runAdminOperation<T>(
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
    const value = error as { code?: string; message?: string };
    console.error("postgres_operation_failed", {
      code: value.code ?? null,
      durationMs: Date.now() - startedAt,
      operation,
    });
    if (value.message?.startsWith("admin_")) throw error;
    if (value.code?.startsWith("08")) {
      throw new Error("admin_database_unavailable", { cause: error });
    }
    throw new Error("admin_repository_failed", { cause: error });
  }
}
