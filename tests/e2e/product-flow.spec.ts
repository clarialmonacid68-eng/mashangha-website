import { expect, test, type Page } from "@playwright/test";

import {
  confirmProductPurchase,
  createProductForReview,
  listBuyerPurchases,
  purchaseProduct,
} from "@/lib/domain/products/service";
import {
  approveDeveloper,
  createAdminClient,
  createSignedInUser,
} from "./marketplace-flow-helpers";

const PASSWORD = "Test-Password-Aa1!";

async function createConfirmedUser(label: string) {
  const admin = createAdminClient();
  const email = `product-ui-${label}-${crypto.randomUUID()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  expect(error).toBeNull();
  expect(data.user).not.toBeNull();
  return { email, userId: data.user!.id };
}

async function grantAdminRole(userId: string) {
  const admin = createAdminClient();
  const { error } = await admin
    .from("user_roles")
    .upsert({ role: "admin", user_id: userId });
  expect(error).toBeNull();
}

async function loginWithPassword(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱地址").fill(email);
  await page.getByLabel("密码").fill(PASSWORD);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/workspace\/settings$/);
}

test("buyer purchases a published product and receives fulfillment payload", async () => {
  const admin = createAdminClient();
  const seller = await createSignedInUser(admin, "product-seller");
  const buyer = await createSignedInUser(admin, "product-buyer");
  await approveDeveloper(admin, seller.userId);

  const fulfillment = `license-${crypto.randomUUID()}`;
  const product = await createProductForReview(seller.client, {
    category: "ai_agent",
    description:
      "一个面向客服团队的 AI 智能体模板，包含知识库接入、对话引导和交付说明。",
    fulfillment,
    priceYuan: 199,
    summary: "客服 AI 智能体模板",
    title: `客服 AI 智能体 ${crypto.randomUUID().slice(0, 8)}`,
  });

  const { data: published, error: publishError } = await admin
    .from("products")
    .update({
      published_at: new Date().toISOString(),
      review_notes: "E2E approved",
      status: "published",
    })
    .eq("id", product.id)
    .select("id, status")
    .single();

  expect(publishError).toBeNull();
  expect(published?.status).toBe("published");

  const purchase = await purchaseProduct(buyer.client, product.id);

  expect(purchase.status).toBe("pending_payment");
  expect(purchase.amount_cents).toBe(19_900);
  expect(purchase.buyer_id).toBe(buyer.userId);
  expect(purchase.seller_id).toBe(seller.userId);

  const confirmed = await confirmProductPurchase(buyer.client, purchase.id);

  expect(confirmed.status).toBe("paid");
  expect(confirmed.delivered_payload).toBe(fulfillment);

  const purchases = await listBuyerPurchases(buyer.client, buyer.userId);
  const listedPurchase = purchases.find((item) => item.id === purchase.id);

  expect(listedPurchase).toMatchObject({
    delivered_payload: fulfillment,
    id: purchase.id,
    status: "paid",
  });
});

test("buyer can purchase a product through the rendered marketplace UI", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);

  const admin = createAdminClient();
  const seller = await createConfirmedUser("seller");
  const buyer = await createConfirmedUser("buyer");
  const operator = await createConfirmedUser("admin");
  await approveDeveloper(admin, seller.userId);
  await grantAdminRole(operator.userId);

  const title = `UI 商品 ${crypto.randomUUID().slice(0, 8)}`;
  const fulfillment = `license-ui-${crypto.randomUUID()}`;

  const sellerContext = await browser.newContext({ baseURL: baseURL! });
  const buyerContext = await browser.newContext({ baseURL: baseURL! });
  const adminContext = await browser.newContext({ baseURL: baseURL! });
  const sellerPage = await sellerContext.newPage();
  const buyerPage = await buyerContext.newPage();
  const adminPage = await adminContext.newPage();

  try {
    await loginWithPassword(sellerPage, seller.email);
    await sellerPage.goto("/workspace/developer/products");
    await sellerPage.getByLabel("产品标题").fill(title);
    await sellerPage.getByLabel("一句话简介").fill("浏览器验收商品");
    await sellerPage
      .getByLabel("详细介绍")
      .fill("这是通过真实页面路径上架的 AI 应用商品，用于验证商品购买闭环。");
    await sellerPage.getByLabel("类别").selectOption("ai_agent");
    await sellerPage.getByLabel("价格（元）").fill("199");
    await sellerPage.getByLabel("交付内容（授权码或访问链接）").fill(fulfillment);
    await sellerPage.getByRole("button", { name: "提交上架审核" }).click();
    await expect(sellerPage.getByText("已提交审核。")).toBeVisible();

    await loginWithPassword(adminPage, operator.email);
    await adminPage.goto("/admin/products");
    const productCard = adminPage.locator(".settings-card", { hasText: title });
    await expect(productCard).toBeVisible();
    await productCard
      .getByRole("textbox", { name: "审核备注" })
      .fill("商品介绍完整，交付内容可用，准予上架。");
    await productCard.getByRole("button", { name: "通过上架" }).click();
    await expect(adminPage.getByText("已处理产品：")).toBeVisible();

    await loginWithPassword(buyerPage, buyer.email);
    await buyerPage.goto("/products");
    await expect(buyerPage.getByRole("heading", { name: "即买即用的 AI 应用" })).toBeVisible();
    await buyerPage.getByRole("link", { name: new RegExp(title) }).click();
    await expect(buyerPage.getByRole("heading", { name: title })).toBeVisible();
    await buyerPage.getByRole("button", { name: "立即购买（模拟）" }).click();
    await expect(buyerPage).toHaveURL(/\/workspace\/purchases\?created=1$/);
    await expect(buyerPage.getByText("已创建订单，请确认模拟付款。")).toBeVisible();
    await buyerPage.getByRole("button", { name: "确认模拟付款" }).click();
    await expect(buyerPage).toHaveURL(/\/workspace\/purchases\?paid=1$/);
    await expect(buyerPage.getByText("付款已确认。")).toBeVisible();
    await expect(buyerPage.getByText(fulfillment)).toBeVisible();
  } finally {
    await sellerContext.close();
    await buyerContext.close();
    await adminContext.close();
  }
});
