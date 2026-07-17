/** @type {ReadonlyArray<Readonly<{ name: string, keyColumns: ReadonlyArray<string> }>>} */
export const TRANSFER_TABLES = Object.freeze(
  [
    ["auth_identities", ["id"]],
    ["profiles", ["id"]],
    ["user_roles", ["user_id", "role"]],
    ["developer_profiles", ["user_id"]],
    ["demands", ["id"]],
    ["demand_attachments", ["id"]],
    ["quotes", ["id"]],
    ["orders", ["id"]],
    ["order_messages", ["id"]],
    ["order_attachments", ["id"]],
    ["deliveries", ["id"]],
    ["order_status_history", ["id"]],
    ["supplement_orders", ["id"]],
    ["payments", ["id"]],
    ["refunds", ["id"]],
    ["profit_shares", ["id"]],
    ["reviews", ["id"]],
    ["disputes", ["id"]],
    ["dispute_evidence", ["id"]],
    ["audit_logs", ["id"]],
    ["notifications", ["id"]],
    ["products", ["id"]],
    ["product_secrets", ["product_id"]],
    ["product_purchases", ["id"]],
  ].map(([name, keyColumns]) =>
    Object.freeze({ name, keyColumns: Object.freeze(keyColumns) }),
  ),
);

export const EXCLUDED_TABLES = Object.freeze([
  "auth_email_tokens",
  "auth_sessions",
]);
