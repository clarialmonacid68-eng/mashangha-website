import { expect, test } from "@playwright/test";

import {
  createDemandDraft,
  publishDemand,
  submitDemandForReview,
} from "@/lib/domain/demands/repositories/supabase";
import { createQuote, selectQuoteForOrder } from "@/lib/domain/quotes/repositories/supabase";
import {
  approveDeveloper,
  createAdminClient,
  createSignedInUser,
} from "./marketplace-flow-helpers";

test("customer publishes demand, selects quote and starts order collaboration", async () => {
  const admin = createAdminClient();
  const customer = await createSignedInUser(admin, "customer");
  const developer = await createSignedInUser(admin, "developer");
  await approveDeveloper(admin, developer.userId);

  const demand = await createDemandDraft(admin, customer.userId, {
    attachments: [],
    budgetMaxCents: 800_000,
    budgetMinCents: 300_000,
    cooperationMode: "fixed_scope",
    description: "希望在企业官网接入 AI 客服，支持产品问答、线索收集和人工联系方式展示。",
    expectedDeliveryDays: 21,
    projectType: "ai_app",
    title: "企业官网接入 AI 客服",
  });
  await submitDemandForReview(admin, customer.userId, demand.id);
  await publishDemand(admin, demand.id);

  const quote = await createQuote(admin, developer.userId, demand.id, {
    amountCents: 500_000,
    deliveryDays: 14,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    proposal: "我会完成客服组件、知识库接入、后台配置和上线部署，确保客户可以直接试用。",
  });
  const order = await selectQuoteForOrder(admin, customer.userId, quote.id);

  expect(order.status).toBe("in_progress");
});

test("customer can publish a digital employee demand", async () => {
  const admin = createAdminClient();
  const customer = await createSignedInUser(admin, "digital-customer");

  const demand = await createDemandDraft(admin, customer.userId, {
    attachments: [],
    budgetMaxCents: 600_000,
    budgetMinCents: 200_000,
    cooperationMode: "fixed_scope",
    description:
      "希望定制一个销售数字员工，支持客户问答、线索收集、跟进提醒和基础数据看板。",
    expectedDeliveryDays: 15,
    projectType: "digital_employee",
    title: "销售线索跟进数字员工",
  });

  expect(demand.project_type).toBe("digital_employee");

  await submitDemandForReview(admin, customer.userId, demand.id);
  const published = await publishDemand(admin, demand.id);

  expect(published.status).toBe("published");
  expect(published.project_type).toBe("digital_employee");
});
