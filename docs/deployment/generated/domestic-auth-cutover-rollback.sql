-- Domestic Auth production cutover rollback
-- Date: 2026-07-11
--
-- Re-point public.profiles(id) from public.auth_identities(id) back to
-- auth.users(id). Keep all domestic Auth objects and data for recovery.

begin;

do $$
begin
  if to_regclass('auth.users') is null then
    raise exception 'auth_users_table_missing';
  end if;
  if to_regclass('public.auth_identities') is null then
    raise exception 'auth_identities_table_missing';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception 'profiles_table_missing';
  end if;
end;
$$;

-- Legacy registration writes auth.users before profiles; domestic registration
-- writes auth_identities before profiles. Lock both parents before the child.
lock table auth.users in share row exclusive mode;
lock table public.auth_identities in share row exclusive mode;
lock table public.profiles in share row exclusive mode;

do $$
declare
  competing_fk_count integer;
  current_fk_target oid;
  domestic_id_attnum smallint;
  domestic_only_identity_count integer;
  domestic_table_oid oid := to_regclass('public.auth_identities');
  legacy_id_attnum smallint;
  legacy_table_oid oid := to_regclass('auth.users');
  missing_supabase_user_count integer;
  named_confdeltype "char";
  named_confkey smallint[];
  named_confrelid oid;
  named_conkey smallint[];
  named_constraint_kind "char";
  named_constraint_validated boolean;
  profile_id_attnum smallint;
  profiles_table_oid oid := 'public.profiles'::regclass;
begin
  select a.attnum into profile_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = profiles_table_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into domestic_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = domestic_table_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into legacy_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = legacy_table_oid and a.attname = 'id' and not a.attisdropped;

  if profile_id_attnum is null
     or domestic_id_attnum is null
     or legacy_id_attnum is null then
    raise exception 'rollback_id_column_missing';
  end if;

  select count(*)
  into missing_supabase_user_count
  from public.profiles p
  left join auth.users au on au.id = p.id
  where au.id is null;

  if missing_supabase_user_count <> 0 then
    raise exception 'profiles_without_auth_users:%', missing_supabase_user_count;
  end if;

  select count(*)
  into domestic_only_identity_count
  from public.auth_identities ai
  left join auth.users au on au.id = ai.id
  where au.id is null;

  if domestic_only_identity_count <> 0 then
    raise exception 'domestic_identities_without_auth_users:%',
      domestic_only_identity_count;
  end if;

  select count(*)
  into competing_fk_count
  from pg_catalog.pg_constraint c
  where c.conrelid = profiles_table_oid
    and c.contype = 'f'
    and profile_id_attnum = any(c.conkey)
    and c.conname <> 'profiles_id_fkey';

  if competing_fk_count <> 0 then
    raise exception 'competing_profile_id_foreign_keys:%', competing_fk_count;
  end if;

  select
    c.contype,
    c.conkey,
    c.confrelid,
    c.confkey,
    c.confdeltype,
    c.convalidated
  into
    named_constraint_kind,
    named_conkey,
    named_confrelid,
    named_confkey,
    named_confdeltype,
    named_constraint_validated
  from pg_catalog.pg_constraint c
  where c.conrelid = profiles_table_oid
    and c.conname = 'profiles_id_fkey';

  current_fk_target := named_confrelid;

  if named_constraint_kind is not null then
    if named_constraint_kind <> 'f'
       or named_conkey <> array[profile_id_attnum]::smallint[]
       or named_confdeltype <> 'c'
       or not named_constraint_validated
       or (
         named_confrelid = domestic_table_oid
         and named_confkey <> array[domestic_id_attnum]::smallint[]
       )
       or (
         named_confrelid = legacy_table_oid
         and named_confkey <> array[legacy_id_attnum]::smallint[]
       ) then
      raise exception 'profiles_id_fkey_definition_unexpected';
    end if;
  end if;

  if current_fk_target is not null
     and current_fk_target <> legacy_table_oid
     and current_fk_target <> domestic_table_oid then
    raise exception 'profiles_id_fkey_target_unexpected_before_rollback:%',
      current_fk_target::regclass;
  end if;

  if current_fk_target = domestic_table_oid then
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
  competing_fk_count integer;
  fk_confdeltype "char";
  fk_confkey smallint[];
  fk_conkey smallint[];
  fk_target oid;
  fk_validated boolean;
  legacy_id_attnum smallint;
  legacy_table_oid oid := to_regclass('auth.users');
  profile_id_attnum smallint;
  profiles_table_oid oid := 'public.profiles'::regclass;
begin
  select a.attnum into profile_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = profiles_table_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into legacy_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = legacy_table_oid and a.attname = 'id' and not a.attisdropped;

  select c.conkey, c.confrelid, c.confkey, c.confdeltype, c.convalidated
  into fk_conkey, fk_target, fk_confkey, fk_confdeltype, fk_validated
  from pg_catalog.pg_constraint c
  where c.conrelid = profiles_table_oid
    and c.conname = 'profiles_id_fkey'
    and c.contype = 'f';

  select count(*)
  into competing_fk_count
  from pg_catalog.pg_constraint c
  where c.conrelid = profiles_table_oid
    and c.contype = 'f'
    and profile_id_attnum = any(c.conkey)
    and c.conname <> 'profiles_id_fkey';

  if fk_target is distinct from legacy_table_oid
     or fk_conkey <> array[profile_id_attnum]::smallint[]
     or fk_confkey <> array[legacy_id_attnum]::smallint[]
     or fk_confdeltype <> 'c'
     or not fk_validated
     or competing_fk_count <> 0 then
    raise exception 'profiles_id_fkey_target_unexpected_after_rollback';
  end if;
end;
$$;

commit;
