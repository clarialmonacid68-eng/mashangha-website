-- Domestic Auth minimal schema draft
-- Date: 2026-07-08
--
-- Purpose:
--   Minimal self-hosted email/password authentication tables for the domestic
--   PostgreSQL migration. This file is intentionally additive only. It does
--   not contain destructive DROP/ALTER statements against existing business
--   tables.
--
-- Notes:
--   1. Use auth_identities.id as the canonical user UUID.
--   2. During migration from Supabase Auth, insert auth_identities.id with the
--      same UUID as the existing profiles.id / auth.users.id value.
--   3. Password hashes are managed by lib/auth/domestic.ts. Supabase Auth
--      password hashes are not portable; existing users should be moved by a
--      verified password reset / invite flow.
--   4. This file creates the new domestic auth tables only. The profiles
--      foreign-key cutover is intentionally left as a reviewed migration step
--      because the current Supabase schema references auth.users(id).

create extension if not exists pgcrypto;

create table if not exists public.auth_identities (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  email_verified_at timestamptz,
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint auth_identities_email_not_blank
    check (length(trim(email)) > 3),
  constraint auth_identities_email_lowercase
    check (email = lower(email)),
  constraint auth_identities_password_hash_format
    check (password_hash like 'pbkdf2_sha256$%')
);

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
  created_at timestamptz not null default now()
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
  created_at timestamptz not null default now()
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

create or replace function public.auth_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'auth_identities_set_updated_at'
      and tgrelid = 'public.auth_identities'::regclass
  ) then
    create trigger auth_identities_set_updated_at
    before update on public.auth_identities
    for each row execute function public.auth_set_updated_at();
  end if;
end;
$$;

create or replace function public.consume_auth_email_token(
  target_purpose text,
  target_token_hash text
)
returns table(identity_id uuid)
language plpgsql
as $$
begin
  return query
  update public.auth_email_tokens
  set consumed_at = now()
  where purpose = target_purpose
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > now()
  returning auth_email_tokens.identity_id;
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
as $$
begin
  if target_purpose not in ('email_verification', 'password_reset') then
    raise exception 'invalid_auth_token_purpose:%', target_purpose;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(target_identity_id::text || ':' || target_purpose, 0)
  );

  update public.auth_email_tokens
  set consumed_at = now()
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
  set email_verified_at = coalesce(email_verified_at, now()),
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
as $$
declare
  inserted_count integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended(target_identity_id::text || ':auth_session', 0)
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

  perform pg_advisory_xact_lock(
    hashtextextended(reset_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash
  where id = reset_identity_id;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, now())
  where auth_sessions.identity_id = reset_identity_id
    and revoked_at is null;

  return query select reset_identity_id;
end;
$$;

create or replace function public.change_domestic_password(
  target_identity_id uuid,
  target_expected_password_hash text,
  target_password_hash text
)
returns boolean
language plpgsql
as $$
declare
  changed_identity_id uuid;
begin
  perform pg_advisory_xact_lock(
    hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash
  where id = target_identity_id
    and status = 'active'
    and password_hash = target_expected_password_hash
  returning id into changed_identity_id;

  if changed_identity_id is null then
    return false;
  end if;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where identity_id = changed_identity_id
    and revoked_at is null;

  return true;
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
as $$
declare
  normalized_email text := lower(trim(target_email));
  display_name text := split_part(lower(trim(target_email)), '@', 1);
begin
  if normalized_email = '' or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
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
as $$
  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, now())
  where session_hash = target_session_hash
    and revoked_at is null;
$$;

create or replace function public.revoke_identity_sessions(target_identity_id uuid)
returns void
language sql
as $$
  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, now())
  where identity_id = target_identity_id
    and revoked_at is null;
$$;

create or replace function public.purge_expired_auth_records()
returns table(deleted_email_tokens integer, deleted_sessions integer)
language plpgsql
as $$
declare
  token_count integer;
  session_count integer;
begin
  delete from public.auth_email_tokens
  where expires_at < now() - interval '7 days'
     or consumed_at < now() - interval '7 days';
  get diagnostics token_count = row_count;

  delete from public.auth_sessions
  where expires_at < now() - interval '30 days'
     or revoked_at < now() - interval '30 days';
  get diagnostics session_count = row_count;

  return query select token_count, session_count;
end;
$$;

comment on table public.auth_identities is
  'Domestic email/password identities. id should match profiles.id during Supabase Auth migration.';

comment on table public.auth_email_tokens is
  'One-time email verification and password reset token hashes. Raw tokens are only sent by email.';

comment on table public.auth_sessions is
  'Hashed msh_session tokens. Raw session cookies are never stored.';

-- Reviewed cutover step, not executed by this additive draft:
--
-- alter table public.profiles
--   drop constraint if exists profiles_id_fkey;
--
-- alter table public.profiles
--   add constraint profiles_id_fkey
--   foreign key (id) references public.auth_identities(id)
--   on delete cascade;
