begin;

-- Coordinated cutover stage: make the domestic identity the parent of the
-- existing business profile while preserving every user UUID and business FK.

do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'profiles_table_missing';
  end if;
  if to_regclass('public.auth_identities') is null then
    raise exception 'auth_identities_table_missing';
  end if;
  if to_regclass('public.auth_email_tokens') is null then
    raise exception 'auth_email_tokens_table_missing';
  end if;
  if to_regclass('public.auth_sessions') is null then
    raise exception 'auth_sessions_table_missing';
  end if;
end;
$$;

-- Registration writes the parent before the child. Use the same lock order so
-- a transaction already creating an identity can finish without deadlocking.
lock table public.auth_identities in share row exclusive mode;
lock table public.profiles in share row exclusive mode;

do $$
declare
  competing_fk_count integer;
  current_fk_target oid;
  domestic_id_attnum smallint;
  domestic_table_oid oid := to_regclass('public.auth_identities');
  duplicate_email_count integer;
  legacy_id_attnum smallint;
  legacy_table_oid oid := to_regclass('auth.users');
  missing_identity_count integer;
  named_confdeltype "char";
  named_confkey smallint[];
  named_confrelid oid;
  named_conkey smallint[];
  named_constraint_kind "char";
  named_constraint_validated boolean;
  non_lowercase_email_count integer;
  profile_id_attnum smallint;
  profiles_table_oid oid := 'public.profiles'::regclass;
begin
  select a.attnum
  into profile_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = profiles_table_oid
    and a.attname = 'id'
    and not a.attisdropped;

  select a.attnum
  into domestic_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = domestic_table_oid
    and a.attname = 'id'
    and not a.attisdropped;

  if profile_id_attnum is null or domestic_id_attnum is null then
    raise exception 'cutover_id_column_missing';
  end if;

  if legacy_table_oid is not null then
    select a.attnum
    into legacy_id_attnum
    from pg_catalog.pg_attribute a
    where a.attrelid = legacy_table_oid
      and a.attname = 'id'
      and not a.attisdropped;
  end if;

  select count(*)
  into missing_identity_count
  from public.profiles p
  left join public.auth_identities ai on ai.id = p.id
  where ai.id is null;

  if missing_identity_count <> 0 then
    raise exception 'profiles_without_auth_identities:%', missing_identity_count;
  end if;

  select count(*)
  into non_lowercase_email_count
  from public.auth_identities
  where email <> pg_catalog.lower(email)
     or email <> pg_catalog.btrim(email);

  if non_lowercase_email_count <> 0 then
    raise exception 'auth_identity_emails_not_lowercase:%', non_lowercase_email_count;
  end if;

  select count(*)
  into duplicate_email_count
  from (
    select pg_catalog.lower(email)
    from public.auth_identities
    group by pg_catalog.lower(email)
    having count(*) > 1
  ) duplicate_emails;

  if duplicate_email_count <> 0 then
    raise exception 'duplicate_auth_identity_emails:%', duplicate_email_count;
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
         legacy_table_oid is not null
         and named_confrelid = legacy_table_oid
         and named_confkey <> array[legacy_id_attnum]::smallint[]
       ) then
      raise exception 'profiles_id_fkey_definition_unexpected';
    end if;
  end if;

  if current_fk_target is not null
     and current_fk_target <> domestic_table_oid
     and (legacy_table_oid is null or current_fk_target <> legacy_table_oid) then
    raise exception 'profiles_id_fkey_target_unexpected_before_cutover:%',
      current_fk_target::regclass;
  end if;

  if legacy_table_oid is not null and current_fk_target = legacy_table_oid then
    execute 'alter table public.profiles drop constraint profiles_id_fkey;';
    current_fk_target := null;
  end if;

  if current_fk_target is null then
    execute 'alter table public.profiles add constraint profiles_id_fkey '
      || 'foreign key (id) references public.auth_identities(id) on delete cascade';
  end if;
end;
$$;

do $$
declare
  competing_fk_count integer;
  domestic_id_attnum smallint;
  domestic_table_oid oid := to_regclass('public.auth_identities');
  fk_confdeltype "char";
  fk_confkey smallint[];
  fk_conkey smallint[];
  fk_target oid;
  fk_validated boolean;
  profile_id_attnum smallint;
  profiles_table_oid oid := 'public.profiles'::regclass;
begin
  select a.attnum into profile_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = profiles_table_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into domestic_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = domestic_table_oid and a.attname = 'id' and not a.attisdropped;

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

  if fk_target is distinct from domestic_table_oid
     or fk_conkey <> array[profile_id_attnum]::smallint[]
     or fk_confkey <> array[domestic_id_attnum]::smallint[]
     or fk_confdeltype <> 'c'
     or not fk_validated
     or competing_fk_count <> 0 then
    raise exception 'profiles_id_fkey_target_unexpected_after_cutover';
  end if;
end;
$$;

commit;
