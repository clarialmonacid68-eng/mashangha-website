begin;

revoke create on schema public from public;
revoke usage on schema public from public;
revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;
revoke execute on all functions in schema public from public;

grant usage on schema public to mshcode_app;
grant select, insert, update, delete on all tables in schema public to mshcode_app;
grant usage, select on all sequences in schema public to mshcode_app;

-- The runtime application never reads or mutates migration bookkeeping.
revoke all on table public.domestic_schema_migrations from mshcode_app;

-- Re-running this migration cannot retain a stale function grant.
revoke execute on all functions in schema public from mshcode_app;

grant execute on function public.create_domestic_identity_with_customer_role(
  uuid,
  text,
  text,
  text,
  text,
  timestamp with time zone
) to mshcode_app;
grant execute on function public.create_domestic_session(
  uuid,
  text,
  timestamp with time zone,
  text
) to mshcode_app;
grant execute on function public.replace_auth_email_token(
  uuid,
  text,
  text,
  timestamp with time zone
) to mshcode_app;
grant execute on function public.reset_domestic_password(text, text)
  to mshcode_app;
grant execute on function public.revoke_auth_session(text)
  to mshcode_app;
grant execute on function public.verify_domestic_email_token(text)
  to mshcode_app;

alter default privileges for role mshcode_migrator in schema public
  revoke execute on functions from public;
alter default privileges for role mshcode_migrator in schema public
  revoke execute on functions from mshcode_app;
alter default privileges for role mshcode_migrator in schema public
  grant select, insert, update, delete on tables to mshcode_app;
alter default privileges for role mshcode_migrator in schema public
  grant usage, select on sequences to mshcode_app;

commit;
