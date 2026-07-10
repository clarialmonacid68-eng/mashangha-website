-- Actor-aware marketplace commands for the domestic msh_session transition.
-- The application resolves target_actor_id from a server-side session. These
-- functions are executable only by service_role and never trust browser input.

create or replace function public.apply_for_developer_as_actor(
  target_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = target_actor_id
      and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  insert into public.developer_profiles (user_id, review_status)
  values (target_actor_id, 'draft')
  on conflict (user_id) do nothing;

  insert into public.user_roles (user_id, role)
  values (target_actor_id, 'developer')
  on conflict (user_id, role) do nothing;
end;
$$;

create or replace function public.submit_developer_application_as_actor(
  target_actor_id uuid,
  target_bio text,
  target_city text,
  target_contact text,
  target_display_name text,
  target_headline text,
  target_payout_subject_name text,
  target_payout_subject_type text,
  target_portfolio_description text,
  target_portfolio_image_url text,
  target_portfolio_title text,
  target_portfolio_url text,
  target_service_scopes text[],
  target_skills text[]
)
returns public.developer_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_profile public.developer_profiles;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = target_actor_id
      and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  if target_payout_subject_type not in ('individual', 'company') then
    raise exception 'Invalid payout subject type';
  end if;

  insert into public.user_roles (user_id, role)
  values (target_actor_id, 'developer')
  on conflict (user_id, role) do nothing;

  insert into public.developer_profiles (
    user_id,
    display_name,
    headline,
    city,
    bio,
    skills,
    service_scopes,
    starting_price_cents,
    hourly_rate_cents,
    portfolio_title,
    portfolio_description,
    portfolio_url,
    portfolio_image_url,
    contact,
    payout_subject_type,
    payout_subject_name,
    review_status,
    rejection_reason
  )
  values (
    target_actor_id,
    target_display_name,
    target_headline,
    target_city,
    target_bio,
    coalesce(target_skills, '{}'),
    coalesce(target_service_scopes, '{}'),
    null,
    null,
    target_portfolio_title,
    target_portfolio_description,
    target_portfolio_url,
    target_portfolio_image_url,
    target_contact,
    target_payout_subject_type,
    target_payout_subject_name,
    'pending',
    null
  )
  on conflict (user_id) do update
  set display_name = excluded.display_name,
      headline = excluded.headline,
      city = excluded.city,
      bio = excluded.bio,
      skills = excluded.skills,
      service_scopes = excluded.service_scopes,
      starting_price_cents = null,
      hourly_rate_cents = null,
      portfolio_title = excluded.portfolio_title,
      portfolio_description = excluded.portfolio_description,
      portfolio_url = excluded.portfolio_url,
      portfolio_image_url = excluded.portfolio_image_url,
      contact = excluded.contact,
      payout_subject_type = excluded.payout_subject_type,
      payout_subject_name = excluded.payout_subject_name,
      review_status = 'pending',
      rejection_reason = null
  returning * into updated_profile;

  return updated_profile;
end;
$$;

create or replace function public.create_quote_as_actor(
  target_actor_id uuid,
  target_amount_cents bigint,
  target_delivery_days integer,
  target_demand_id uuid,
  target_expires_at timestamptz,
  target_proposal text
)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_demand public.demands;
  created_quote public.quotes;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles p
    join public.developer_profiles dp on dp.user_id = p.id
    where p.id = target_actor_id
      and not p.is_suspended
      and dp.review_status = 'approved'
  ) then
    raise exception 'Approved developer required';
  end if;

  if target_amount_cents <= 0 or target_delivery_days <= 0 then
    raise exception 'Invalid quote terms';
  end if;

  if char_length(trim(target_proposal)) < 20 then
    raise exception 'Proposal is too short';
  end if;

  select *
  into target_demand
  from public.demands
  where id = target_demand_id
  for update;

  if target_demand.id is null then
    raise exception 'Demand not found';
  end if;

  if target_demand.status <> 'published' or target_demand.is_suspended then
    raise exception 'Demand is not open for quotes';
  end if;

  if target_demand.customer_id = target_actor_id then
    raise exception 'Customers cannot quote their own demand';
  end if;

  insert into public.quotes (
    demand_id,
    developer_id,
    amount_cents,
    delivery_days,
    expires_at,
    proposal,
    status
  )
  values (
    target_demand_id,
    target_actor_id,
    target_amount_cents,
    target_delivery_days,
    target_expires_at,
    trim(target_proposal),
    'active'
  )
  returning * into created_quote;

  return created_quote;
end;
$$;

create or replace function public.select_quote_for_order_as_actor(
  target_actor_id uuid,
  target_quote_id uuid
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_demand_id uuid;
  chosen_quote public.quotes;
  target_demand public.demands;
  created_order public.orders;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = target_actor_id
      and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  select demand_id
  into v_demand_id
  from public.quotes
  where id = target_quote_id;

  if v_demand_id is null then
    raise exception 'Quote not found';
  end if;

  select *
  into target_demand
  from public.demands
  where id = v_demand_id
  for update;

  select *
  into chosen_quote
  from public.quotes
  where id = target_quote_id
  for update;

  if chosen_quote.id is null then
    raise exception 'Quote not found';
  end if;

  if chosen_quote.status <> 'active' then
    raise exception 'Quote is no longer active';
  end if;

  if chosen_quote.expires_at is not null and chosen_quote.expires_at <= now() then
    raise exception 'Quote has expired';
  end if;

  if target_demand.customer_id <> target_actor_id then
    raise exception 'Only the demand owner can select a quote';
  end if;

  if target_demand.customer_id = chosen_quote.developer_id then
    raise exception 'Customers cannot select their own quote';
  end if;

  if target_demand.status <> 'published' or target_demand.is_suspended then
    raise exception 'Demand is not open for selection';
  end if;

  update public.quotes
  set status = 'selected'
  where id = chosen_quote.id;

  update public.quotes
  set status = 'rejected'
  where demand_id = chosen_quote.demand_id
    and id <> chosen_quote.id
    and status = 'active';

  insert into public.orders (
    customer_id,
    developer_id,
    demand_id,
    quote_id,
    amount_cents,
    commission_bps,
    status
  )
  values (
    target_demand.customer_id,
    chosen_quote.developer_id,
    target_demand.id,
    chosen_quote.id,
    chosen_quote.amount_cents,
    1000,
    'pending_payment'
  )
  returning * into created_order;

  update public.demands
  set status = 'matched',
      matched_at = now()
  where id = target_demand.id;

  return created_order;
end;
$$;

create or replace function public.create_product_for_review_as_actor(
  target_actor_id uuid,
  target_category text,
  target_description text,
  target_fulfillment text,
  target_price_cents bigint,
  target_summary text,
  target_title text
)
returns public.products
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_product public.products;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles p
    join public.developer_profiles dp on dp.user_id = p.id
    where p.id = target_actor_id
      and not p.is_suspended
      and dp.review_status = 'approved'
  ) then
    raise exception 'Approved developer required';
  end if;

  insert into public.products (
    category,
    description,
    price_cents,
    seller_id,
    status,
    summary,
    title
  )
  values (
    target_category,
    target_description,
    target_price_cents,
    target_actor_id,
    'draft',
    target_summary,
    target_title
  )
  returning * into created_product;

  insert into public.product_secrets (product_id, payload)
  values (created_product.id, trim(target_fulfillment));

  update public.products
  set status = 'pending_review'
  where id = created_product.id
    and seller_id = target_actor_id
  returning * into created_product;

  return created_product;
end;
$$;

create or replace function public.purchase_product_as_actor(
  target_actor_id uuid,
  target_product_id uuid
)
returns public.product_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_product public.products;
  created_purchase public.product_purchases;
begin
  if target_actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = target_actor_id
      and not is_suspended
  ) then
    raise exception 'Actor is unavailable';
  end if;

  select *
  into target_product
  from public.products
  where id = target_product_id
  for update;

  if target_product.id is null then
    raise exception 'Product not found';
  end if;

  if target_product.status <> 'published' or target_product.is_suspended then
    raise exception 'Product is not available';
  end if;

  if target_product.seller_id = target_actor_id then
    raise exception 'Sellers cannot buy their own product';
  end if;

  insert into public.product_purchases (
    product_id,
    buyer_id,
    seller_id,
    amount_cents,
    commission_bps,
    status,
    platform_purchase_no
  )
  values (
    target_product.id,
    target_actor_id,
    target_product.seller_id,
    target_product.price_cents,
    1000,
    'pending_payment',
    'intent-' || gen_random_uuid()::text
  )
  returning * into created_purchase;

  return created_purchase;
end;
$$;

revoke execute on function public.apply_for_developer_as_actor(uuid)
from public, anon, authenticated;
grant execute on function public.apply_for_developer_as_actor(uuid)
to service_role;

revoke execute on function public.submit_developer_application_as_actor(
  uuid, text, text, text, text, text, text, text, text, text, text, text,
  text[], text[]
) from public, anon, authenticated;
grant execute on function public.submit_developer_application_as_actor(
  uuid, text, text, text, text, text, text, text, text, text, text, text,
  text[], text[]
) to service_role;

revoke execute on function public.create_quote_as_actor(
  uuid, bigint, integer, uuid, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.create_quote_as_actor(
  uuid, bigint, integer, uuid, timestamptz, text
) to service_role;

revoke execute on function public.select_quote_for_order_as_actor(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.select_quote_for_order_as_actor(uuid, uuid)
to service_role;

revoke execute on function public.create_product_for_review_as_actor(
  uuid, text, text, text, bigint, text, text
) from public, anon, authenticated;
grant execute on function public.create_product_for_review_as_actor(
  uuid, text, text, text, bigint, text, text
) to service_role;

revoke execute on function public.purchase_product_as_actor(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.purchase_product_as_actor(uuid, uuid)
to service_role;
