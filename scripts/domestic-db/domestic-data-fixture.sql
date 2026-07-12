begin;

insert into public.auth_identities (
  id, email, password_hash, password_reset_required, email_verified_at,
  status, created_at, updated_at
) values
  ('10000000-0000-4000-8000-000000000001', 'customer@example.invalid', 'pbkdf2_sha256$1$synthetic$customer', false, '2026-01-01 00:00:00+00', 'active', '2026-01-01 00:00:00+00', '2026-01-01 00:00:00+00'),
  ('10000000-0000-4000-8000-000000000002', 'developer@example.invalid', 'pbkdf2_sha256$1$synthetic$developer', true, '2026-01-01 00:00:00+00', 'active', '2026-01-01 00:00:00+00', '2026-01-01 00:00:00+00');

insert into public.profiles (
  id, display_name, avatar_path, phone, is_suspended, created_at, updated_at
) values
  ('10000000-0000-4000-8000-000000000001', 'Synthetic Customer', null, null, false, '2026-01-01 00:00:00+00', '2026-01-01 00:00:00+00'),
  ('10000000-0000-4000-8000-000000000002', 'Synthetic Developer', 'synthetic/avatar.png', '00000000000', false, '2026-01-01 00:00:00+00', '2026-01-01 00:00:00+00');

insert into public.user_roles (user_id, role, created_at) values
  ('10000000-0000-4000-8000-000000000001', 'customer', '2026-01-01 00:00:00+00'),
  ('10000000-0000-4000-8000-000000000002', 'developer', '2026-01-01 00:00:00+00');

insert into public.developer_profiles (
  user_id, headline, bio, skills, hourly_rate_cents, review_status, reviewed_at,
  created_at, updated_at, display_name, city, service_scopes,
  starting_price_cents, portfolio_title, portfolio_description, portfolio_url,
  portfolio_image_url, contact, payout_subject_type, payout_subject_name,
  rejection_reason
) values (
  '10000000-0000-4000-8000-000000000002', 'Synthetic engineer',
  'Synthetic profile used only for domestic migration rehearsal.',
  array['TypeScript', 'PostgreSQL'], 18000, 'approved', '2026-01-02 00:00:00+00',
  '2026-01-01 00:00:00+00', '2026-01-02 00:00:00+00', 'Synthetic Developer',
  'Shanghai', array['website', 'automation'], 500000, 'Synthetic portfolio',
  'A deterministic portfolio entry for local migration verification.',
  'https://example.invalid/portfolio', 'synthetic/portfolio.png',
  'synthetic-contact', 'individual', 'Synthetic Developer', null
);

insert into public.demands (
  id, customer_id, title, description, budget_min_cents, budget_max_cents,
  expected_delivery_date, status, published_at, created_at, updated_at,
  project_type, expected_delivery_days, cooperation_mode, review_notes,
  matched_at, closed_at, is_suspended
) values (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'Synthetic migration project',
  'A sufficiently detailed synthetic demand for local migration rehearsal.',
  1000000, 2000000, '2026-02-01', 'matched', '2026-01-03 00:00:00+00',
  '2026-01-03 00:00:00+00', '2026-01-04 00:00:00+00', 'website', 20,
  'fixed_scope', 'Synthetic review approved', '2026-01-04 00:00:00+00', null, false
);

insert into public.demand_attachments (
  id, demand_id, owner_id, storage_path, file_name, content_type, size_bytes, created_at
) values (
  '21000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'synthetic/demand/spec.txt',
  'spec.txt', 'text/plain', 123, '2026-01-03 01:00:00+00'
);

insert into public.quotes (
  id, demand_id, developer_id, amount_cents, delivery_days, proposal, status,
  created_at, updated_at, expires_at
) values (
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 1500000, 15,
  'A deterministic synthetic proposal for the migration rehearsal.', 'selected',
  '2026-01-04 00:00:00+00', '2026-01-04 01:00:00+00', '2026-01-10 00:00:00+00'
);

insert into public.orders (
  id, customer_id, developer_id, demand_id, quote_id, amount_cents,
  commission_bps, status, version, paid_at, accepted_at, completed_at,
  created_at, updated_at, is_frozen
) values (
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001', 1500000, 1000, 'completed', 7,
  '2026-01-05 00:00:00+00', '2026-01-20 00:00:00+00', '2026-01-21 00:00:00+00',
  '2026-01-04 02:00:00+00', '2026-01-21 00:00:00+00', false
);

insert into public.order_messages (
  id, order_id, sender_id, body, created_at, updated_at
) values (
  '41000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'Synthetic collaboration message.',
  '2026-01-06 00:00:00+00', '2026-01-06 00:00:00+00'
);

insert into public.order_attachments (
  id, order_id, message_id, uploader_id, storage_path, file_name, content_type,
  size_bytes, created_at
) values (
  '42000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '41000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'synthetic/order/note.txt',
  'note.txt', 'text/plain', 42, '2026-01-06 00:01:00+00'
);

insert into public.deliveries (
  id, order_id, developer_id, version, notes, delivery_url, is_current,
  created_at, updated_at
) values (
  '43000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 1,
  'Synthetic delivery notes.', 'https://example.invalid/delivery', true,
  '2026-01-19 00:00:00+00', '2026-01-19 00:00:00+00'
);

insert into public.order_status_history (
  id, order_id, from_status, to_status, actor_id, reason, created_at
) overriding system value values (
  9007199254740993, '40000000-0000-4000-8000-000000000001',
  'delivered', 'accepted', '10000000-0000-4000-8000-000000000001',
  'Synthetic acceptance', '2026-01-20 00:00:00+00'
);

insert into public.payments (
  id, order_id, provider, platform_payment_no, provider_transaction_id,
  amount_cents, status, raw_status, created_at, updated_at, idempotency_key,
  paid_at, closed_at
) values (
  '50000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001', 'mock', 'SYNTHETIC-PAY-1',
  'SYNTHETIC-TXN-1', 1500000, 'succeeded', '{"synthetic":true}'::jsonb,
  '2026-01-05 00:00:00+00', '2026-01-05 00:01:00+00', 'synthetic-payment-1',
  '2026-01-05 00:01:00+00', null
);

insert into public.refunds (
  id, order_id, payment_id, platform_refund_no, provider_refund_id,
  amount_cents, reason, status, created_at, updated_at
) values (
  '51000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001', 'SYNTHETIC-REFUND-1',
  'SYNTHETIC-PROVIDER-REFUND-1', 10000, 'Synthetic partial refund', 'succeeded',
  '2026-01-22 00:00:00+00', '2026-01-22 01:00:00+00'
);

insert into public.profit_shares (
  id, order_id, payment_id, platform_share_no, developer_amount_cents,
  commission_amount_cents, status, created_at, updated_at
) values (
  '52000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001', 'SYNTHETIC-SHARE-1',
  1350000, 150000, 'succeeded', '2026-01-21 01:00:00+00', '2026-01-21 02:00:00+00'
);

insert into public.reviews (
  id, order_id, author_id, subject_id, rating, body, is_public, created_at, updated_at
) values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 5,
  'Synthetic review.', true, '2026-01-21 03:00:00+00', '2026-01-21 03:00:00+00'
);

insert into public.disputes (
  id, order_id, opened_by, reason, requested_resolution, status,
  resolution_notes, resolved_by, resolved_at, created_at, updated_at
) values (
  '61000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'Synthetic historical dispute',
  'Continue the synthetic order', 'resolved_continue', 'Resolved in rehearsal',
  '10000000-0000-4000-8000-000000000002', '2026-01-18 00:00:00+00',
  '2026-01-17 00:00:00+00', '2026-01-18 00:00:00+00'
);

insert into public.dispute_evidence (
  id, dispute_id, submitted_by, storage_path, description, created_at
) values (
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'synthetic/dispute/evidence.txt',
  'Synthetic evidence metadata only.', '2026-01-17 01:00:00+00'
);

insert into public.audit_logs (
  id, actor_id, action, entity_type, entity_id, metadata, created_at
) overriding system value values (
  9007199254740995, '10000000-0000-4000-8000-000000000001', 'created',
  'order', '40000000-0000-4000-8000-000000000001',
  '{"source":"synthetic-rehearsal"}'::jsonb, '2026-01-04 02:00:00+00'
);

insert into public.notifications (
  id, recipient_id, actor_id, event_key, event_type, title, body, metadata,
  read_at, created_at
) values (
  '70000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000001', 'synthetic-order-created',
  'order_created', 'Synthetic order', 'Synthetic notification body.',
  '{"orderId":"40000000-0000-4000-8000-000000000001"}'::jsonb,
  '2026-01-05 00:00:00+00', '2026-01-04 02:01:00+00'
);

insert into public.products (
  id, seller_id, title, summary, description, category, price_cents,
  delivery_type, status, review_notes, is_suspended, published_at,
  created_at, updated_at
) values (
  '80000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 'Synthetic product',
  'Synthetic product summary',
  'A deterministic synthetic product used for migration rehearsal.',
  'automation', 9900, 'license_or_link', 'published', null, false,
  '2026-01-10 00:00:00+00', '2026-01-09 00:00:00+00', '2026-01-10 00:00:00+00'
);

insert into public.product_secrets (product_id, payload, updated_at) values (
  '80000000-0000-4000-8000-000000000001',
  'synthetic-delivery-payload', '2026-01-10 00:00:00+00'
);

insert into public.product_purchases (
  id, product_id, buyer_id, seller_id, amount_cents, commission_bps, status,
  delivered_payload, platform_purchase_no, created_at, paid_at
) values (
  '81000000-0000-4000-8000-000000000001',
  '80000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 9900, 1000, 'paid',
  'synthetic-delivery-payload', 'SYNTHETIC-PURCHASE-1',
  '2026-01-11 00:00:00+00', '2026-01-11 00:01:00+00'
);

commit;
