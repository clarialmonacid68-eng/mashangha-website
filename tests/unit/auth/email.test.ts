import { afterEach, describe, expect, it, vi } from "vitest";

import { sendAuthEmail } from "@/lib/auth/email";

const SES_ENDPOINT = "https://ses.tencentcloudapi.com";

function setTencentSesEnv(overrides: Record<string, string> = {}) {
  vi.stubEnv("AUTH_EMAIL_PROVIDER", "tencent-ses");
  vi.stubEnv("TENCENTCLOUD_SECRET_ID", "test-secret-id");
  vi.stubEnv("TENCENTCLOUD_SECRET_KEY", "test-secret-key");
  vi.stubEnv("TENCENTCLOUD_SES_FROM_EMAIL", "码上好 <noreply@auth.mshcode.com>");
  vi.stubEnv("TENCENTCLOUD_SES_ENDPOINT", "ses.tencentcloudapi.com");
  vi.stubEnv("TENCENTCLOUD_SES_REGION", "ap-guangzhou");

  for (const [key, value] of Object.entries(overrides)) {
    vi.stubEnv(key, value);
  }
}

function mockSesSuccess(messageId = "msg-123", requestId = "req-123") {
  const fetchMock = vi.fn().mockResolvedValue({
    json: async () => ({
      Response: {
        MessageId: messageId,
        RequestId: requestId,
      },
    }),
    ok: true,
    statusText: "OK",
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockSesFailure() {
  const fetchMock = vi.fn().mockResolvedValue({
    json: async () => ({
      Response: {
        Error: {
          Code: "InvalidTemplateID",
          Message: "template is not reviewed",
        },
        RequestId: "req-failed",
      },
    }),
    ok: true,
    statusText: "OK",
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function getPayload(fetchMock: ReturnType<typeof vi.fn>) {
  expect(fetchMock).toHaveBeenCalledWith(
    SES_ENDPOINT,
    expect.objectContaining({ method: "POST" }),
  );
  const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
  return JSON.parse(init.body);
}

function stringifyCalls(mock: ReturnType<typeof vi.spyOn>) {
  return mock.mock.calls
    .map((call: unknown[]) => JSON.stringify(call))
    .join("\n");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sendAuthEmail", () => {
  it("uses the verify-specific SES template when configured", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_TEMPLATE_ID: "100",
      TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID: "101",
    });
    const fetchMock = mockSesSuccess("msg-verify", "req-verify");
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendAuthEmail({
      kind: "verify",
      link: "https://www.mshcode.com/verify?token=redacted-verify-token",
      to: "user@example.com",
    });

    expect(getPayload(fetchMock).Template.TemplateID).toBe(101);
    expect(JSON.parse(getPayload(fetchMock).Template.TemplateData)).toMatchObject({
      action: "完成邮箱验证",
      link_path: "verify?token=redacted-verify-token",
      title: "验证邮箱账号",
    });
    expect(JSON.parse(getPayload(fetchMock).Template.TemplateData)).not.toHaveProperty(
      "link",
    );
    expect(result).toMatchObject({
      kind: "verify",
      provider: "tencent-ses",
      sesMessageId: "msg-verify",
      sesRequestId: "req-verify",
      templateId: 101,
    });
  });

  it("accepts verification links from the live apex domain", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID: "101",
    });
    const fetchMock = mockSesSuccess();
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    await sendAuthEmail({
      kind: "verify",
      link: "https://mshcode.com/verify?token=redacted-verify-token",
      to: "user@example.com",
    });

    expect(JSON.parse(getPayload(fetchMock).Template.TemplateData)).toMatchObject({
      link_path: "verify?token=redacted-verify-token",
    });
  });

  it("uses the reset-specific SES template when configured", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_RESET_TEMPLATE_ID: "202",
      TENCENTCLOUD_SES_TEMPLATE_ID: "200",
    });
    const fetchMock = mockSesSuccess();
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendAuthEmail({
      kind: "reset",
      link: "https://www.mshcode.com/reset-password?token=redacted-reset-token",
      to: "user@example.com",
    });

    expect(getPayload(fetchMock).Template.TemplateID).toBe(202);
    expect(result.templateId).toBe(202);
  });

  it("falls back to the generic SES template when a kind-specific template is absent", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_TEMPLATE_ID: "300",
    });
    const fetchMock = mockSesSuccess();
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendAuthEmail({
      kind: "verify",
      link: "https://www.mshcode.com/verify?token=redacted-verify-token",
      to: "user@example.com",
    });

    expect(getPayload(fetchMock).Template.TemplateID).toBe(300);
    expect(result.templateId).toBe(300);
  });

  it("fails before sending when a configured template id is not a positive integer", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID: "not-a-number",
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendAuthEmail({
        kind: "verify",
        link: "https://www.mshcode.com/verify?token=redacted-verify-token",
        to: "user@example.com",
      }),
    ).rejects.toThrow("invalid_env:TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns and logs safe Tencent SES success metadata", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_TEMPLATE_ID: "400",
    });
    mockSesSuccess("msg-safe", "req-safe");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendAuthEmail({
      kind: "verify",
      link: "https://www.mshcode.com/verify?token=redacted-verify-token",
      to: "user@example.com",
    });

    expect(result.recipientHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result).toMatchObject({
      provider: "tencent-ses",
      sesMessageId: "msg-safe",
      sesRequestId: "req-safe",
      templateId: 400,
    });
    const logs = stringifyCalls(infoSpy);
    expect(logs).toContain("req-safe");
    expect(logs).toContain("msg-safe");
    expect(logs).toContain(result.recipientHash);
    expect(logs).not.toContain("user@example.com");
    expect(logs).not.toContain("redacted-verify-token");
    expect(logs).not.toContain("https://www.mshcode.com/verify");
    expect(logs).not.toContain("test-secret-key");
  });

  it("logs Tencent SES failures without leaking secrets, full links, tokens, or plaintext email", async () => {
    setTencentSesEnv({
      TENCENTCLOUD_SES_TEMPLATE_ID: "500",
    });
    mockSesFailure();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      sendAuthEmail({
        kind: "reset",
        link: "https://www.mshcode.com/reset-password?token=redacted-reset-token",
        to: "user@example.com",
      }),
    ).rejects.toThrow("tencent_ses_send_failed: InvalidTemplateID");

    const logs = stringifyCalls(errorSpy);
    expect(logs).toContain("InvalidTemplateID");
    expect(logs).toContain("req-failed");
    expect(logs).not.toContain("user@example.com");
    expect(logs).not.toContain("redacted-reset-token");
    expect(logs).not.toContain("https://www.mshcode.com/reset-password");
    expect(logs).not.toContain("test-secret-key");
    expect(logs).not.toContain("test-secret-id");
  });

  it("keeps the console provider usable without Tencent env", async () => {
    vi.stubEnv("AUTH_EMAIL_PROVIDER", "console");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendAuthEmail({
      kind: "verify",
      link: "https://www.mshcode.com/verify?token=redacted-verify-token",
      to: "user@example.com",
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      kind: "verify",
      provider: "console",
    });
    expect(infoSpy).toHaveBeenCalledWith(
      "[auth-email]",
      expect.objectContaining({
        kind: "verify",
        provider: "console",
      }),
    );
  });
});
