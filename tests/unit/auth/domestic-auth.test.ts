import { describe, expect, it, vi } from "vitest";

import {
  createPasswordHash,
  createSessionCookie,
  createTokenPair,
  normalizeEmail,
  verifyPassword,
} from "@/lib/auth/domestic";
import { buildAuthEmail } from "@/lib/auth/email";

describe("domestic auth primitives", () => {
  it("normalizes email accounts without accepting phone identifiers", () => {
    expect(normalizeEmail("  User@Example.COM  ")).toBe("user@example.com");
    expect(() => normalizeEmail("13800138000")).toThrow("email_required");
  });

  it("hashes passwords with pbkdf2 and verifies without storing plaintext", async () => {
    const passwordHash = await createPasswordHash("Test-Password-Aa1!");

    expect(passwordHash).toMatch(/^pbkdf2_sha256\$/);
    expect(passwordHash).not.toContain("Test-Password-Aa1!");
    await expect(verifyPassword("Test-Password-Aa1!", passwordHash)).resolves.toBe(
      true,
    );
    await expect(verifyPassword("wrong-password", passwordHash)).resolves.toBe(
      false,
    );
  });

  it("creates one-time token pairs that only expose the raw token once", () => {
    const tokenPair = createTokenPair("email_verification");

    expect(tokenPair.rawToken).toMatch(/^msh_verify_/);
    expect(tokenPair.tokenHash).toHaveLength(64);
    expect(tokenPair.tokenHash).not.toContain(tokenPair.rawToken);
  });

  it("builds secure session cookies with httpOnly defaults", () => {
    vi.stubEnv("NODE_ENV", "production");

    const cookie = createSessionCookie("raw-session-token");

    expect(cookie.name).toBe("msh_session");
    expect(cookie.value).toBe("raw-session-token");
    expect(cookie.options.httpOnly).toBe(true);
    expect(cookie.options.sameSite).toBe("lax");
    expect(cookie.options.secure).toBe(true);
    expect(cookie.options.path).toBe("/");
    expect(cookie.options.maxAge).toBeGreaterThan(0);

    vi.unstubAllEnvs();
  });
});

describe("auth email content", () => {
  it("renders verification email without phone or SMS language", () => {
    const email = buildAuthEmail({
      kind: "verify",
      link: "https://www.mshcode.com/verify?token=abc",
    });

    expect(email.subject).toContain("验证邮箱");
    expect(email.text).toContain("https://www.mshcode.com/verify?token=abc");
    expect(email.text).not.toMatch(/手机|短信|验证码/);
  });

  it("renders password reset email for bound email recovery only", () => {
    const email = buildAuthEmail({
      kind: "reset",
      link: "https://www.mshcode.com/reset-password?token=abc",
    });

    expect(email.subject).toContain("重置密码");
    expect(email.text).toContain("绑定邮箱");
    expect(email.text).not.toMatch(/手机|短信/);
  });
});
