-- Domestic Auth cutover dry-run draft
-- Date: 2026-07-08
--
-- Purpose:
--   Run on a cloned/test PostgreSQL database to verify the staged domestic Auth
--   cutover before any production migration. This script intentionally ends
--   with ROLLBACK so it does not persist changes.
--
-- Safety:
--   Do not run this as a first attempt on production.
--   Do not paste database URLs, passwords, tokens, or email auth codes here.
--   This script does not migrate real payment, refund, or settlement behavior.

begin;

create extension if not exists pgcrypto;

do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles is required for domestic Auth cutover dry-run';
  end if;

  if to_regclass('public.user_roles') is null then
    raise exception 'public.user_roles is required for domestic Auth cutover dry-run';
  end if;
end;
$$;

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

do $$
begin
  if to_regclass('auth.users') is not null then
    insert into public.auth_identities (
      id,
      email,
      password_hash,
      email_verified_at,
      status,
      created_at
    )
    select
      au.id,
      lower(au.email),
      'pbkdf2_sha256$1$supabase_migrated$reset_required',
      au.email_confirmed_at,
      case
        when au.email_confirmed_at is null then 'pending_verification'
        else 'active'
      end,
      au.created_at
    from auth.users au
    join public.profiles p on p.id = au.id
    where au.email is not null
    on conflict (id) do update
    set email = excluded.email,
        email_verified_at = coalesce(public.auth_identities.email_verified_at, excluded.email_verified_at),
        updated_at = now();
  else
    raise notice 'auth.users not found; existing profiles must already have matching auth_identities rows';
  end if;
end;
$$;

do $$
declare
  missing_identity_count integer;
  duplicate_email_count integer;
begin
  select count(*)
  into missing_identity_count
  from public.profiles p
  left join public.auth_identities ai on ai.id = p.id
  where ai.id is null;

  if missing_identity_count <> 0 then
    raise exception 'profiles_without_auth_identities:%', missing_identity_count;
  end if;

  select count(*)
  into duplicate_email_count
  from (
    select email
    from public.auth_identities
    group by email
    having count(*) > 1
  ) duplicate_emails;

  if duplicate_email_count <> 0 then
    raise exception 'duplicate_auth_identity_emails:%', duplicate_email_count;
  end if;
end;
$$;

alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references public.auth_identities(id)
  on delete cascade;

do $$
declare
  fk_target text;
  profile_count_before integer;
  profile_count_after integer;
  test_identity_id uuid := gen_random_uuid();
  consumed_count integer;
  active_session_count integer;
  revoked_session_count integer;
  session_count_before_replay integer;
  revoked_session_count_before_replay integer;
  session_created boolean;
begin
  select confrelid::regclass::text
  into fk_target
  from pg_constraint
  where conrelid = 'public.profiles'::regclass
    and conname = 'profiles_id_fkey';

  if fk_target <> 'auth_identities' and fk_target <> 'public.auth_identities' then
    raise exception 'profiles_id_fkey_target_unexpected:%', fk_target;
  end if;

  select count(*) into profile_count_before from public.profiles;

  perform public.create_domestic_identity_with_customer_role(
    test_identity_id,
    'cutover-dry-run@example.invalid',
    'pbkdf2_sha256$1$dry_run$reset_required',
    'pending_verification',
    encode(digest('cutover-dry-run-token-1', 'sha256'), 'hex'),
    now() + interval '24 hours'
  );

  perform public.replace_auth_email_token(
    test_identity_id,
    'email_verification',
    encode(digest('cutover-dry-run-token-expired', 'sha256'), 'hex'),
    clock_timestamp() - interval '1 second'
  );

  select count(*)
  into consumed_count
  from public.verify_domestic_email_token(
    encode(digest('cutover-dry-run-token-expired', 'sha256'), 'hex')
  );

  if consumed_count <> 0 then
    raise exception 'verify_domestic_email_token_accepted_expired_token';
  end if;

  select count(*)
  into consumed_count
  from public.auth_identities
  where id = test_identity_id
    and email_verified_at is null
    and status = 'pending_verification';

  if consumed_count <> 1 then
    raise exception 'expired_verification_token_changed_identity';
  end if;

  perform public.replace_auth_email_token(
    test_identity_id,
    'email_verification',
    encode(digest('cutover-dry-run-token-2', 'sha256'), 'hex'),
    clock_timestamp() + interval '24 hours'
  );

  select count(*)
  into consumed_count
  from public.auth_email_tokens
  where identity_id = test_identity_id
    and purpose = 'email_verification'
    and consumed_at is null;

  if consumed_count <> 1 then
    raise exception 'active_email_verification_token_count_unexpected:%', consumed_count;
  end if;

  select count(*)
  into consumed_count
  from public.verify_domestic_email_token(
    encode(digest('cutover-dry-run-token-2', 'sha256'), 'hex')
  );

  if consumed_count <> 1 then
    raise exception 'verify_domestic_email_token_first_call_failed';
  end if;

  select count(*)
  into consumed_count
  from public.verify_domestic_email_token(
    encode(digest('cutover-dry-run-token-2', 'sha256'), 'hex')
  );

  if consumed_count <> 0 then
    raise exception 'verify_domestic_email_token_second_call_should_return_zero';
  end if;

  select count(*)
  into consumed_count
  from public.auth_identities
  where id = test_identity_id
    and email_verified_at is not null
    and status = 'active';

  if consumed_count <> 1 then
    raise exception 'verify_domestic_email_token_did_not_activate_identity';
  end if;

  select public.create_domestic_session(
    test_identity_id,
    encode(digest('cutover-dry-run-session-single', 'sha256'), 'hex'),
    clock_timestamp() + interval '30 days',
    'pbkdf2_sha256$1$dry_run$reset_required'
  )
  into session_created;

  if not session_created then
    raise exception 'create_domestic_session_rejected_current_password_hash';
  end if;

  perform public.revoke_auth_session(
    encode(digest('cutover-dry-run-session-single', 'sha256'), 'hex')
  );

  select count(*)
  into revoked_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and session_hash = encode(digest('cutover-dry-run-session-single', 'sha256'), 'hex')
    and revoked_at is not null;

  if revoked_session_count <> 1 then
    raise exception 'revoke_auth_session_did_not_revoke_single_session';
  end if;

  insert into public.auth_sessions (
    identity_id,
    session_hash,
    expires_at
  )
  values
    (
      test_identity_id,
      encode(digest('cutover-dry-run-session-identity-1', 'sha256'), 'hex'),
      now() + interval '30 days'
    ),
    (
      test_identity_id,
      encode(digest('cutover-dry-run-session-identity-2', 'sha256'), 'hex'),
      now() + interval '30 days'
    );

  perform public.revoke_identity_sessions(test_identity_id);

  select count(*)
  into active_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and revoked_at is null;

  if active_session_count <> 0 then
    raise exception 'revoke_identity_sessions_left_active_sessions:%', active_session_count;
  end if;

  select count(*)
  into revoked_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and session_hash in (
      encode(digest('cutover-dry-run-session-identity-1', 'sha256'), 'hex'),
      encode(digest('cutover-dry-run-session-identity-2', 'sha256'), 'hex')
    )
    and revoked_at is not null;

  if revoked_session_count <> 2 then
    raise exception 'revoke_identity_sessions_did_not_revoke_all_sessions:%', revoked_session_count;
  end if;

  perform public.replace_auth_email_token(
    test_identity_id,
    'password_reset',
    encode(digest('cutover-dry-run-reset-token-expired', 'sha256'), 'hex'),
    clock_timestamp() - interval '1 second'
  );

  select count(*)
  into consumed_count
  from public.reset_domestic_password(
    encode(digest('cutover-dry-run-reset-token-expired', 'sha256'), 'hex'),
    'pbkdf2_sha256$1$dry_run$expired_should_not_apply'
  );

  if consumed_count <> 0 then
    raise exception 'reset_domestic_password_accepted_expired_token';
  end if;

  select count(*)
  into consumed_count
  from public.auth_identities
  where id = test_identity_id
    and password_hash = 'pbkdf2_sha256$1$dry_run$reset_required';

  if consumed_count <> 1 then
    raise exception 'expired_reset_token_changed_password';
  end if;

  perform public.replace_auth_email_token(
    test_identity_id,
    'password_reset',
    encode(digest('cutover-dry-run-reset-token', 'sha256'), 'hex'),
    clock_timestamp() + interval '24 hours'
  );

  select public.create_domestic_session(
    test_identity_id,
    encode(digest('cutover-dry-run-session-reset', 'sha256'), 'hex'),
    clock_timestamp() + interval '30 days',
    'pbkdf2_sha256$1$dry_run$reset_required'
  )
  into session_created;

  if not session_created then
    raise exception 'create_domestic_session_failed_before_reset';
  end if;

  select count(*)
  into consumed_count
  from public.reset_domestic_password(
    encode(digest('cutover-dry-run-reset-token', 'sha256'), 'hex'),
    'pbkdf2_sha256$1$dry_run$reset_complete'
  );

  if consumed_count <> 1 then
    raise exception 'reset_domestic_password_first_call_failed';
  end if;

  select count(*)
  into active_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and revoked_at is null;

  if active_session_count <> 0 then
    raise exception 'reset_domestic_password_left_active_sessions:%', active_session_count;
  end if;

  select count(*)
  into consumed_count
  from public.auth_identities
  where id = test_identity_id
    and password_hash = 'pbkdf2_sha256$1$dry_run$reset_complete';

  if consumed_count <> 1 then
    raise exception 'reset_domestic_password_did_not_update_password';
  end if;

  select public.create_domestic_session(
    test_identity_id,
    encode(digest('cutover-dry-run-session-stale-password', 'sha256'), 'hex'),
    clock_timestamp() + interval '30 days',
    'pbkdf2_sha256$1$dry_run$reset_required'
  )
  into session_created;

  if session_created then
    raise exception 'create_domestic_session_accepted_stale_password_hash';
  end if;

  select public.create_domestic_session(
    test_identity_id,
    encode(digest('cutover-dry-run-session-current-password', 'sha256'), 'hex'),
    clock_timestamp() + interval '30 days',
    'pbkdf2_sha256$1$dry_run$reset_complete'
  )
  into session_created;

  if not session_created then
    raise exception 'create_domestic_session_rejected_reset_password_hash';
  end if;

  select count(*)
  into session_count_before_replay
  from public.auth_sessions
  where identity_id = test_identity_id;

  select count(*)
  into revoked_session_count_before_replay
  from public.auth_sessions
  where identity_id = test_identity_id
    and revoked_at is not null;

  select count(*)
  into consumed_count
  from public.reset_domestic_password(
    encode(digest('cutover-dry-run-reset-token', 'sha256'), 'hex'),
    'pbkdf2_sha256$1$dry_run$should_not_apply'
  );

  if consumed_count <> 0 then
    raise exception 'reset_domestic_password_second_call_should_return_zero';
  end if;

  select count(*)
  into consumed_count
  from public.auth_identities
  where id = test_identity_id
    and password_hash = 'pbkdf2_sha256$1$dry_run$reset_complete';

  if consumed_count <> 1 then
    raise exception 'reset_domestic_password_replay_changed_password';
  end if;

  select count(*)
  into active_session_count
  from public.auth_sessions
  where identity_id = test_identity_id;

  if active_session_count <> session_count_before_replay then
    raise exception 'reset_domestic_password_replay_changed_session_count:% -> %', session_count_before_replay, active_session_count;
  end if;

  select count(*)
  into revoked_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and revoked_at is not null;

  if revoked_session_count <> revoked_session_count_before_replay then
    raise exception 'reset_domestic_password_replay_changed_revoked_sessions:% -> %', revoked_session_count_before_replay, revoked_session_count;
  end if;

  select count(*)
  into active_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and session_hash = encode(digest('cutover-dry-run-session-current-password', 'sha256'), 'hex')
    and revoked_at is null;

  if active_session_count <> 1 then
    raise exception 'reset_domestic_password_replay_revoked_current_session';
  end if;

  perform public.revoke_auth_session(
    encode(digest('cutover-dry-run-session-current-password', 'sha256'), 'hex')
  );

  select count(*)
  into active_session_count
  from public.auth_sessions
  where identity_id = test_identity_id
    and revoked_at is null;

  if active_session_count <> 0 then
    raise exception 'dry_run_left_active_sessions:%', active_session_count;
  end if;

  begin
    perform public.create_domestic_identity_with_customer_role(
      gen_random_uuid(),
      'cutover-dry-run@example.invalid',
      'pbkdf2_sha256$1$dry_run$reset_required',
      'pending_verification',
      null,
      null
    );
    raise exception 'duplicate_email_was_not_rejected';
  exception
    when raise_exception then
      if sqlerrm not like 'email_already_registered:%' then
        raise;
      end if;
  end;

  delete from public.user_roles where user_id = test_identity_id;
  delete from public.profiles where id = test_identity_id;
  delete from public.auth_identities where id = test_identity_id;

  select count(*) into profile_count_after from public.profiles;

  if profile_count_after <> profile_count_before then
    raise exception 'profile_count_changed_after_dry_run:% -> %', profile_count_before, profile_count_after;
  end if;

  raise notice 'domestic auth cutover dry-run checks passed; transaction will roll back';
end;
$$;

rollback;
