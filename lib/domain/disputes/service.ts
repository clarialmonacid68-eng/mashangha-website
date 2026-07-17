import {
  getDisputeRepository,
  type DisputeDecision,
  type DisputeRepository,
  type OpenOrderDisputeInput,
} from "@/lib/domain/disputes/repository";
import { createServiceInAppNotification } from "@/lib/notifications/repository";
import { logBusinessEvent } from "@/lib/observability/logger";

export type { DisputeDecision, OpenOrderDisputeInput };

export type ResolveDisputeRefundInput = {
  adminId: string;
  notes: string;
};

export type ResolveDisputeResult =
  | { disputeId: string; ok: true }
  | { ok: false; reason: "invalid" };

const decisions: DisputeDecision[] = ["continue", "accept", "refund"];
const rulingTitles: Record<DisputeDecision, string> = {
  accept: "争议裁决：验收结算",
  continue: "争议裁决：继续履约",
  refund: "争议已裁决全额退款",
};
const rulingStatuses: Record<DisputeDecision, string> = {
  accept: "resolved_accept",
  continue: "resolved_continue",
  refund: "resolved_refund",
};

export async function openOrderDispute(
  actorId: string,
  orderId: string,
  input: OpenOrderDisputeInput,
  repository: DisputeRepository = getDisputeRepository(),
) {
  const reason = input.reason.trim();
  if (reason.length < 10) throw new Error("仲裁原因至少 10 个字符");
  if (!decisions.includes(input.requestedResolution)) throw new Error("仲裁诉求不合法");
  return repository.open(actorId, orderId, { ...input, reason });
}

export function getWorkspaceDisputeDetail(
  actorId: string,
  disputeId: string,
  repository: DisputeRepository = getDisputeRepository(),
) {
  return repository.getParticipantDetail(actorId, disputeId);
}

export function listWorkspaceDisputeEvidence(
  actorId: string,
  disputeId: string,
  repository: DisputeRepository = getDisputeRepository(),
) {
  return repository.listParticipantEvidence(actorId, disputeId);
}

export function listAdminDisputes(
  adminId: string,
  repository: DisputeRepository = getDisputeRepository(),
) {
  return repository.listAdminDisputes(adminId);
}

async function resolveAndNotify(
  adminId: string,
  disputeId: string,
  decision: DisputeDecision,
  notes: string,
  repository: DisputeRepository,
) {
  const result = await repository.resolve(adminId, disputeId, decision, notes);
  const status = rulingStatuses[decision];
  for (const recipientId of [result.customerId, result.developerId]) {
    await createServiceInAppNotification({
      actorId: adminId,
      body: notes,
      eventKey: `dispute:${result.dispute.id}:${status}`,
      metadata: { disputeId: result.dispute.id, orderId: result.order.id },
      recipientId,
      title: rulingTitles[decision],
      type: "refund_updated",
    });
  }
  logBusinessEvent("dispute.resolved", {
    disputeId: result.dispute.id,
    orderId: result.order.id,
    resolution: status,
  });
  return result;
}

export function resolveDisputeAsContinue(
  disputeId: string,
  input: ResolveDisputeRefundInput,
  repository: DisputeRepository = getDisputeRepository(),
) {
  const notes = requireNotes(input.notes);
  return resolveAndNotify(input.adminId, disputeId, "continue", notes, repository);
}

export function resolveDisputeAsAccept(
  disputeId: string,
  input: ResolveDisputeRefundInput,
  repository: DisputeRepository = getDisputeRepository(),
) {
  const notes = requireNotes(input.notes);
  return resolveAndNotify(input.adminId, disputeId, "accept", notes, repository);
}

export function resolveDisputeAsFullRefund(
  disputeId: string,
  input: ResolveDisputeRefundInput,
  repository: DisputeRepository = getDisputeRepository(),
) {
  const notes = requireNotes(input.notes);
  return resolveAndNotify(input.adminId, disputeId, "refund", notes, repository);
}

export async function resolveDisputeByDecision(
  input: {
    adminId: string;
    decision: string;
    disputeId: string;
    notes: string;
  },
  repository: DisputeRepository = getDisputeRepository(),
): Promise<ResolveDisputeResult> {
  const notes = input.notes.trim();
  if (!input.disputeId || !notes || !decisions.includes(input.decision as DisputeDecision)) {
    return { ok: false, reason: "invalid" };
  }

  await resolveAndNotify(
    input.adminId,
    input.disputeId,
    input.decision as DisputeDecision,
    notes,
    repository,
  );
  return { disputeId: input.disputeId, ok: true };
}

function requireNotes(notes: string) {
  const normalized = notes.trim();
  if (!normalized) throw new Error("裁决说明不能为空");
  return normalized;
}
