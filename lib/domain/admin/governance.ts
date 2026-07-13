import {
  getAdminRepository,
  type AdminRepository,
} from "@/lib/domain/admin/repository";
import { logBusinessEvent } from "@/lib/observability/logger";

export async function setUserSuspension(
  input: { adminId: string; note: string; suspended: boolean; userId: string },
  repository: AdminRepository = getAdminRepository(),
) {
  const note = input.note.trim();
  if (!note) {
    throw new Error("封禁或解封必须填写原因");
  }
  if (input.suspended && input.adminId === input.userId) {
    throw new Error("admin_self_suspension_forbidden");
  }

  await repository.setUserSuspension(
    input.adminId,
    input.userId,
    input.suspended,
    note,
  );

  logBusinessEvent(input.suspended ? "user.suspended" : "user.unsuspended", {
    userId: input.userId,
  });
}

export async function recordPaymentReview(
  input: { adminId: string; note: string; paymentId: string },
  repository: AdminRepository = getAdminRepository(),
) {
  const note = input.note.trim();
  if (!note) {
    throw new Error("人工核对必须填写结论");
  }

  await repository.recordPaymentReview(input.adminId, input.paymentId, note);
}
