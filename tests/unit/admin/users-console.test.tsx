import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AdminUsersConsole } from "@/components/admin/admin-users-console";

const users = [
  {
    created_at: "2026-07-01T00:00:00+00:00",
    developer_profiles: [{ headline: "AI 工程师", review_status: "approved" }],
    display_name: "Ada Studio",
    id: "user-ada",
    is_suspended: false,
    updated_at: "2026-07-04T09:00:00+00:00",
    user_roles: [{ role: "customer" }, { role: "developer" }],
  },
  {
    created_at: "2026-07-02T00:00:00+00:00",
    developer_profiles: [],
    display_name: "Blocked User",
    id: "user-blocked",
    is_suspended: true,
    updated_at: "2026-07-04T10:00:00+00:00",
    user_roles: [{ role: "customer" }],
  },
];

describe("AdminUsersConsole", () => {
  it("renders users in a compact table with collapsed governance controls", () => {
    render(
      <AdminUsersConsole
        query={{ keyword: "Ada", role: "developer" }}
        suspensionAction={vi.fn()}
        users={users}
      />,
    );

    expect(screen.getByRole("heading", { name: "用户管理" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "昵称关键词" })).toHaveValue(
      "Ada",
    );
    expect(screen.getByRole("table", { name: "用户列表" })).toBeInTheDocument();

    const adaRow = screen.getByRole("row", { name: /Ada Studio/ });
    expect(within(adaRow).getByText("customer / developer")).toBeInTheDocument();
    expect(within(adaRow).getByText("已通过")).toBeInTheDocument();
    expect(within(adaRow).getByRole("link", { name: "详情" })).toHaveAttribute(
      "href",
      "/admin/users/user-ada",
    );

    const blockedRow = screen.getByRole("row", { name: /Blocked User/ });
    expect(within(blockedRow).getByText("已封禁")).toBeInTheDocument();
    expect(within(blockedRow).getByText("解封")).toBeInTheDocument();

    const governance = within(adaRow).getByText("封禁").closest("details");
    expect(governance).not.toHaveAttribute("open");
  });
});
