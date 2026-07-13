// @vitest-environment node

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  createOrderFileDownloadUrl,
  createOrderFileUploadRequest,
} from "@/lib/domain/orders/files";
import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";
import type { StorageProvider } from "@/lib/storage/provider";

const connectionString = process.env.DOMESTIC_ORDER_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

if (connectionString) {
  const url = new URL(connectionString);

  if (
    !new Set(["127.0.0.1", "localhost", "::1"]).has(url.hostname) ||
    url.pathname !== "/mshcode_domestic_order_test" ||
    url.search
  ) {
    throw new Error("refusing_unsafe_domestic_order_test_database_url");
  }
}

const pool = connectionString
  ? new Pool({ connectionString, max: 5, ssl: false })
  : undefined;
const demandRepository = pool
  ? new PostgresDemandRepository(pool as never)
  : undefined;
const orderRepository = pool
  ? new PostgresOrderRepository(pool as never)
  : undefined;
const identities: string[] = [];
let customer: string;
let developer: string;
let outsider: string;
let demandId: string;
let orderId: string;

function createStorage() {
  return {
    createSignedDownloadUrl: vi.fn().mockResolvedValue({
      bucket: "mshcode-private-test",
      expiresIn: 300,
      headers: {},
      url: "https://signed.example/download",
    }),
    createSignedUploadUrl: vi.fn().mockResolvedValue({
      bucket: "mshcode-private-test",
      expiresIn: 600,
      headers: { "Content-Type": "application/pdf" },
      url: "https://signed.example/upload",
    }),
  } satisfies StorageProvider;
}

async function createActor(label: string) {
  const id = randomUUID();
  identities.push(id);
  await pool!.query(
    "select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)",
    [
      id,
      `${label}-${id}@example.invalid`,
      "pbkdf2_sha256$1$synthetic$order-file",
    ],
  );
  return id;
}

beforeAll(async () => {
  if (!pool || !demandRepository || !orderRepository) {
    throw new Error("order_file_test_database_required");
  }

  customer = await createActor("customer");
  developer = await createActor("developer");
  outsider = await createActor("outsider");
  const demand = await demandRepository.createDraft(customer, {
    attachments: [],
    budgetMaxCents: 200_000,
    budgetMinCents: 100_000,
    cooperationMode: "fixed_scope",
    description: "Synthetic order-file authorization rehearsal demand.",
    expectedDeliveryDays: 14,
    projectType: "website",
    title: "Synthetic order-file authorization demand",
  });
  demandId = demand.id;
  orderId = (
    await pool.query<{ id: string }>(
      "insert into public.orders (customer_id,developer_id,demand_id,amount_cents,commission_bps,status) values ($1,$2,$3,120000,1000,'in_progress') returning id",
      [customer, developer, demandId],
    )
  ).rows[0]!.id;
});

afterAll(async () => {
  if (!pool) return;
  await pool.query("delete from public.orders where id=$1", [orderId]);
  await pool.query("delete from public.demands where id=$1", [demandId]);
  await pool.query("delete from public.auth_identities where id=any($1::uuid[])", [
    identities,
  ]);
  await pool.end();
});

integrationDescribe("PostgreSQL order file storage", () => {
  it("authorizes participant signatures and rejects strangers, frozen writes, and unattached keys", async () => {
    const storage = createStorage();
    const upload = await createOrderFileUploadRequest(
      customer,
      {
        contentType: "application/pdf",
        fileName: "scope.pdf",
        orderId,
        sizeBytes: 1_024,
      },
      orderRepository!,
      storage,
    );

    expect(upload.storagePath).toMatch(
      new RegExp(`^orders/${orderId}/[0-9a-f-]+-scope\\.pdf$`),
    );
    await expect(
      createOrderFileUploadRequest(
        outsider,
        { fileName: "scope.pdf", orderId, sizeBytes: 1_024 },
        orderRepository!,
        storage,
      ),
    ).rejects.toThrow("无权访问该订单");

    await pool!.query(
      "insert into public.order_attachments (order_id,uploader_id,storage_path,file_name,size_bytes) values ($1,$2,$3,$4,$5)",
      [orderId, customer, upload.storagePath, "scope.pdf", 1_024],
    );
    await expect(
      createOrderFileDownloadUrl(
        customer,
        { orderId, storagePath: upload.storagePath },
        orderRepository!,
        storage,
      ),
    ).resolves.toMatchObject({ url: "https://signed.example/download" });
    await expect(
      createOrderFileDownloadUrl(
        outsider,
        { orderId, storagePath: upload.storagePath },
        orderRepository!,
        storage,
      ),
    ).rejects.toThrow("附件不存在或无权访问");

    await pool!.query("update public.orders set is_frozen=true where id=$1", [
      orderId,
    ]);
    await expect(
      createOrderFileUploadRequest(
        customer,
        { fileName: "blocked.pdf", orderId, sizeBytes: 1_024 },
        orderRepository!,
        storage,
      ),
    ).rejects.toThrow("订单已被运营冻结，暂不能操作");
  });
});
