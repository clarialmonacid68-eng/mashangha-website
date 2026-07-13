import {
  getDemandRepository,
  type DemandRepository,
  type DemandReviewDecision,
} from "@/lib/domain/demands/repository";
import { parseDemandFilters, parseDemandInput, type DemandFilters, type DemandInput } from "@/lib/domain/demands/schema";
import { logBusinessEvent } from "@/lib/observability/logger";

export type { DemandFilters, DemandInput };

export async function createDemandDraft(actorId: string, input: DemandInput, repository: DemandRepository = getDemandRepository()) {
  return repository.createDraft(actorId, parseDemandInput(input));
}
export async function updateDemandDraft(actorId: string, demandId: string, input: DemandInput, repository: DemandRepository = getDemandRepository()) {
  return repository.updateDraft(actorId, demandId, parseDemandInput(input));
}
export function submitDemandForReview(actorId: string, demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.submitForReview(actorId, demandId); }
export function publishDemand(demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.publish(demandId); }
export function markDemandMatched(demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.markMatched(demandId); }
export function closeDemand(actorId: string, demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.close(actorId, demandId); }
export function listCustomerDemands(actorId: string, repository: DemandRepository = getDemandRepository()) { return repository.listCustomer(actorId); }
export function getCustomerDemandQuoteContext(actorId: string, demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.getCustomerQuoteContext(actorId, demandId); }
export function listPublishedDemands(input: DemandFilters = {}, repository: DemandRepository = getDemandRepository()) { return repository.listPublished(parseDemandFilters(input)); }
export function getPublishedDemandDetail(demandId: string, repository: DemandRepository = getDemandRepository()) { return repository.getPublishedDetail(demandId); }

export function listAdminDemands(
  adminId: string,
  repository: DemandRepository = getDemandRepository(),
) {
  return repository.listAdmin(adminId);
}

export type DemandModerationResult =
  | { entityId: string; ok: true }
  | { ok: false; reason: "missing_note" };

export async function reviewDemand(
  input: {
    adminId: string;
    decision: string;
    demandId: string;
    note: string;
  },
  repository: DemandRepository = getDemandRepository(),
): Promise<DemandModerationResult> {
  const note = input.note.trim();
  if (
    !input.demandId ||
    !note ||
    (input.decision !== "approve" && input.decision !== "reject")
  ) {
    return { ok: false, reason: "missing_note" };
  }
  await repository.reviewAdmin(
    input.adminId,
    input.demandId,
    input.decision as DemandReviewDecision,
    note,
  );
  logBusinessEvent(
    input.decision === "approve" ? "demand.approved" : "demand.rejected",
    { demandId: input.demandId },
  );
  return { entityId: input.demandId, ok: true };
}

export async function setDemandSuspension(
  input: {
    adminId: string;
    demandId: string;
    note: string;
    suspended: boolean;
  },
  repository: DemandRepository = getDemandRepository(),
) {
  const note = input.note.trim();
  if (!note) throw new Error("暂停或恢复必须填写原因");
  await repository.setAdminSuspended(
    input.adminId,
    input.demandId,
    input.suspended,
    note,
  );
  logBusinessEvent(
    input.suspended ? "demand.suspended" : "demand.resumed",
    { demandId: input.demandId },
  );
}
