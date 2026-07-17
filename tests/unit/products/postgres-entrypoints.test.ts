import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
const paths=["app/(marketing)/products/page.tsx","app/(marketing)/products/[id]/page.tsx","app/(workspace)/workspace/developer/products/page.tsx","app/(workspace)/workspace/purchases/page.tsx","app/admin/products/page.tsx"];
describe("PostgreSQL product entrypoints",()=>{it("uses backend-neutral services without secret or confirmation access",()=>{for(const path of paths){const source=readFileSync(join(process.cwd(),path),"utf8");expect(source,path).toContain("@/lib/domain/products/service");expect(source,path).not.toContain("createServiceClient");expect(source,path).not.toContain("product_secrets");expect(source,path).not.toContain("confirmProductPurchase");if(!path.includes("workspace/purchases"))expect(source,path).not.toContain("delivered_payload");}});});
