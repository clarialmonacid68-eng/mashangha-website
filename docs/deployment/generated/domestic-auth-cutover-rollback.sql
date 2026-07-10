-- Domestic Auth cutover rollback draft
-- Date: 2026-07-08
--
-- Purpose:
--   Re-point public.profiles(id) from public.auth_identities(id) back to
--   auth.users(id) if a production domestic Auth cutover must be rolled back.
--
-- Safety:
--   Run only after manual approval and after confirming auth.users still exists.
--   This script intentionally keeps domestic Auth tables for audit/recovery.
--   It does not delete users, tokens, sessions, payments, refunds, or orders.

begin;

do $$
declare
  missing_supabase_user_count integer;
  domestic_only_profile_count integer;
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles not found';
  end if;

  if to_regclass('auth.users') is null then
    raise exception 'auth.users not found; cannot rollback profiles.id foreign key to Supabase Auth';
  end if;

  select count(*)
  into missing_supabase_user_count
  from public.profiles p
  left join auth.users au on au.id = p.id
  where au.id is null;

  if missing_supabase_user_count <> 0 then
    raise exception 'profiles_without_auth_users:%', missing_supabase_user_count;
  end if;

  if to_regclass('public.auth_identities') is not null then
    select count(*)
    into domestic_only_profile_count
    from public.auth_identities ai
    left join auth.users au on au.id = ai.id
    where au.id is null;

    if domestic_only_profile_count <> 0 then
      raise exception 'domestic_identities_without_auth_users:%', domestic_only_profile_count;
    end if;
  end if;
end;
$$;

alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references auth.users(id)
  on delete cascade;

do $$
declare
  fk_target text;
begin
  select confrelid::regclass::text
  into fk_target
  from pg_constraint
  where conrelid = 'public.profiles'::regclass
    and conname = 'profiles_id_fkey';

  if fk_target <> 'users' and fk_target <> 'auth.users' then
    raise exception 'profiles_id_fkey_target_unexpected_after_rollback:%', fk_target;
  end if;

  raise notice 'profiles.id foreign key now points back to auth.users(id)';
end;
$$;

commit;
