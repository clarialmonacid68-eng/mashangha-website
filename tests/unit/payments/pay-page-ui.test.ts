import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("disabled order payment UI", () => {
  it("does not expose mock payment creation or confirmation actions", () => {
    const source = readFileSync(
      join(
        process.cwd(),
        "app/(workspace)/workspace/orders/[id]/pay/page.tsx",
      ),
      "utf8",
    );

    expect(source).toContain("redirect(`/workspace/orders/${id}`)");
    expect(source).not.toContain("async function confirmPayment");
    expect(source).not.toContain("async function createPayment");
    expect(source).not.toContain("确认模拟支付");
    expect(source).not.toContain("创建模拟支付单");
    expect(source).not.toContain("providerPaymentId");
  });
});
