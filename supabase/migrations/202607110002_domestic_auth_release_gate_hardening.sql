begin;

create or replace function public.verify_domestic_email_token(
  target_token_hash text
)
returns table(identity_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  verification_token_id uuid;
  verified_identity_id uuid;
begin
  select token.id, token.identity_id
  into verification_token_id, verified_identity_id
  from public.auth_email_tokens token
  join public.auth_identities ai on ai.id = token.identity_id
  where token.purpose = 'email_verification'
    and token.token_hash = target_token_hash
    and token.consumed_at is null
    and token.expires_at > clock_timestamp()
    and ai.status = 'pending_verification'
    and ai.email_verified_at is null
  for update of token, ai;

  if verification_token_id is null then
    return;
  end if;

  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where id = verification_token_id
    and consumed_at is null;

  update public.auth_identities
  set email_verified_at = clock_timestamp(),
      status = 'active'
  where id = verified_identity_id
    and status = 'pending_verification'
    and email_verified_at is null
  returning auth_identities.id into verified_identity_id;

  if verified_identity_id is null then
    raise exception 'identity_state_changed_during_verification';
  end if;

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

revoke execute on function public.verify_domestic_email_token(text)
from public, anon, authenticated;
revoke execute on function public.create_domestic_session(uuid, text, timestamp with time zone, text)
from public, anon, authenticated;
revoke execute on function public.reset_domestic_password(text, text)
from public, anon, authenticated;

grant execute on function public.verify_domestic_email_token(text)
to service_role;
grant execute on function public.create_domestic_session(uuid, text, timestamp with time zone, text)
to service_role;
grant execute on function public.reset_domestic_password(text, text)
to service_role;

commit;
