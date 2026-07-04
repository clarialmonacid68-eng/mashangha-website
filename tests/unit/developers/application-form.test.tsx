import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DeveloperApplicationForm } from "@/components/developers/developer-application-form";

describe("DeveloperApplicationForm", () => {
  it("renders a four-step certification form without starting price", () => {
    render(<DeveloperApplicationForm action={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "提交开发者资料" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "基本信息" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "能力与服务" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "作品案例" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "联系与收款" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "提交审核" })).toBeInTheDocument();
    expect(screen.queryByLabelText("起步价（元）")).toBeNull();
    expect(screen.queryByText("起步价")).toBeNull();
  });
});
