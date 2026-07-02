# Agent 3 生产 Supabase 只读 SQL 检查包

日期：2026-07-02  
执行人：Agent 3  
环境：生产 Supabase `mshcode-production` (`lvinajipyscukaemiwys`)  
用途：等待验收负责人在生产 SQL Editor 或只读 SQL 通道执行。  

## 使用边界

- 只允许执行本文中的 `select` 查询。
- 不要执行 DDL/DML：不要 `create`、`alter`、`drop`、`insert`、`update`、`delete`、`grant`、`revoke`。
- 不要伪造或修补 `supabase_migrations.schema_migrations`。
- 执行后把每段结果截图或复制到验收汇总；如结果与 Expected 不一致，停止后续后台动作复跑。

## 1. 核心对象存在性

Expected:

- `public.demands`、`public.products`、`public.product_purchases`、`public.product_secrets` 均为 `exists = true`。
- `public.product_status` 为 enum，`exists = true`。
- `public.purchase_product(uuid)` 与 `public.confirm_product_purchase(uuid)` 存在，且 `security_type = DEFINER`。

```sql
select
  'public.demands' as object_name,
  to_regclass('public.demands') is not null as exists
union all
select
  'public.products',
  to_regclass('public.products') is not null
union all
select
  'public.product_purchases',
  to_regclass('public.product_purchases') is not null
union all
select
  'public.product_secrets',
  to_regclass('public.product_secrets') is not null;
```

```sql
select
  n.nspname as schema_name,
  t.typname as type_name,
  t.typtype,
  t.typcategory,
  exists (
    select 1
    from pg_enum e
    where e.enumtypid = t.oid
  ) as has_enum_values
from pg_type t
join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public'
  and t.typname = 'product_status';
```

```sql
select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  case when p.prosecdef then 'DEFINER' else 'INVOKER' end as security_type,
  pg_get_function_result(p.oid) as result_type
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('purchase_product', 'confirm_product_purchase')
order by p.proname, identity_arguments;
```

## 2. `demands_project_type_known` 约束

Expected:

- `constraint_exists = true`
- `contains_digital_employee = true`

```sql
select
  c.conname as constraint_name,
  c.conrelid::regclass::text as table_name,
  pg_get_constraintdef(c.oid) as constraint_definition,
  pg_get_constraintdef(c.oid) like '%digital_employee%' as contains_digital_employee
from pg_constraint c
where c.conname = 'demands_project_type_known'
  and c.conrelid = 'public.demands'::regclass;
```

```sql
select
  exists (
    select 1
    from pg_constraint c
    where c.conname = 'demands_project_type_known'
      and c.conrelid = 'public.demands'::regclass
  ) as constraint_exists,
  exists (
    select 1
    from pg_constraint c
    where c.conname = 'demands_project_type_known'
      and c.conrelid = 'public.demands'::regclass
      and pg_get_constraintdef(c.oid) like '%digital_employee%'
  ) as contains_digital_employee;
```

## 3. RLS 开启状态

Expected:

- `products`、`product_purchases`、`product_secrets` 均 `rls_enabled = true`。
- `rls_forced` 可为 `false`，不作为阻断。

```sql
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('products', 'product_purchases', 'product_secrets')
order by c.relname;
```

## 4. `service_role` 对 `public.products` 权限

Expected:

- `service_role_can_select_products = true`
- `service_role_can_update_products = true`

```sql
select
  has_table_privilege('service_role', 'public.products', 'select') as service_role_can_select_products,
  has_table_privilege('service_role', 'public.products', 'update') as service_role_can_update_products;
```

```sql
select
  table_schema,
  table_name,
  grantee,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'products'
  and grantee = 'service_role'
  and privilege_type in ('SELECT', 'UPDATE')
order by privilege_type;
```

## 5. 商品市场相关 RLS Policy

Expected policy names:

- `products`
  - `anyone can read published products`
  - `sellers can read own products`
  - `approved developers can create products`
  - `sellers can update own draft products`
- `product_secrets`
  - `sellers manage own product secrets`
- `product_purchases`
  - `purchase parties can read purchases`

```sql
select
  schemaname,
  tablename,
  policyname,
  cmd,
  roles,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('products', 'product_purchases', 'product_secrets')
order by tablename, policyname;
```

```sql
with expected_policies(tablename, policyname) as (
  values
    ('products', 'anyone can read published products'),
    ('products', 'sellers can read own products'),
    ('products', 'approved developers can create products'),
    ('products', 'sellers can update own draft products'),
    ('product_secrets', 'sellers manage own product secrets'),
    ('product_purchases', 'purchase parties can read purchases')
)
select
  e.tablename,
  e.policyname,
  p.policyname is not null as exists
from expected_policies e
left join pg_policies p
  on p.schemaname = 'public'
 and p.tablename = e.tablename
 and p.policyname = e.policyname
order by e.tablename, e.policyname;
```

## 6. RPC 执行权限边界

Expected:

- `anon_can_execute = false` for both product RPCs.
- `authenticated_can_execute = true` for both product RPCs.
- `service_role_can_execute` may be `false` or `true` depending on production grant posture; not required for normal buyer flow because buyers call as authenticated.

```sql
select
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  has_function_privilege('anon', p.oid, 'execute') as anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('purchase_product', 'confirm_product_purchase')
order by p.proname, identity_arguments;
```

## 7. 商品市场公开查询抽样

Expected:

- 返回的行若存在，必须全部 `status = published` 且 `is_suspended = false`。
- 不应查询 `product_secrets.payload` 或 `product_purchases.delivered_payload`。

```sql
select
  id,
  title,
  status,
  is_suspended,
  published_at
from public.products
where status = 'published'
  and is_suspended = false
order by published_at desc
limit 20;
```

```sql
select
  count(*) as visible_public_product_count
from public.products
where status = 'published'
  and is_suspended = false;
```

## 8. 汇总判定查询

Expected:

- 所有 `*_ok` 字段均为 `true`，除 `published_product_filter_has_rows` 可为 `false`（无公开商品时正常）。

```sql
select
  to_regclass('public.demands') is not null as demands_table_ok,
  to_regclass('public.products') is not null as products_table_ok,
  to_regclass('public.product_purchases') is not null as product_purchases_table_ok,
  to_regclass('public.product_secrets') is not null as product_secrets_table_ok,
  exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typname = 'product_status'
  ) as product_status_type_ok,
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'purchase_product'
      and pg_get_function_identity_arguments(p.oid) = 'target_product_id uuid'
  ) as purchase_product_rpc_ok,
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'confirm_product_purchase'
      and pg_get_function_identity_arguments(p.oid) = 'purchase_id uuid'
  ) as confirm_product_purchase_rpc_ok,
  exists (
    select 1
    from pg_constraint c
    where c.conname = 'demands_project_type_known'
      and c.conrelid = 'public.demands'::regclass
      and pg_get_constraintdef(c.oid) like '%digital_employee%'
  ) as digital_employee_constraint_ok,
  (
    select bool_and(c.relrowsecurity)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('products', 'product_purchases', 'product_secrets')
  ) as product_rls_ok,
  has_table_privilege('service_role', 'public.products', 'select') as service_role_products_select_ok,
  has_table_privilege('service_role', 'public.products', 'update') as service_role_products_update_ok,
  exists (
    select 1
    from public.products
    where status = 'published'
      and is_suspended = false
  ) as published_product_filter_has_rows;
```
