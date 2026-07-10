-- Disposable PostgreSQL integration setup only.
-- Never run this fixture on production.

insert into public.auth_identities (
  id, email, password_hash, email_verified_at, status, created_at
)
select
  au.id,
  lower(au.email),
  'pbkdf2_sha256$1$integration$reset_required',
  au.email_confirmed_at,
  case when au.email_confirmed_at is null then 'pending_verification' else 'active' end,
  au.created_at
from auth.users au
join public.profiles p on p.id = au.id
where au.email is not null
on conflict (id) do nothing;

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

alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references public.auth_identities(id)
  on delete cascade;
