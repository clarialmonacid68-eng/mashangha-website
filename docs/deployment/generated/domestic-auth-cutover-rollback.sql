-- Domestic Auth production cutover rollback
-- Date: 2026-07-11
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
begin
  if to_regclass('public.profiles') is null then
    raise exception 'profiles_table_missing';
  end if;

  if to_regclass('auth.users') is null then
    raise exception 'auth_users_table_missing';
  end if;
end;
$$;

lock table public.profiles in share row exclusive mode;

do $$
declare
  domestic_only_identity_count integer;
  missing_supabase_user_count integer;
  named_constraint_kind "char";
  current_fk_target oid;
begin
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
    into domestic_only_identity_count
    from public.auth_identities ai
    left join auth.users au on au.id = ai.id
    where au.id is null;

    if domestic_only_identity_count <> 0 then
      raise exception 'domestic_identities_without_auth_users:%',
        domestic_only_identity_count;
    end if;
  end if;

  select c.contype, c.confrelid
  into named_constraint_kind, current_fk_target
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.profiles'::regclass
    and c.conname = 'profiles_id_fkey';

  if named_constraint_kind is not null and named_constraint_kind <> 'f' then
    raise exception 'profiles_id_fkey_is_not_foreign_key:%', named_constraint_kind;
  end if;

  if current_fk_target is not null
     and current_fk_target <> 'auth.users'::regclass
     and (
       to_regclass('public.auth_identities') is null
       or current_fk_target <> 'public.auth_identities'::regclass
     ) then
    raise exception 'profiles_id_fkey_target_unexpected_before_rollback:%',
      current_fk_target::regclass;
  end if;

  if to_regclass('public.auth_identities') is not null
     and current_fk_target = 'public.auth_identities'::regclass then
    execute 'alter table public.profiles drop constraint profiles_id_fkey;';
    current_fk_target := null;
  end if;

  if current_fk_target is null then
    execute 'alter table public.profiles add constraint profiles_id_fkey '
      || 'foreign key (id) references auth.users(id) on delete cascade';
  end if;
end;
$$;

do $$
declare
  fk_target oid;
begin
  select c.confrelid
  into fk_target
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.profiles'::regclass
    and c.conname = 'profiles_id_fkey'
    and c.contype = 'f';

  if fk_target is distinct from 'auth.users'::regclass then
    raise exception 'profiles_id_fkey_target_unexpected_after_rollback:%',
      coalesce(fk_target::regclass::text, 'missing');
  end if;
end;
$$;

commit;
