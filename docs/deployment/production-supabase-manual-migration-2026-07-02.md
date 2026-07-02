# 生产 Supabase 手动迁移记录

日期：2026-07-02  
项目：`mshcode-production`  
Project ref：`lvinajipyscukaemiwys`  
执行方式：Supabase Dashboard SQL Editor  
执行原因：生产库缺少数字员工需求类型约束更新，以及商品市场基础表/RPC/权限。CLI 当前不能直接对生产项目执行迁移，且生产项目的 `supabase_migrations.schema_migrations` 不可用/不可访问，因此本次采用 SQL Editor 手动执行并单独记录。

## 已执行内容

### 1. 数字员工需求类型约束

对应迁移：

- `supabase/migrations/202607010001_allow_digital_employee_demands.sql`

执行结果：

- `public.demands` 表约束 `demands_project_type_known` 已包含 `digital_employee`。
- 验证结果显示：

```text
CHECK ((project_type = ANY (ARRAY[
  'ai_app',
  'digital_employee',
  'mini_program',
  'website',
  'automation',
  'other'
])))
```

### 2. 商品市场基础结构

对应迁移：

- `supabase/migrations/202606170007_products.sql`
- `supabase/migrations/202607010002_grant_product_admin_service_role.sql`

执行结果：

- `public.product_status` enum 已存在。
- `public.products` 已存在。
- `public.product_purchases` 已存在。
- `public.product_secrets` 已存在。
- `public.purchase_product(uuid)` RPC 已存在。
- `public.confirm_product_purchase(uuid)` RPC 已存在。
- `service_role` 对 `public.products` 具备 `select` 和 `update` 权限。

验证 SQL 返回：

```text
products_table = products
product_purchases_table = product_purchases
product_secrets_table = product_secrets
product_status_type = product_status
service_role_can_select_products = true
service_role_can_update_products = true
has_purchase_product_rpc = true
has_confirm_product_purchase_rpc = true
```

## 注意事项

- 本次生产操作没有写入标准迁移历史表；SQL Editor 查询生产项目迁移历史表不可用/不可访问。
- 后续若恢复正式 Supabase 迁移流程，需要校准迁移历史，避免再次重复执行非幂等 migration。
- 本次 SQL 对主要对象使用了 `if not exists`、`drop policy if exists`、`create or replace function` 等保护，但原始 `202606170007_products.sql` migration 文件本身不是完全幂等迁移；不要在已有生产库上直接重复执行原始 migration 文件。
- 当前仍保持 `PAYMENT_PROVIDER=mock`，本次只补商品市场模拟购买所需数据库结构，不代表真实支付、退款、分账、对账已完成。

## 后续验证清单

1. 生产域名发布数字员工需求。
2. 开发者提交产品上架审核。
3. 管理员通过产品审核。
4. 买家在 `/products` 购买并确认模拟付款。
5. 买家在 `/workspace/purchases` 查看交付内容。
6. 后台 `/admin/products` 能正常审核和暂停产品。
