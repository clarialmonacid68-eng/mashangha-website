-- Actor-aware order commands for the domestic msh_session transition.
-- target_actor_id is resolved from a server-side session and these functions
-- are executable only by service_role.

create or replace function public.submit_order_delivery_as_actor(
  target_actor_id uuid,
  target_order_id uuid,
  delivery_notes text,
  delivery_url text default null
)
returns public.deliveries
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
  next_version integer;
  created_delivery public.deliveries;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  if char_length(trim(delivery_notes)) < 5 then
    raise exception '交付说明至少 5 个字符';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id
  for update;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_order.developer_id <> target_actor_id then
    raise exception '只有接单开发者可以交付';
  end if;
  if target_order.status <> 'in_progress' then
    raise exception '订单当前不可交付';
  end if;

  select coalesce(max(version), 0) + 1 into next_version
  from public.deliveries
  where order_id = target_order.id;

  update public.deliveries
  set is_current = false
  where order_id = target_order.id and is_current;

  insert into public.deliveries (
    order_id, developer_id, version, notes, delivery_url, is_current
  ) values (
    target_order.id,
    target_actor_id,
    next_version,
    trim(delivery_notes),
    nullif(trim(coalesce(delivery_url, '')), ''),
    true
  ) returning * into created_delivery;

  update public.orders
  set status = 'delivered', version = version + 1
  where id = target_order.id and status = 'in_progress';

  if not found then
    raise exception '订单状态冲突';
  end if;

  insert into public.order_status_history (
    order_id, from_status, to_status, actor_id, reason
  ) values (
    target_order.id,
    'in_progress',
    'delivered',
    target_actor_id,
    'developer submitted delivery'
  );

  return created_delivery;
end;
$$;

create or replace function public.accept_order_delivery_as_actor(
  target_actor_id uuid,
  target_order_id uuid
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id
  for update;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_order.customer_id <> target_actor_id then
    raise exception '只有订单客户可以验收';
  end if;
  if target_order.status <> 'delivered' then
    raise exception '订单当前不可验收';
  end if;

  update public.orders
  set status = 'accepted', accepted_at = now(), version = version + 1
  where id = target_order.id and status = 'delivered'
  returning * into target_order;

  insert into public.order_status_history (
    order_id, from_status, to_status, actor_id, reason
  ) values (
    target_order.id,
    'delivered',
    'accepted',
    target_actor_id,
    'customer accepted delivery'
  );

  return target_order;
end;
$$;

create or replace function public.reject_order_delivery_as_actor(
  target_actor_id uuid,
  target_order_id uuid,
  rejection_reason text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
  normalized_reason text := trim(coalesce(rejection_reason, ''));
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;
  if char_length(normalized_reason) < 5 then
    raise exception '拒绝验收必须提交理由';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id
  for update;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_order.customer_id <> target_actor_id then
    raise exception '只有订单客户可以拒绝验收';
  end if;
  if target_order.status <> 'delivered' then
    raise exception '订单当前不可拒绝验收';
  end if;

  update public.orders
  set status = 'in_progress', version = version + 1
  where id = target_order.id and status = 'delivered'
  returning * into target_order;

  insert into public.order_status_history (
    order_id, from_status, to_status, actor_id, reason
  ) values (
    target_order.id,
    'delivered',
    'in_progress',
    target_actor_id,
    normalized_reason
  );

  return target_order;
end;
$$;

create or replace function public.open_order_dispute_as_actor(
  target_actor_id uuid,
  target_order_id uuid,
  dispute_reason text,
  requested_dispute_resolution text
)
returns public.disputes
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
  created_dispute public.disputes;
  normalized_reason text := trim(coalesce(dispute_reason, ''));
  normalized_resolution text := trim(coalesce(requested_dispute_resolution, ''));
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;
  if char_length(normalized_reason) < 10 then
    raise exception '仲裁原因至少 10 个字符';
  end if;
  if normalized_resolution not in ('continue', 'accept', 'refund') then
    raise exception '仲裁诉求不合法';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id
  for update;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_actor_id not in (target_order.customer_id, target_order.developer_id) then
    raise exception '无权访问该订单';
  end if;
  if target_order.status not in ('in_progress', 'delivered', 'accepted') then
    raise exception '订单当前不可发起仲裁';
  end if;

  insert into public.disputes (
    order_id, opened_by, reason, requested_resolution
  ) values (
    target_order.id,
    target_actor_id,
    normalized_reason,
    normalized_resolution
  ) returning * into created_dispute;

  update public.orders
  set status = 'disputed', version = version + 1
  where id = target_order.id;

  insert into public.order_status_history (
    order_id, from_status, to_status, actor_id, reason
  ) values (
    target_order.id,
    target_order.status,
    'disputed',
    target_actor_id,
    normalized_reason
  );

  return created_dispute;
end;
$$;

create or replace function public.complete_accepted_order_without_settlement_as_actor(
  target_actor_id uuid,
  target_order_id uuid
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id
  for update;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_order.customer_id <> target_actor_id then
    raise exception '只有订单客户可以确认完成订单';
  end if;
  if target_order.status <> 'accepted' then
    raise exception '只有已验收订单可以确认完成';
  end if;

  update public.orders
  set status = 'completed', completed_at = now(), version = version + 1
  where id = target_order.id and status = 'accepted'
  returning * into target_order;

  insert into public.order_status_history (
    order_id, from_status, to_status, actor_id, reason
  ) values (
    target_order.id,
    'accepted',
    'completed',
    target_actor_id,
    'completed without platform settlement'
  );

  return target_order;
end;
$$;

create or replace function public.create_order_review_as_actor(
  target_actor_id uuid,
  target_order_id uuid,
  rating_value integer,
  review_body text default null,
  public_review boolean default true
)
returns public.reviews
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.orders;
  subject_user_id uuid;
  created_review public.reviews;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = target_actor_id and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;
  if rating_value not between 1 and 5 then
    raise exception '评分必须在 1 到 5 之间';
  end if;

  select * into target_order
  from public.orders
  where id = target_order_id;

  if target_order.id is null then
    raise exception '订单不存在';
  end if;
  if target_order.is_frozen then
    raise exception '订单已被运营冻结，暂不能操作';
  end if;
  if target_actor_id = target_order.customer_id then
    subject_user_id := target_order.developer_id;
  elsif target_actor_id = target_order.developer_id then
    subject_user_id := target_order.customer_id;
  else
    raise exception '无权评价该订单';
  end if;
  if target_order.status <> 'completed' then
    raise exception '只有已完成订单可以评价';
  end if;
  if exists (
    select 1 from public.reviews
    where order_id = target_order.id and author_id = target_actor_id
  ) then
    raise exception '每个订单只能评价一次';
  end if;

  insert into public.reviews (
    order_id, author_id, subject_id, rating, body, is_public
  ) values (
    target_order.id,
    target_actor_id,
    subject_user_id,
    rating_value,
    nullif(trim(coalesce(review_body, '')), ''),
    public_review
  ) returning * into created_review;

  return created_review;
end;
$$;

revoke execute on function public.submit_order_delivery_as_actor(uuid, uuid, text, text)
from public, anon, authenticated;
revoke execute on function public.accept_order_delivery_as_actor(uuid, uuid)
from public, anon, authenticated;
revoke execute on function public.reject_order_delivery_as_actor(uuid, uuid, text)
from public, anon, authenticated;
revoke execute on function public.open_order_dispute_as_actor(uuid, uuid, text, text)
from public, anon, authenticated;
revoke execute on function public.complete_accepted_order_without_settlement_as_actor(uuid, uuid)
from public, anon, authenticated;
revoke execute on function public.create_order_review_as_actor(uuid, uuid, integer, text, boolean)
from public, anon, authenticated;

grant execute on function public.submit_order_delivery_as_actor(uuid, uuid, text, text)
to service_role;
grant execute on function public.accept_order_delivery_as_actor(uuid, uuid)
to service_role;
grant execute on function public.reject_order_delivery_as_actor(uuid, uuid, text)
to service_role;
grant execute on function public.open_order_dispute_as_actor(uuid, uuid, text, text)
to service_role;
grant execute on function public.complete_accepted_order_without_settlement_as_actor(uuid, uuid)
to service_role;
grant execute on function public.create_order_review_as_actor(uuid, uuid, integer, text, boolean)
to service_role;
