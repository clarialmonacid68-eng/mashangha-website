begin;

-- Additive first stage for the Supabase-to-domestic Auth transition.
-- This migration intentionally leaves public.profiles(id) referencing
-- auth.users(id) so the currently deployed Supabase Auth application keeps
-- working until the coordinated application/FK cutover.

create extension if not exists pgcrypto;

create table if not exists public.auth_identities (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  password_reset_required boolean not null default false,
  email_verified_at timestamptz,
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'active', 'disabled')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint auth_identities_email_not_blank
    check (length(trim(email)) > 3),
  constraint auth_identities_email_lowercase
    check (email = lower(email)),
  constraint auth_identities_password_hash_format
    check (password_hash like 'pbkdf2_sha256$%')
);

alter table public.auth_identities
  add column if not exists password_reset_required boolean not null default false;

create unique index if not exists auth_identities_email_key
  on public.auth_identities (email);

create index if not exists auth_identities_status_idx
  on public.auth_identities (status, created_at desc);

create table if not exists public.auth_email_tokens (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.auth_identities(id) on delete cascade,
  purpose text not null check (purpose in ('email_verification', 'password_reset')),
  token_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists auth_email_tokens_token_hash_key
  on public.auth_email_tokens (token_hash);

create index if not exists auth_email_tokens_identity_purpose_idx
  on public.auth_email_tokens (identity_id, purpose, created_at desc);

create index if not exists auth_email_tokens_unconsumed_lookup_idx
  on public.auth_email_tokens (purpose, token_hash, expires_at)
  where consumed_at is null;

create unique index if not exists auth_email_tokens_one_active_per_identity_purpose_idx
  on public.auth_email_tokens (identity_id, purpose)
  where consumed_at is null;

create index if not exists auth_email_tokens_expiry_idx
  on public.auth_email_tokens (expires_at)
  where consumed_at is null;

create table if not exists public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.auth_identities(id) on delete cascade,
  session_hash text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists auth_sessions_session_hash_key
  on public.auth_sessions (session_hash);

create index if not exists auth_sessions_identity_active_idx
  on public.auth_sessions (identity_id, expires_at)
  where revoked_at is null;

create index if not exists auth_sessions_active_lookup_idx
  on public.auth_sessions (session_hash, expires_at)
  where revoked_at is null;

create index if not exists auth_sessions_expiry_idx
  on public.auth_sessions (expires_at)
  where revoked_at is null;

alter table public.auth_identities enable row level security;
alter table public.auth_email_tokens enable row level security;
alter table public.auth_sessions enable row level security;

create or replace function public.auth_set_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = clock_timestamp();
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger
    where tgname = 'auth_identities_set_updated_at'
      and tgrelid = 'public.auth_identities'::regclass
  ) then
    create trigger auth_identities_set_updated_at
    before update on public.auth_identities
    for each row execute function public.auth_set_updated_at();
  end if;
end;
$$;

create or replace function public.replace_auth_email_token(
  target_identity_id uuid,
  target_purpose text,
  target_token_hash text,
  target_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if target_purpose not in ('email_verification', 'password_reset') then
    raise exception 'invalid_auth_token_purpose:%', target_purpose;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':' || target_purpose, 0)
  );

  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where identity_id = target_identity_id
    and purpose = target_purpose
    and consumed_at is null;

  insert into public.auth_email_tokens (
    identity_id,
    purpose,
    token_hash,
    expires_at
  )
  values (
    target_identity_id,
    target_purpose,
    target_token_hash,
    target_expires_at
  );
exception
  when unique_violation then
    raise exception 'auth_email_token_conflict:%', sqlerrm;
end;
$$;

create or replace function public.verify_domestic_email_token(
  target_token_hash text
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  verified_identity_id uuid;
begin
  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where purpose = 'email_verification'
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > clock_timestamp()
  returning auth_email_tokens.identity_id into verified_identity_id;

  if verified_identity_id is null then
    return;
  end if;

  update public.auth_identities
  set email_verified_at = coalesce(email_verified_at, clock_timestamp()),
      status = 'active'
  where id = verified_identity_id;

  return query select verified_identity_id;
end;
$$;

create or replace function public.create_domestic_session(
  target_identity_id uuid,
  target_session_hash text,
  target_expires_at timestamptz,
  target_expected_password_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  insert into public.auth_sessions (
    identity_id,
    session_hash,
    expires_at
  )
  select
    ai.id,
    target_session_hash,
    target_expires_at
  from public.auth_identities ai
  where ai.id = target_identity_id
    and ai.status = 'active'
    and ai.email_verified_at is not null
    and not ai.password_reset_required
    and ai.password_hash = target_expected_password_hash;

  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;

create or replace function public.reset_domestic_password(
  target_token_hash text,
  target_password_hash text
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  reset_identity_id uuid;
begin
  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where purpose = 'password_reset'
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > clock_timestamp()
  returning auth_email_tokens.identity_id into reset_identity_id;

  if reset_identity_id is null then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(reset_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash,
      password_reset_required = false
  where id = reset_identity_id;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where auth_sessions.identity_id = reset_identity_id
    and revoked_at is null;

  return query select reset_identity_id;
end;
$$;

create or replace function public.create_domestic_identity_with_customer_role(
  target_identity_id uuid,
  target_email text,
  target_password_hash text,
  target_status text default 'pending_verification',
  target_verification_token_hash text default null,
  target_token_expires_at timestamptz default null
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(target_email));
  display_name text := pg_catalog.split_part(
    pg_catalog.lower(pg_catalog.btrim(target_email)),
    '@',
    1
  );
begin
  if normalized_email = ''
     or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'email_required';
  end if;

  if target_status not in ('pending_verification', 'active', 'disabled') then
    raise exception 'invalid_identity_status:%', target_status;
  end if;

  if target_verification_token_hash is null and target_token_expires_at is not null then
    raise exception 'verification_token_hash_required';
  end if;

  if target_verification_token_hash is not null and target_token_expires_at is null then
    raise exception 'verification_token_expires_at_required';
  end if;

  insert into public.auth_identities (
    id,
    email,
    password_hash,
    status
  )
  values (
    target_identity_id,
    normalized_email,
    target_password_hash,
    target_status
  );

  insert into public.profiles (
    id,
    display_name,
    phone
  )
  values (
    target_identity_id,
    nullif(display_name, ''),
    null
  );

  insert into public.user_roles (
    user_id,
    role
  )
  values (
    target_identity_id,
    'customer'
  );

  if target_verification_token_hash is not null then
    perform public.replace_auth_email_token(
      target_identity_id,
      'email_verification',
      target_verification_token_hash,
      target_token_expires_at
    );
  end if;

  return query select target_identity_id;
exception
  when unique_violation then
    raise exception 'email_already_registered:%', sqlerrm;
end;
$$;

create or replace function public.revoke_auth_session(target_session_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where session_hash = target_session_hash
    and revoked_at is null;
$$;

-- Preserve every existing UUID. Password hashes are deliberately not copied
-- from Supabase Auth; migrated users must use the verified email reset flow.
do $$
declare
  profiles_without_email integer;
begin
  select count(*)
  into profiles_without_email
  from public.profiles p
  join auth.users au on au.id = p.id
  where au.email is null
     or pg_catalog.btrim(au.email) = '';

  if profiles_without_email <> 0 then
    raise exception 'profiles_without_email:%', profiles_without_email;
  end if;
end;
$$;

insert into public.auth_identities as existing_identity (
  id,
  email,
  password_hash,
  password_reset_required,
  email_verified_at,
  status,
  created_at
)
select
  au.id,
  lower(trim(au.email)),
  'pbkdf2_sha256$1$supabase_migrated$reset_required',
  true,
  au.email_confirmed_at,
  case
    when au.email_confirmed_at is null then 'pending_verification'
    else 'active'
  end,
  coalesce(au.created_at, clock_timestamp())
from auth.users au
join public.profiles p on p.id = au.id
where au.email is not null
on conflict (id) do update
set email = excluded.email,
    email_verified_at = coalesce(
      existing_identity.email_verified_at,
      excluded.email_verified_at
    ),
    password_reset_required = case
      when existing_identity.password_hash = 'pbkdf2_sha256$1$supabase_migrated$reset_required'
        then true
      else existing_identity.password_reset_required
    end
where existing_identity.email is distinct from excluded.email
   or (
     existing_identity.email_verified_at is null
     and excluded.email_verified_at is not null
   )
   or (
     existing_identity.password_hash = 'pbkdf2_sha256$1$supabase_migrated$reset_required'
     and not existing_identity.password_reset_required
   );

do $$
declare
  missing_identity_count integer;
begin
  select count(*)
  into missing_identity_count
  from public.profiles p
  left join public.auth_identities ai on ai.id = p.id
  where ai.id is null;

  if missing_identity_count <> 0 then
    raise exception 'profiles_without_auth_identities:%', missing_identity_count;
  end if;
end;
$$;

revoke all on table public.auth_identities from public, anon, authenticated;
revoke all on table public.auth_email_tokens from public, anon, authenticated;
revoke all on table public.auth_sessions from public, anon, authenticated;

grant select, insert, update, delete on table public.auth_identities to service_role;
grant select, insert, update, delete on table public.auth_email_tokens to service_role;
grant select, insert, update, delete on table public.auth_sessions to service_role;

revoke execute on function public.auth_set_updated_at()
from public, anon, authenticated;
revoke execute on function public.create_domestic_identity_with_customer_role(uuid, text, text, text, text, timestamp with time zone)
from public, anon, authenticated;
revoke execute on function public.create_domestic_session(uuid, text, timestamp with time zone, text)
from public, anon, authenticated;
revoke execute on function public.replace_auth_email_token(uuid, text, text, timestamp with time zone)
from public, anon, authenticated;
revoke execute on function public.reset_domestic_password(text, text)
from public, anon, authenticated;
revoke execute on function public.revoke_auth_session(text)
from public, anon, authenticated;
revoke execute on function public.verify_domestic_email_token(text)
from public, anon, authenticated;

grant execute on function public.create_domestic_identity_with_customer_role(uuid, text, text, text, text, timestamp with time zone)
to service_role;
grant execute on function public.create_domestic_session(uuid, text, timestamp with time zone, text)
to service_role;
grant execute on function public.replace_auth_email_token(uuid, text, text, timestamp with time zone)
to service_role;
grant execute on function public.reset_domestic_password(text, text)
to service_role;
grant execute on function public.revoke_auth_session(text)
to service_role;
grant execute on function public.verify_domestic_email_token(text)
to service_role;

comment on table public.auth_identities is
  'Domestic email/password identities. Existing Supabase users retain their UUID and require email password reset.';

comment on table public.auth_email_tokens is
  'One-time email verification and password reset token hashes. Raw tokens are never stored.';

comment on table public.auth_sessions is
  'Hashed msh_session tokens. Raw session cookies are never stored.';

commit;
