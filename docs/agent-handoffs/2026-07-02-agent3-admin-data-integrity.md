# Agent 3 后台管理员与数据完整性报告

日期：2026-07-02  
执行人：Agent 3  
环境：生产站点 / 生产 Supabase  
分支/站点：`codex/boundary-merge-smoke` / `https://www.mshcode.com` / Supabase project `mshcode-production` (`lvinajipyscukaemiwys`)

## 结论

- 通过：
  - 生产站点公开路由 `/`、`/products`、`/login` 可访问。
  - 未登录访问 `/admin`、`/admin/demands`、`/admin/developers`、`/admin/products`、`/admin/orders`、`/admin/disputes`、`/admin/risk`、`/admin/audit` 均返回 `307 -> /login`，没有匿名 500 或直接暴露后台。
  - 生产 `/products` 当前返回空状态，不显示演示商品，也没有暴露授权码、交付内容或 `delivered_payload`。
  - 使用生产公开 anon key 验证：`public.products` 和 `public.demands` 可匿名读取但当前返回空数组；`public.product_purchases` 与 `public.product_secrets` 对 anon 返回 `401 permission denied`。
  - 使用正确参数名调用 `purchase_product`、`confirm_product_purchase` 时，anon 返回 `401 permission denied for function ...`，说明 RPC 对 anon 禁止执行。
  - 指定文档记录显示：`demands_project_type_known` 已包含 `digital_employee`；`products`、`product_purchases`、`product_secrets`、`product_status`、`purchase_product`、`confirm_product_purchase` 已在生产 SQL Editor 手动补齐；`service_role` 对 `public.products` 具备 `select/update`。
- 阻断：
  - 本轮没有生产 `service_role` key、数据库只读连接、Supabase Dashboard SQL Editor 权限或管理员账号密码，因此无法直接执行生产 SQL 查询，也无法登录管理员后台做真实页面内检查和审核动作。
  - 生产 Auth signup API 以测试邮箱调用返回 `504 upstream request timeout`；生产注册页也未产生可登录会话。因此无法完成“已登录非管理员账号不能访问 `/admin/*`”这一项，只验证了未登录状态被拦截。
- 非阻断风险：
  - 生产结构修复是 Supabase SQL Editor 手动执行，未写入标准 `supabase_migrations.schema_migrations` 历史。不要伪造迁移历史；后续需要正式校准。
  - 当前 `/products` 为空，公开商品可见性只能验证“无商品时不泄露交付内容”；尚未验证“存在 published/suspended 商品时只展示 published 且未暂停商品”。

## 执行范围

- 阅读文档：
  - `README.md`
  - `docs/deployment/tencent-cloud-preflight.md`
  - `docs/deployment/production-supabase-manual-migration-2026-07-02.md`
  - `docs/reviews/2026-07-02-agent-results-triage.md`
- HTTP/页面检查：
  - `curl -I https://www.mshcode.com/`
  - `curl -I https://www.mshcode.com/login`
  - `curl -I https://www.mshcode.com/products`
  - `curl -I https://www.mshcode.com/admin*`
  - `curl -L --fail https://www.mshcode.com/login`
  - `curl -L --fail https://www.mshcode.com/products`
  - `curl -L --fail https://www.mshcode.com/admin`
- Supabase 匿名 REST/RPC 检查：
  - `GET /rest/v1/products?select=id,status,is_suspended&limit=5`
  - `GET /rest/v1/demands?select=id,project_type,status&limit=1`
  - `GET /rest/v1/product_purchases?select=id&limit=1`
  - `GET /rest/v1/product_secrets?select=product_id&limit=1`
  - `POST /rest/v1/rpc/purchase_product` with `target_product_id`
  - `POST /rest/v1/rpc/confirm_product_purchase` with `purchase_id`
- 账号尝试：
  - 生产注册页创建一次性测试邮箱 `agent3-nonadmin-*`，未获得登录会话。
  - Supabase Auth `/auth/v1/signup` 以一次性测试邮箱调用，返回 `504 upstream request timeout`。

## 发现项

| 编号 | 严重级别 | 问题 | 证据 | 复现步骤 | 建议 |
| --- | --- | --- | --- | --- | --- |
| A3-001 | P0 | 缺少生产管理员/数据库凭据，本轮不能完成后台登录后页面烟测和审核动作验证 | 未提供管理员账号、生产 service role、SQL Editor 或只读 DB 连接；生产注册/login 未产生可用测试登录态 | 尝试注册测试账号后仍停留 `/register`/`/login`；Auth signup API 返回 `504 upstream request timeout` | 由验收负责人提供临时管理员测试账号和只读 SQL 执行通道，或在 Supabase Dashboard 现场执行 Agent 3 SQL 检查清单 |
| A3-002 | P1 | 生产迁移历史仍存在手动执行漂移 | `production-supabase-manual-migration-2026-07-02.md` 明确记录 SQL Editor 手动执行，未写入标准迁移历史 | 查阅生产手动迁移记录 | 不要伪造历史；后续用正式迁移流程或 Supabase migration repair/基线校准方案处理，先保留本记录作为事实源 |
| A3-003 | P1 | 生产 Auth signup 路径返回 504，影响生产创建测试账号和新用户注册验收 | `/auth/v1/signup` 返回 `504 upstream request timeout`；页面注册未显示成功且未跳 workspace | 使用公开 anon key 调用 signup 或页面注册测试邮箱 | 检查 Supabase Auth/SMTP 配置、邮件确认策略、上游超时日志；修复后重测非管理员登录与用户注册 |
| A3-004 | P2 | 公开商品边界未能覆盖有商品场景 | `/products` 返回“暂时没有上架的 AI 应用”；匿名 REST `products` 返回 `[]` | 访问 `/products` 或 anon REST 查询 `products` | 用测试商品完成发布/暂停后复测：published 且未暂停可见，suspended/rejected/draft 不可见，详情页不含交付密钥 |

## 已验证通过项

- `/`：HTTP `200 OK`，Nginx + Next.js 响应。
- `/login`：HTTP `200 OK`，页面含邮箱、密码登录表单。
- `/products`：HTTP `200 OK`，页面含“即买即用的 AI 应用”，当前空状态为“暂时没有上架的 AI 应用”。
- 未登录后台：
  - `/admin` -> `307 /login`
  - `/admin/demands` -> `307 /login`
  - `/admin/developers` -> `307 /login`
  - `/admin/products` -> `307 /login`
  - `/admin/orders` -> `307 /login`
  - `/admin/disputes` -> `307 /login`
  - `/admin/risk` -> `307 /login`
  - `/admin/audit` -> `307 /login`
- 匿名 Supabase REST/RPC：
  - `products`：HTTP `200`，返回 `[]`。
  - `demands`：HTTP `200`，返回 `[]`。
  - `product_purchases`：HTTP `401`，`permission denied`。
  - `product_secrets`：HTTP `401`，`permission denied`。
  - `purchase_product`：HTTP `401`，`permission denied for function purchase_product`。
  - `confirm_product_purchase`：HTTP `401`，`permission denied for function confirm_product_purchase`。
- 文档级 SQL 验证结果：
  - `public.demands` 存在。
  - `public.products` 存在。
  - `public.product_purchases` 存在。
  - `public.product_secrets` 存在。
  - `public.product_status` 存在。
  - `public.purchase_product(uuid)` 存在。
  - `public.confirm_product_purchase(uuid)` 存在。
  - `demands_project_type_known` 包含 `digital_employee`。
  - `service_role` 对 `public.products` 具备 `select/update`。

## 未覆盖项

- 未直接执行生产 SQL 查询 `pg_constraint`、`pg_class`、`pg_type`、`pg_proc`、`pg_policies`、`information_schema.role_table_grants`；原因是缺少生产 SQL 执行权限或只读连接。
- 未登录管理员账号访问后台页面；原因是缺少管理员账号。
- 未审核测试需求、测试开发者、测试产品，未执行产品暂停/恢复、需求暂停/恢复；原因是缺少管理员账号和测试数据创建/清理通道。
- 未检查后台动作后的 `audit_logs` 行；原因同上。
- 未验证已登录非管理员账号访问 `/admin/*`；原因是生产注册/Auth signup 未能产生可登录会话。
- 未验证买家账号不能读取其他买家购买记录；原因是缺少可登录买家账号和测试购买记录。
- 未验证存在商品时 `/products` 只展示 `published` 且未暂停商品；原因是生产当前无公开商品，且本轮不具备管理员动作权限创建/审核测试商品。

## 给 Codex 的建议

1. P0：提供一次性生产管理员测试账号或由验收负责人现场登录，再重跑后台页面和审核动作验证。
2. P0：提供生产只读 SQL 通道，执行对象存在性、RLS、RPC、grant 查询，并把结果追加到本报告或新报告。
3. P1：排查生产 Auth signup `504 upstream request timeout`，否则注册、非管理员访问验证和真实用户入站都会受影响。
4. P1：不要伪造 `supabase_migrations.schema_migrations`；先保留手动迁移记录，后续制定迁移历史校准方案。
5. P1：用测试数据完成一轮生产商品上架 -> 管理员审核 -> 买家购买 -> 查看交付内容 -> 产品暂停/恢复 -> audit log 检查。
6. P2：继续保持 `PAYMENT_PROVIDER=mock`，真实支付、退款、分账、对账仍单独 blocked。
