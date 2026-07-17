import { describe, expect, it } from "vitest";

import { dynamic as developerDetailDynamic } from "@/app/(marketing)/developers/[id]/page";
import { dynamic as developersListDynamic } from "@/app/(marketing)/developers/page";

describe("public developer pages cache policy", () => {
  it("keeps developer marketplace pages dynamic so approved profile edits are visible", () => {
    expect(developersListDynamic).toBe("force-dynamic");
    expect(developerDetailDynamic).toBe("force-dynamic");
  });
});
