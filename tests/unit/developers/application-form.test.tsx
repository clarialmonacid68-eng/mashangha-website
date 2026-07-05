import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DeveloperApplicationForm } from "@/components/developers/developer-application-form";

describe("DeveloperApplicationForm", () => {
  it("renders redesigned certification sections without starting price", () => {
    render(<DeveloperApplicationForm action={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "提交开发者资料" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "公开资料" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "服务能力" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "代表作品" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "审核与联系" })).toBeInTheDocument();
    expect(screen.getByLabelText("一句话定位")).toBeInTheDocument();
    expect(screen.getByLabelText("确认遵守平台交付、退款与争议处理规则")).toBeInTheDocument();
    expect(screen.getByText(/审核通过后会展示在开发者市场/)).toBeInTheDocument();
    expect(screen.getByText(/仅平台审核和订单履约可见/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "提交审核" })).toBeInTheDocument();
    expect(screen.queryByLabelText("起步价（元）")).toBeNull();
    expect(screen.queryByText("起步价")).toBeNull();
  });
});
