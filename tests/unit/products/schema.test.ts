import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  productCategories,
  productCategoryLabels,
} from "@/lib/domain/products/schema";

const migrationDir = join(process.cwd(), "supabase", "migrations");

function readNormalizedMigrationSql() {
  return readdirSync(migrationDir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => readFileSync(join(migrationDir, file), "utf8"))
    .join("\n")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

describe("product schema database grants", () => {
  it("allows service role clients to review products in admin workflows", () => {
    const sql = readNormalizedMigrationSql();

    expect(sql).toContain(
      "grant select, update on public.products to service_role",
    );
  });
});

describe("product category taxonomy", () => {
  it("uses buyer-facing scenario categories for new products", () => {
    expect(productCategories).toEqual([
      "customer_service",
      "sales_growth",
      "content_ops",
      "office_productivity",
      "data_processing",
      "automation_tool",
      "template",
    ]);

    expect(productCategoryLabels).toMatchObject({
      customer_service: "客服接待",
      sales_growth: "销售获客",
      content_ops: "内容运营",
      office_productivity: "办公提效",
      data_processing: "数据处理",
      automation_tool: "自动化工具",
      template: "模板方案",
    });
  });
});
