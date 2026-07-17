import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "supabase/migrations/202607100001_domestic_actor_marketplace.sql",
);

describe("domestic marketplace actor RPC migration", () => {
  it("defines all actor-aware marketplace functions", () => {
    const sql = readFileSync(migrationPath, "utf8").toLowerCase();

    for (const name of [
      "apply_for_developer_as_actor",
      "submit_developer_application_as_actor",
      "create_quote_as_actor",
      "select_quote_for_order_as_actor",
      "create_product_for_review_as_actor",
      "purchase_product_as_actor",
    ]) {
      expect(sql).toContain(`function public.${name}`);
    }

    expect(sql).toContain("target_actor_id uuid");
    expect(sql.match(/security definer/g)?.length).toBeGreaterThanOrEqual(6);
    expect(sql).not.toContain("target_actor_id := auth.uid()");
  });

  it("grants actor functions only to the service role", () => {
    const sql = readFileSync(migrationPath, "utf8").toLowerCase();

    expect(sql.match(/to service_role;/g)?.length).toBeGreaterThanOrEqual(6);
    expect(sql.match(/from public, anon, authenticated;/g)?.length).toBeGreaterThanOrEqual(
      6,
    );
  });
});
