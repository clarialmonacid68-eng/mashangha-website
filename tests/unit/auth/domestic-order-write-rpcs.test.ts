import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "supabase/migrations/202607100002_domestic_actor_orders.sql",
);

const actorFunctions = [
  "submit_order_delivery_as_actor",
  "accept_order_delivery_as_actor",
  "reject_order_delivery_as_actor",
  "open_order_dispute_as_actor",
  "complete_accepted_order_without_settlement_as_actor",
  "create_order_review_as_actor",
];

describe("domestic order actor RPC migration", () => {
  it("defines every transactional order command with an explicit actor", () => {
    const sql = readFileSync(migrationPath, "utf8").toLowerCase();

    for (const name of actorFunctions) {
      expect(sql).toContain(`function public.${name}`);
    }

    expect(sql.match(/target_actor_id uuid/g)?.length).toBeGreaterThanOrEqual(
      actorFunctions.length,
    );
    expect(sql.match(/security definer/g)?.length).toBeGreaterThanOrEqual(
      actorFunctions.length,
    );
    expect(sql).not.toContain("target_actor_id := auth.uid()");
  });

  it("keeps every actor command service-role only", () => {
    const sql = readFileSync(migrationPath, "utf8").toLowerCase();

    expect(sql.match(/to service_role;/g)?.length).toBeGreaterThanOrEqual(
      actorFunctions.length,
    );
    expect(
      sql.match(/from public, anon, authenticated;/g)?.length,
    ).toBeGreaterThanOrEqual(actorFunctions.length);
  });
});
