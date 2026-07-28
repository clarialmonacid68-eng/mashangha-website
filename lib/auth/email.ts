import crypto from "node:crypto";

type AuthEmailKind = "reset" | "verify";
type AuthEmailProvider = "console" | "tencent-ses";

const TENCENT_SES_TEMPLATE_ORIGINS = new Set([
  "https://mshcode.com",
  "https://www.mshcode.com",
]);

export type AuthEmailInput = {
  kind: AuthEmailKind;
  link: string;
};

export type AuthEmailContent = {
  html: string;
  subject: string;
  text: string;
};

export type SendAuthEmailInput = AuthEmailInput & {
  to: string;
};

export type AuthEmailSendResult = {
  kind: AuthEmailKind;
  provider: AuthEmailProvider;
  recipientHash: string;
  sesMessageId?: string;
  sesRequestId?: string;
  templateId?: number;
};

type TencentSesPayload = {
  Destination: string[];
  FromEmailAddress: string;
  ReplyToAddresses?: string;
  Simple?: {
    Html?: string;
    Text?: string;
  };
  Subject: string;
  Template?: {
    TemplateData: string;
    TemplateID: number;
  };
  TriggerType: number;
};

export function buildAuthEmail(input: AuthEmailInput): AuthEmailContent {
  const isVerify = input.kind === "verify";
  const subject = isVerify
    ? "验证邮箱：请确认你的码上好账号"
    : "重置密码：请设置新的码上好账号密码";
  const title = isVerify ? "验证邮箱账号" : "重置密码";
  const action = isVerify ? "完成邮箱验证" : "重置密码";
  const intro = isVerify
    ? "你正在注册码上好账号。请点击下面的链接完成邮箱验证，验证后即可使用邮箱和密码登录。"
    : "你正在通过绑定邮箱找回码上好账号。请点击下面的链接设置新密码。";
  const expireText = isVerify ? "该验证链接 24 小时内有效。" : "该重置链接 30 分钟内有效。";
  const text = `${title}\n\n${intro}\n\n${action}: ${input.link}\n\n${expireText}\n如果不是你本人操作，可以忽略这封邮件。`;
  const html = `
    <main style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; line-height: 1.7;">
      <h1 style="font-size: 22px;">${escapeHtml(title)}</h1>
      <p>${escapeHtml(intro)}</p>
      <p>
        <a href="${escapeAttribute(input.link)}" style="display:inline-block;background:#ff5a52;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">
          ${escapeHtml(action)}
        </a>
      </p>
      <p>${escapeHtml(expireText)}</p>
      <p>如果按钮无法打开，请复制下面的链接到浏览器：</p>
      <p style="word-break: break-all;">${escapeHtml(input.link)}</p>
      <p style="color:#6b7280;">如果不是你本人操作，可以忽略这封邮件。</p>
    </main>
  `;

  return { html, subject, text };
}

export async function sendAuthEmail(
  input: SendAuthEmailInput,
): Promise<AuthEmailSendResult> {
  const provider = process.env.AUTH_EMAIL_PROVIDER ?? "tencent-ses";
  const recipientHash = hashRecipient(input.to);

  if (provider === "console") {
    const email = buildAuthEmail(input);
    const result = {
      kind: input.kind,
      provider,
      recipientHash,
      subject: email.subject,
    } satisfies AuthEmailSendResult & { subject: string };
    console.info("[auth-email]", result);
    return result;
  }

  if (provider === "smtp") {
    throw new Error(
      "smtp_provider_not_configured: use AUTH_EMAIL_PROVIDER=tencent-ses for the built-in sender",
    );
  }

  return sendTencentSesEmail(input, recipientHash);
}

async function sendTencentSesEmail(
  input: SendAuthEmailInput,
  recipientHash: string,
): Promise<AuthEmailSendResult> {
  const secretId = requiredEnv("TENCENTCLOUD_SECRET_ID");
  const secretKey = requiredEnv("TENCENTCLOUD_SECRET_KEY");
  const from = requiredEnv("TENCENTCLOUD_SES_FROM_EMAIL");
  const endpoint = process.env.TENCENTCLOUD_SES_ENDPOINT ?? "ses.tencentcloudapi.com";
  const region = process.env.TENCENTCLOUD_SES_REGION ?? "ap-guangzhou";
  const email = buildAuthEmail(input);
  const template = selectTencentSesTemplate(input.kind);
  const payload: TencentSesPayload = {
    Destination: [input.to],
    FromEmailAddress: from,
    Subject: email.subject,
    TriggerType: 1,
  };

  if (template) {
    payload.Template = {
      TemplateData: JSON.stringify({
        action: input.kind === "verify" ? "完成邮箱验证" : "重置密码",
        link_path: tencentSesTemplateLinkPath(input.link),
        title: input.kind === "verify" ? "验证邮箱账号" : "重置密码",
      }),
      TemplateID: template.id,
    };
  } else {
    payload.Simple = {
      Html: Buffer.from(email.html).toString("base64"),
      Text: Buffer.from(email.text).toString("base64"),
    };
  }

  if (process.env.TENCENTCLOUD_SES_REPLY_TO) {
    payload.ReplyToAddresses = process.env.TENCENTCLOUD_SES_REPLY_TO;
  }

  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const headers = signTencentCloudRequest({
    action: "SendEmail",
    body,
    endpoint,
    region,
    secretId,
    secretKey,
    timestamp,
    version: "2020-10-02",
  });
  const response = await fetch(`https://${endpoint}`, {
    body,
    headers,
    method: "POST",
  });
  const result = await response.json().catch(() => null);
  const metadata = {
    kind: input.kind,
    provider: "tencent-ses",
    recipientHash,
    sesMessageId: result?.Response?.MessageId,
    sesRequestId: result?.Response?.RequestId,
    templateId: template?.id,
  } satisfies AuthEmailSendResult;

  if (!response.ok || result?.Response?.Error) {
    const code = result?.Response?.Error?.Code ?? `http_${response.status}`;
    const message = result?.Response?.Error?.Message ?? response.statusText;
    console.error("[auth-email]", {
      ...metadata,
      errorCode: code,
      errorMessage: message,
    });
    throw new Error(`tencent_ses_send_failed: ${code}: ${message}`);
  }

  console.info("[auth-email]", metadata);
  return metadata;
}

function signTencentCloudRequest(input: {
  action: string;
  body: string;
  endpoint: string;
  region: string;
  secretId: string;
  secretKey: string;
  timestamp: number;
  version: string;
}) {
  const service = "ses";
  const algorithm = "TC3-HMAC-SHA256";
  const date = new Date(input.timestamp * 1000).toISOString().slice(0, 10);
  const hashedRequestPayload = sha256Hex(input.body);
  const canonicalHeaders = [
    `content-type:application/json; charset=utf-8`,
    `host:${input.endpoint}`,
    `x-tc-action:${input.action.toLowerCase()}`,
  ].join("\n");
  const signedHeaders = "content-type;host;x-tc-action";
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    "",
    signedHeaders,
    hashedRequestPayload,
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    algorithm,
    String(input.timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const secretDate = hmac(`TC3${input.secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, "tc3_request");
  const signature = hmac(secretSigning, stringToSign, "hex");
  const authorization = [
    `${algorithm} Credential=${input.secretId}/${credentialScope}`,
    `SignedHeaders=${signedHeaders}`,
    `Signature=${signature}`,
  ].join(", ");

  return {
    Authorization: authorization,
    "Content-Type": "application/json; charset=utf-8",
    Host: input.endpoint,
    "X-TC-Action": input.action,
    "X-TC-Region": input.region,
    "X-TC-Timestamp": String(input.timestamp),
    "X-TC-Version": input.version,
  };
}

function hmac(
  key: crypto.BinaryLike | crypto.KeyObject,
  value: string,
  encoding?: crypto.BinaryToTextEncoding,
) {
  const digest = crypto.createHmac("sha256", key).update(value).digest();

  return encoding ? digest.toString(encoding) : digest;
}

function sha256Hex(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashRecipient(value: string) {
  return sha256Hex(value.trim().toLowerCase());
}

function selectTencentSesTemplate(kind: AuthEmailKind) {
  const specificName =
    kind === "verify"
      ? "TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID"
      : "TENCENTCLOUD_SES_RESET_TEMPLATE_ID";
  const specificValue = process.env[specificName];

  if (specificValue) {
    return {
      id: parsePositiveIntegerEnv(specificName, specificValue),
      name: specificName,
    };
  }

  const fallbackValue = process.env.TENCENTCLOUD_SES_TEMPLATE_ID;

  if (!fallbackValue) {
    return null;
  }

  return {
    id: parsePositiveIntegerEnv("TENCENTCLOUD_SES_TEMPLATE_ID", fallbackValue),
    name: "TENCENTCLOUD_SES_TEMPLATE_ID",
  };
}

function parsePositiveIntegerEnv(name: string, value: string) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid_env:${name}`);
  }

  return parsed;
}

function tencentSesTemplateLinkPath(link: string) {
  const url = new URL(link);

  if (!TENCENT_SES_TEMPLATE_ORIGINS.has(url.origin)) {
    throw new Error("invalid_tencent_ses_template_link_origin");
  }

  return `${url.pathname.slice(1)}${url.search}${url.hash}`;
}

function requiredEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`missing_env:${name}`);
  }

  return value;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(value: string) {
  return escapeHtml(value).replaceAll("`", "&#96;");
}
