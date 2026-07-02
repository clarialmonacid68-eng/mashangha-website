import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContactBinding } from "@/components/account/contact-binding";

vi.mock("@/lib/auth/client", () => ({
  createClient: () => ({
    auth: {
      updateUser: vi.fn(),
    },
  }),
}));

describe("ContactBinding", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps account recovery email-only and does not collect phone numbers", () => {
    render(<ContactBinding email="customer@example.com" />);

    expect(screen.getByText("登录邮箱")).toBeInTheDocument();
    expect(screen.queryByText(/手机|手机号|短信|验证码/)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /手机|手机号/ })).toBeNull();
  });
});
