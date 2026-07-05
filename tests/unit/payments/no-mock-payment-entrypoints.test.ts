import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("mock payment entry points", () => {
  it("keeps the order list from linking customers into the disabled pay page", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/orders/page.tsx"),
      "utf8",
    );

    expect(source).not.toContain("/pay");
    expect(source).not.toContain("去付款");
  });

  it("keeps product purchases from exposing manual mock payment confirmation", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/purchases/page.tsx"),
      "utf8",
    );

    expect(source).not.toContain("confirmProductPurchase");
    expect(source).not.toContain("confirmPurchase");
    expect(source).not.toContain("确认模拟付款");
    expect(source).not.toContain("paid=1");
  });
});
