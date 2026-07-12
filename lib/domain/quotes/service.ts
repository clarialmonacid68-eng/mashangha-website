import { getQuoteRepository, type QuoteInput, type QuoteRepository } from "@/lib/domain/quotes/repository";

export type { QuoteInput };

function validateQuoteInput(input: QuoteInput) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("报价金额必须大于 0");
  if (!Number.isInteger(input.deliveryDays) || input.deliveryDays <= 0) throw new Error("工期必须大于 0");
  if (input.proposal.trim().length < 20) throw new Error("方案说明至少 20 个字符");
  if (Number.isNaN(new Date(input.expiresAt).getTime())) throw new Error("有效期格式不正确");
}

export async function createQuote(actorId: string, demandId: string, input: QuoteInput, repository: QuoteRepository = getQuoteRepository()) {
  validateQuoteInput(input);
  return repository.create(actorId, demandId, { ...input, proposal: input.proposal.trim() });
}
export function selectQuoteForOrder(actorId: string, quoteId: string, repository: QuoteRepository = getQuoteRepository()) { return repository.selectForOrder(actorId, quoteId); }
export function listQuotesForCustomerDemand(demandId: string, repository: QuoteRepository = getQuoteRepository()) { return repository.listForCustomerDemand(demandId); }
export function listDeveloperQuotes(developerId: string, repository: QuoteRepository = getQuoteRepository()) { return repository.listDeveloper(developerId); }
