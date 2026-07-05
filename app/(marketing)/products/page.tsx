import type { Metadata } from "next";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import {
  productCategories,
  productCategoryLabels,
} from "@/lib/domain/products/schema";
import { listPublishedProducts } from "@/lib/domain/products/service";
import { createClient } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "AI 应用市场 | 码上好",
  description: "查看开发者上架、经平台审核的现成 AI 应用与工具，登记购买意向后线下确认合作。",
  alternates: { canonical: "/products" },
};

const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  maximumFractionDigits: 0,
});

function parseCategory(value?: string) {
  return productCategories.includes(value as (typeof productCategories)[number])
    ? value
    : undefined;
}

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; keyword?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const products = await listPublishedProducts(supabase, {
    category: parseCategory(params.category),
    keyword: params.keyword,
  });

  return (
    <main className="marketing-page">
      <header className="marketplace-heading">
        <span className="eyebrow">AI 应用市场</span>
        <h1>即买即用的 AI 应用</h1>
        <p>
          由认证开发者上架、经平台审核公开。当前阶段仅支持登记购买意向，后续由双方线下确认合同、付款和交付方式。
        </p>
      </header>

      <form action="/products" className="marketplace-filters">
        <input
          defaultValue={params.keyword}
          name="keyword"
          placeholder="搜索关键词"
        />
        <select defaultValue={params.category ?? ""} name="category">
          <option value="">全部类别</option>
          {productCategories.map((category) => (
            <option key={category} value={category}>
              {productCategoryLabels[category]}
            </option>
          ))}
        </select>
        <button type="submit">筛选</button>
      </form>

      {products.length ? (
        <div className="marketplace-grid">
          {products.map((product) => (
            <Link href={`/products/${product.id}`} key={product.id}>
              <Card className="marketplace-card">
                <span className="status-badge">
                  {productCategoryLabels[
                    product.category as keyof typeof productCategoryLabels
                  ] ?? product.category}
                </span>
                <h2>{product.title}</h2>
                <p>{product.summary}</p>
                <strong>{currency.format(product.price_cents / 100)}</strong>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card className="empty-state">
          <h2>暂时没有上架的 AI 应用</h2>
          <p>开发者上架并通过审核后会显示在这里，不使用演示数据填充。</p>
        </Card>
      )}
    </main>
  );
}
