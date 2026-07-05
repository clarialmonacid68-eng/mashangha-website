import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import DeveloperDetailPage from "@/app/(marketing)/developers/[id]/page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
}));

vi.mock("@/lib/auth/server", () => ({
  createClient: vi.fn(async () => ({})),
}));

vi.mock("@/lib/domain/developers/service", () => ({
  getPublicDeveloperDetail: vi.fn(async () => ({
    bio: "这是一个用于生产环境验收的完整测试开发者资料，覆盖官网要求的定位、城市、简介、技能、服务范围、代表作品、联系和收款主体信息。",
    city: "西安",
    contact: "test-developer@mshcode.com",
    display_name: "码上好测试开发者",
    headline: "企业网站与 AI 工具交付顾问",
    hourly_rate_cents: null,
    payout_subject_name: "码上好测试服务工作室",
    portfolio_description:
      "为中小企业搭建一个包含需求发布、开发者匹配、订单协作和内容展示的测试案例，用于验证平台完整资料展示效果。",
    portfolio_image_url: "https://www.mshcode.com/window.svg",
    portfolio_title: "码上好测试官网与 AI 助手案例",
    portfolio_url: "https://www.mshcode.com/digital-employees",
    service_scopes: [
      "官网/落地页搭建",
      "AI 客服与知识库接入",
      "业务流程自动化",
      "上线部署与基础运维",
    ],
    skills: ["企业官网开发", "Next.js", "Supabase", "AI 应用集成", "自动化工作流"],
  })),
}));

describe("public developer detail page", () => {
  it("renders public profile depth without exposing private review fields", async () => {
    render(
      await DeveloperDetailPage({
        params: Promise.resolve({ id: "developer-1" }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "码上好测试开发者", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText("企业网站与 AI 工具交付顾问")).toBeInTheDocument();
    expect(screen.getByText("西安")).toBeInTheDocument();
    expect(screen.getByText("可提供服务")).toBeInTheDocument();
    expect(screen.getByText("官网/落地页搭建")).toBeInTheDocument();
    expect(screen.getByText("代表作品")).toBeInTheDocument();
    expect(screen.getByText("码上好测试官网与 AI 助手案例")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看作品链接" })).toHaveAttribute(
      "href",
      "https://www.mshcode.com/digital-employees",
    );
    expect(screen.getByRole("link", { name: "查看作品图片" })).toHaveAttribute(
      "href",
      "https://www.mshcode.com/window.svg",
    );

    expect(screen.queryByText("test-developer@mshcode.com")).toBeNull();
    expect(screen.queryByText("码上好测试服务工作室")).toBeNull();
    expect(screen.queryByText("收款主体")).toBeNull();
  });
});
