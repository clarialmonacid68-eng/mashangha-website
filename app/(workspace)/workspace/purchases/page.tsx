import { redirect } from "next/navigation";

import { Card } from "@/components/ui/card";
import { listBuyerPurchases } from "@/lib/domain/products/service";
import { createClient } from "@/lib/auth/server";

const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  maximumFractionDigits: 0,
});

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; error?: string }>;
}) {
  const query = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const purchases = await listBuyerPurchases(supabase, user.id);

  return (
    <div className="workspace-page">
      <div>
        <p className="eyebrow">工作台</p>
        <h1>我的购买</h1>
        <p className="auth-intro">
          AI 应用市场的购买意向记录。当前阶段不提供平台内付款，后续请与开发者线下确认合同、付款和交付方式。
        </p>
      </div>

      {query.created ? (
        <p className="auth-message">已登记购买意向，请与开发者线下确认合作与付款。</p>
      ) : null}
      {query.error ? (
        <p className="auth-message">{decodeURIComponent(query.error)}</p>
      ) : null}

      {purchases?.length ? (
        <div className="workspace-list">
          {purchases.map((purchase) => (
            <Card className="settings-card" key={purchase.id}>
              <span className="status-badge">
                {purchase.status === "paid" ? "已交付" : "已登记意向"}
              </span>
              <h2>{purchase.products?.title ?? "AI 应用"}</h2>
              <p>金额：{currency.format(purchase.amount_cents / 100)}</p>
              {purchase.status === "pending_payment" ? (
                <p className="auth-message">
                  平台已记录购买意向。请与开发者线下确认合同、付款和交付安排。
                </p>
              ) : (
                <div>
                  <p className="application-label">交付内容（授权码 / 链接）</p>
                  <code className="account-id">
                    {purchase.delivered_payload ?? "—"}
                  </code>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <Card className="settings-card">
          <h2>还没有购买记录</h2>
          <p>
            前往 AI 应用市场登记你感兴趣的现成 AI 应用。
          </p>
        </Card>
      )}
    </div>
  );
}
