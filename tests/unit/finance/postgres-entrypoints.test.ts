import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("PostgreSQL financial entrypoints", () => {
  it("uses backend-neutral no-settlement completion", () => {
    const path = "app/(workspace)/workspace/orders/[id]/page.tsx";
    const value = source(path);
    expect(value).toContain("@/lib/domain/orders/completion");
    expect(value).not.toContain("completeAcceptedOrderWithoutPlatformSettlementForCustomer(\n      createServiceClient()")
    expect(value).not.toContain("createServiceClient");
  });

  it("runs admin refunds without passing a database client", () => {
    const path = "app/admin/orders/page.tsx";
    const value = source(path);
    expect(value).toContain("executeOrderRefund(new MockPaymentProvider(), {");
    expect(value).not.toContain("executeOrderRefund(service");
  });

  it("keeps user-facing payment and confirmation routes closed", () => {
    const payRoute = source("app/api/orders/[id]/pay/route.ts");
    const confirmRoute = source("app/api/payments/mock/confirm/route.ts");
    const payPage = source("app/(workspace)/workspace/orders/[id]/pay/page.tsx");
    expect(payRoute).toContain("{ status: 410 }");
    expect(confirmRoute).toContain("{ status: 410 }");
    expect(payPage).toContain("redirect(`/workspace/orders/${id}`)");
    for (const value of [payRoute, confirmRoute, payPage]) {
      expect(value).not.toContain("@/lib/domain/refunds/service");
      expect(value).not.toContain("@/lib/payments/service");
      expect(value).not.toContain("getFinancialRepository");
    }
  });
});
