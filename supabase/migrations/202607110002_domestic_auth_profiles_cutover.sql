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

lock table public.profiles in share row exclusive mode;

do $$
declare
  duplicate_email_count integer;
  missing_identity_count integer;
  non_lowercase_email_count integer;
  named_constraint_kind "char";
  current_fk_target oid;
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
     and current_fk_target <> 'public.auth_identities'::regclass then
    raise exception 'profiles_id_fkey_target_unexpected_before_cutover:%',
      current_fk_target::regclass;
  end if;

  if current_fk_target = 'auth.users'::regclass then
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
  fk_target oid;
begin
  select c.confrelid
  into fk_target
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.profiles'::regclass
    and c.conname = 'profiles_id_fkey'
    and c.contype = 'f';

  if fk_target is distinct from 'public.auth_identities'::regclass then
    raise exception 'profiles_id_fkey_target_unexpected_after_cutover:%',
      coalesce(fk_target::regclass::text, 'missing');
  end if;
end;
$$;

commit;
