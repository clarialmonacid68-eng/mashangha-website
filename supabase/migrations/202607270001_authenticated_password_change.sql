begin;

create or replace function public.change_domestic_password(
  target_identity_id uuid,
  target_expected_password_hash text,
  target_password_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_identity_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash,
      password_reset_required = false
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

revoke execute on function public.change_domestic_password(uuid, text, text)
from public, anon, authenticated;

grant execute on function public.change_domestic_password(uuid, text, text)
to service_role;

commit;
