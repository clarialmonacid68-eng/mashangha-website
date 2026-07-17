-- Local fixture for Domestic Auth cutover dry-run.
-- This is not production data. It only creates the minimum Supabase-like
-- schema required to exercise docs/deployment/generated/domestic-auth-cutover-dry-run.sql.

create extension if not exists pgcrypto;

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz,
  phone text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create type public.app_role as enum ('customer', 'developer', 'admin');

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_path text,
  phone text,
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create type public.review_status as enum ('draft', 'pending', 'approved', 'rejected');

create table if not exists public.developer_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  review_status public.review_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

with inserted_user as (
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (
    '00000000-0000-4000-8000-000000000001',
    'fixture-customer@example.invalid',
    now(),
    '{"display_name":"Fixture Customer"}'::jsonb
  )
  on conflict (id) do update
    set email = excluded.email,
        email_confirmed_at = excluded.email_confirmed_at,
        raw_user_meta_data = excluded.raw_user_meta_data
  returning id, email, raw_user_meta_data
)
insert into public.profiles (id, display_name)
select id, raw_user_meta_data ->> 'display_name'
from inserted_user
on conflict (id) do update
  set display_name = excluded.display_name;

insert into public.user_roles (user_id, role)
values ('00000000-0000-4000-8000-000000000001', 'customer')
on conflict (user_id, role) do nothing;
