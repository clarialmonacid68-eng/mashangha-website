\set ON_ERROR_STOP on

\if :{?migrator_login}
\else
  \echo 'missing_psql_variable:migrator_login'
  \quit 3
\endif
\if :{?migrator_password}
\else
  \echo 'missing_psql_variable:migrator_password'
  \quit 3
\endif
\if :{?app_login}
\else
  \echo 'missing_psql_variable:app_login'
  \quit 3
\endif
\if :{?app_password}
\else
  \echo 'missing_psql_variable:app_password'
  \quit 3
\endif

begin;

select 'create role mshcode_migrator nologin noinherit'
where not exists (
  select 1 from pg_catalog.pg_roles where rolname = 'mshcode_migrator'
) \gexec

select 'create role mshcode_app nologin noinherit'
where not exists (
  select 1 from pg_catalog.pg_roles where rolname = 'mshcode_app'
) \gexec

create or replace function pg_temp.assert_limited_group_role(group_name text)
returns void
language plpgsql
as $$
declare
  existing_role pg_catalog.pg_roles%rowtype;
begin
  select *
  into strict existing_role
  from pg_catalog.pg_roles
  where rolname = group_name;

  if existing_role.rolcanlogin
     or existing_role.rolsuper
     or existing_role.rolcreatedb
     or existing_role.rolcreaterole
     or existing_role.rolreplication
     or existing_role.rolbypassrls then
    raise exception 'domestic_group_role_privileges_too_broad:%', group_name;
  end if;
end;
$$;

create or replace function pg_temp.assert_compatible_login(
  login_name text,
  expected_group text
)
returns void
language plpgsql
as $$
declare
  existing_role pg_catalog.pg_roles%rowtype;
begin
  select *
  into existing_role
  from pg_catalog.pg_roles
  where rolname = login_name;

  if not found then
    return;
  end if;

  if not existing_role.rolcanlogin then
    raise exception 'existing_role_is_not_login:%', login_name;
  end if;

  if existing_role.rolsuper
     or existing_role.rolcreatedb
     or existing_role.rolcreaterole
     or existing_role.rolreplication
     or existing_role.rolbypassrls then
    raise exception 'existing_login_privileges_too_broad:%', login_name;
  end if;

  if not pg_catalog.pg_has_role(login_name, expected_group, 'member') then
    raise exception 'existing_login_membership_mismatch:%:%', login_name, expected_group;
  end if;

  if (expected_group = 'mshcode_app'
      and pg_catalog.pg_has_role(login_name, 'mshcode_migrator', 'member'))
     or (expected_group = 'mshcode_migrator'
      and pg_catalog.pg_has_role(login_name, 'mshcode_app', 'member')) then
    raise exception 'cross_role_membership:%', login_name;
  end if;
end;
$$;

create or replace function pg_temp.assert_distinct_logins(
  migrator_name text,
  application_name text
)
returns void
language plpgsql
as $$
begin
  if migrator_name = application_name then
    raise exception 'domestic_database_logins_must_be_distinct';
  end if;
end;
$$;

select pg_temp.assert_limited_group_role('mshcode_migrator');
select pg_temp.assert_limited_group_role('mshcode_app');
select pg_temp.assert_distinct_logins(:'migrator_login', :'app_login');
select pg_temp.assert_compatible_login(:'migrator_login', 'mshcode_migrator');
select pg_temp.assert_compatible_login(:'app_login', 'mshcode_app');

select format(
  'create role %I login inherit password %L',
  :'migrator_login',
  :'migrator_password'
)
where not exists (
  select 1 from pg_catalog.pg_roles where rolname = :'migrator_login'
) \gexec

select format(
  'create role %I login inherit password %L',
  :'app_login',
  :'app_password'
)
where not exists (
  select 1 from pg_catalog.pg_roles where rolname = :'app_login'
) \gexec

select format('grant mshcode_migrator to %I', :'migrator_login') \gexec
select format('grant mshcode_app to %I', :'app_login') \gexec

alter schema public owner to mshcode_migrator;
grant usage, create on schema public to mshcode_migrator;
grant usage on schema public to mshcode_app;

select format(
  'grant create on database %I to mshcode_migrator',
  pg_catalog.current_database()
) \gexec

select format(
  'grant connect on database %I to %I',
  pg_catalog.current_database(),
  :'migrator_login'
) \gexec

select format(
  'grant connect on database %I to %I',
  pg_catalog.current_database(),
  :'app_login'
) \gexec

commit;
