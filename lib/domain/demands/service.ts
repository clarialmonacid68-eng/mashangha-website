import { getDemandRepository, type DemandRepository } from "@/lib/domain/demands/repository";
import { parseDemandFilters, parseDemandInput, type DemandFilters, type DemandInput } from "@/lib/domain/demands/schema";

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
