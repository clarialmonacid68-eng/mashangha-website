do $$
declare
  policy_record record;
  table_record record;
  function_record record;
begin
  for policy_record in
    select policy.polname, policy.polrelid::regclass as table_name
    from pg_catalog.pg_policy as policy
    join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
    join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
  loop
    execute format(
      'drop policy if exists %I on %s',
      policy_record.polname,
      policy_record.table_name
    );
  end loop;

  for table_record in
    select relation.oid::regclass as table_name
    from pg_catalog.pg_class as relation
    join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and relation.relkind in ('r', 'p')
  loop
    execute format('alter table %s disable row level security', table_record.table_name);
  end loop;

  for function_record in
    select procedure.oid::regprocedure as function_name
    from pg_catalog.pg_proc as procedure
    join pg_catalog.pg_namespace as namespace on namespace.oid = procedure.pronamespace
    where namespace.nspname = 'public'
      and procedure.proname <> all (
        array[
          'set_updated_at',
          'auth_set_updated_at',
          'create_domestic_identity_with_customer_role',
          'create_domestic_session',
          'replace_auth_email_token',
          'reset_domestic_password',
          'revoke_auth_session',
          'verify_domestic_email_token'
        ]
      )
      and not exists (
        select 1
        from pg_catalog.pg_depend as dependency
        where dependency.classid = 'pg_proc'::regclass
          and dependency.objid = procedure.oid
          and dependency.deptype = 'e'
      )
  loop
    execute format('drop function %s cascade', function_record.function_name);
  end loop;
end;
$$;

drop schema auth cascade;
drop schema storage cascade;
