// @vitest-environment node

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import type { DeveloperApplication } from "@/lib/domain/developers/schema";

const connectionString = process.env.DOMESTIC_DEVELOPER_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

function assertSafeTarget(value: string | undefined) {
  if (!value) return;
  const target = new URL(value);
  if (
    !new Set(["postgres:", "postgresql:"]).has(target.protocol) ||
    !new Set(["127.0.0.1", "::1", "localhost"]).has(target.hostname) ||
    target.search !== "" ||
    target.pathname !== "/mshcode_domestic_developer_test"
  ) {
    throw new Error("refusing_unsafe_domestic_developer_test_database_url");
  }
}

assertSafeTarget(connectionString);

const pool = connectionString
  ? new Pool({ connectionString, max: 3, ssl: false })
  : undefined;
const repository = pool
  ? new PostgresDeveloperRepository(pool as never)
  : undefined;
const createdIdentityIds: string[] = [];

const application: DeveloperApplication = {
  bio: "Synthetic developer biography used for local PostgreSQL verification.",
  city: "Shanghai",
  contact: "synthetic-contact",
  displayName: "Synthetic Developer",
  headline: "Production application delivery engineer",
  payoutSubjectName: "Synthetic Studio",
  payoutSubjectType: "individual",
  portfolio: {
    description: "A deterministic portfolio entry for repository verification.",
    imageUrl: "https://example.invalid/portfolio.png",
    title: "Synthetic portfolio",
    url: "https://example.invalid/portfolio",
  },
  serviceScopes: ["website", "automation"],
  skills: ["TypeScript", "PostgreSQL"],
};

async function createActor(label: string) {
  const id = randomUUID();
  createdIdentityIds.push(id);
  await pool!.query(
    "select identity_id from public.create_domestic_identity_with_customer_role($1, $2, $3, 'active', null, null)",
    [
      id,
      `${label}-${id}@example.invalid`,
      "pbkdf2_sha256$1$synthetic$developer",
    ],
  );
  return id;
}

beforeAll(() => {
  if (!pool || !repository) throw new Error("developer_test_database_required");
});

afterAll(async () => {
  if (pool) {
    await pool.query(
      "delete from public.auth_identities where id = any($1::uuid[])",
      [createdIdentityIds],
    );
    await pool.end();
  }
});

integrationDescribe("PostgreSQL developer repository", () => {
  it("applies idempotently and submits pending private profile data", async () => {
    const actorId = await createActor("applicant");

    await repository!.applyForRole(actorId);
    await repository!.applyForRole(actorId);
    const roleCount = await pool!.query<{ count: string }>(
      "select count(*)::text as count from public.user_roles where user_id = $1 and role = 'developer'",
      [actorId],
    );
    expect(roleCount.rows[0]?.count).toBe("1");

    await repository!.submitApplication(actorId, application);
    await pool!.query(
      `update public.developer_profiles
       set review_status = 'rejected', rejection_reason = 'synthetic rejection',
           starting_price_cents = 50000, hourly_rate_cents = 10000
       where user_id = $1`,
      [actorId],
    );
    const resubmitted = await repository!.submitApplication(actorId, {
      ...application,
      displayName: "Resubmitted Synthetic Developer",
    });
    const own = await repository!.getOwnProfile(actorId);

    expect(resubmitted).toMatchObject({
      rejection_reason: null,
      review_status: "pending",
      starting_price_cents: null,
      hourly_rate_cents: null,
    });
    expect(own).toMatchObject({
      contact: application.contact,
      display_name: "Resubmitted Synthetic Developer",
      rejection_reason: null,
      review_status: "pending",
    });
    await expect(repository!.getPublicDetail(actorId)).resolves.toBeNull();
  });

  it("returns only approved public fields and hides non-approved profiles", async () => {
    const approvedId = await createActor("approved");
    const rejectedId = await createActor("rejected");
    await repository!.submitApplication(approvedId, application);
    await repository!.submitApplication(rejectedId, application);
    await pool!.query(
      "update public.developer_profiles set review_status = 'approved', reviewed_at = now() where user_id = $1",
      [approvedId],
    );
    await pool!.query(
      "update public.developer_profiles set review_status = 'rejected', rejection_reason = 'synthetic' where user_id = $1",
      [rejectedId],
    );

    const publicList = await repository!.listPublic();
    const detail = await repository!.getPublicDetail(approvedId);

    expect(publicList.some(({ user_id }) => user_id === approvedId)).toBe(true);
    expect(publicList.some(({ user_id }) => user_id === rejectedId)).toBe(false);
    expect(detail).not.toBeNull();
    expect(Object.keys(detail!).sort()).toEqual([
      "bio",
      "city",
      "display_name",
      "headline",
      "hourly_rate_cents",
      "portfolio_description",
      "portfolio_image_url",
      "portfolio_title",
      "portfolio_url",
      "service_scopes",
      "skills",
    ]);
    expect(detail).not.toHaveProperty("contact");
    expect(detail).not.toHaveProperty("payout_subject_name");
    await expect(repository!.getPublicDetail(rejectedId)).resolves.toBeNull();
  });

  it("rejects suspended actors without adding developer state", async () => {
    const actorId = await createActor("suspended");
    await pool!.query(
      "update public.profiles set is_suspended = true where id = $1",
      [actorId],
    );

    await expect(repository!.applyForRole(actorId)).rejects.toThrow(
      "developer_actor_unavailable",
    );
    await expect(
      repository!.submitApplication(actorId, application),
    ).rejects.toThrow("developer_actor_unavailable");
    const state = await pool!.query<{ count: string }>(
      "select count(*)::text as count from public.developer_profiles where user_id = $1",
      [actorId],
    );
    expect(state.rows[0]?.count).toBe("0");
  });
});
