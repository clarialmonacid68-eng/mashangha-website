import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ProductsPage from "@/app/(marketing)/products/page";

vi.mock("@/lib/auth/server", () => ({
  createClient: vi.fn(async () => ({})),
}));

vi.mock("@/lib/domain/products/service", () => ({
  listPublishedProducts: vi.fn(async () => []),
}));

describe("public products page", () => {
  it("uses customer-scenario category chips instead of a native select", async () => {
    render(
      await ProductsPage({
        searchParams: Promise.resolve({}),
      }),
    );

    const filters = screen.getByRole("search", { name: "筛选 AI 应用" });

    expect(within(filters).queryByRole("combobox")).toBeNull();
    for (const label of [
      "全部",
      "客服接待",
      "销售获客",
      "内容运营",
      "办公提效",
      "数据处理",
      "自动化工具",
      "模板方案",
    ]) {
      expect(within(filters).getByRole("link", { name: label })).toBeInTheDocument();
    }
  });
});
