import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AdminShell } from "@/components/admin/admin-shell";
import { SiteHeader } from "@/components/marketing/site-header";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";

describe("application shells", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the public marketplace navigation", () => {
    render(<SiteHeader />);

    expect(screen.getByRole("link", { name: "码上好" })).toHaveAttribute(
      "href",
      "/",
    );
    const mainNavigation = screen.getByLabelText("主导航");
    expect(
      within(mainNavigation).getByRole("link", { name: "需求市场" }),
    ).toBeInTheDocument();
    expect(
      within(mainNavigation).getByRole("link", { name: "开发者市场" }),
    ).toBeInTheDocument();
  });

  it("shows register before login for anonymous visitors", () => {
    const { container } = render(<SiteHeader />);

    const desktopActions = container.querySelector(".site-actions");

    expect(desktopActions).not.toBeNull();
    expect(screen.getAllByRole("link", { name: "注册" })).toHaveLength(2);
    expect(
      within(desktopActions as HTMLElement).getByRole("link", {
        name: "注册",
      }),
    ).toHaveAttribute("href", "/register");
    expect(
      within(screen.getByLabelText("移动端导航")).getByRole("link", {
        name: "注册",
      }),
    ).toHaveAttribute("href", "/register");

    const desktopLinks = within(desktopActions as HTMLElement)
      .getAllByRole("link")
      .map((link) => link.textContent);

    expect(desktopLinks.indexOf("注册")).toBeLessThan(
      desktopLinks.indexOf("登录"),
    );
  });

  it("renders account actions in the public header for signed-in users", () => {
    render(<SiteHeader userEmail="signed-in@example.com" />);

    expect(screen.getAllByText("signed-in@example.com")).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "进入工作台" })).toHaveLength(2);
    for (const link of screen.getAllByRole("link", { name: "进入工作台" })) {
      expect(link).toHaveAttribute("href", "/workspace/settings");
    }
    expect(screen.getAllByRole("button", { name: "退出登录" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "登录" })).toBeNull();
  });

  it("renders customer workspace navigation", () => {
    render(<WorkspaceShell role="customer">内容</WorkspaceShell>);

    expect(screen.getByText("客户工作台")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "我的需求" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "进入后台" })).toBeNull();
    expect(screen.getByText("内容")).toBeInTheDocument();
  });

  it("shows an admin entry in the workspace sidebar for admin accounts", () => {
    render(
      <WorkspaceShell canAccessAdmin role="customer">
        内容
      </WorkspaceShell>,
    );

    const adminEntry = screen.getByRole("region", { name: "管理入口" });

    expect(within(adminEntry).getByText("管理员可见")).toBeInTheDocument();
    expect(within(adminEntry).getByRole("link", { name: "进入后台" })).toHaveAttribute(
      "href",
      "/admin/users",
    );
    expect(screen.getByText("内容")).toBeInTheDocument();
  });

  it("renders domestic sign out from the workspace sidebar", () => {
    render(<WorkspaceShell role="customer">内容</WorkspaceShell>);

    const signOutButton = screen.getByRole("button", { name: "退出登录" });
    expect(signOutButton).toHaveAttribute("type", "submit");
    expect(signOutButton.closest("form")).not.toBeNull();
  });

  it("renders admin navigation", () => {
    render(<AdminShell>后台内容</AdminShell>);

    expect(screen.getByText("运营后台")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "审核中心" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "用户管理" })).toHaveAttribute(
      "href",
      "/admin/users",
    );
    expect(screen.getByText("后台内容")).toBeInTheDocument();
  });
});
