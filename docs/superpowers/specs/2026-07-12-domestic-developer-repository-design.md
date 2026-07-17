# 国内开发者 Repository 设计

日期：2026-07-12
状态：依据已确认的腾讯云全量国内迁移总体设计执行

## 1. 目标

将开发者公开资料、本人认证资料和开发者认证提交从页面/API 直接调用 Supabase，改为领域 `DeveloperRepository`。同一套领域服务支持 Supabase 过渡实现与原生 PostgreSQL 实现，为后续删除运行时 Supabase 数据访问建立可复用模式。

本批覆盖：

- 公开开发者列表。
- 已审核开发者详情。
- 当前开发者查看本人完整认证资料。
- 用户申请开发者角色。
- 用户提交或重新提交开发者认证资料。
- 上述页面、Server Action 和 API 的 Repository 工厂接入。

本批不覆盖后台审核、账户设置、需求、报价、订单、商品、通知、审计、文件对象或生产切换。

## 2. 方案选择

采用领域 Repository，不建设 Supabase 查询链兼容层，也不复制两套领域服务。

- 兼容层会长期保留 PostgREST 的查询语义，偏离原生 PostgreSQL 目标。
- 复制服务会让权限、校验和状态规则在两个后端漂移。
- 领域 Repository 让页面只依赖业务能力，Supabase 与 PostgreSQL 各自处理存储细节，后续领域可以沿用相同结构。

## 3. 模块边界

`lib/domain/developers/repository.ts` 定义稳定接口、后端工厂和共享结果类型。工厂读取 `DATA_BACKEND`：

- `supabase` 返回 `SupabaseDeveloperRepository`。
- `postgres` 返回 `PostgresDeveloperRepository`。
- 缺失或未知值失败关闭。
- `NODE_ENV=production && DATA_BACKEND=postgres` 继续拒绝，直到全部业务领域、COS、SES 和生产门禁完成。

`lib/domain/developers/repositories/supabase.ts` 封装现有表查询和两个 Actor RPC，保持生产行为不变。

`lib/domain/developers/repositories/postgres.ts` 使用 `getPostgresPool()`、参数化 SQL 和 `withTransaction()`。它不调用 Supabase RPC，也不依赖 Supabase 类型。

`lib/domain/developers/service.ts` 只负责输入解析和调用 Repository。调用方可以注入 Repository 测试；未注入时使用工厂。页面/API 不再创建 Supabase 客户端。

## 4. PostgreSQL 数据规则

读取规则：

- 公开列表只返回 `review_status='approved'`，按 `reviewed_at desc nulls last` 排序，最多 24 条。
- 公开详情只返回指定用户的已审核资料。
- 本人资料按 `user_id` 精确读取，不向其他公开入口暴露联系方式、收款主体或拒绝原因。
- PostgreSQL timestamp 只在结果需要时转换为 ISO 字符串；本批返回类型不包含 timestamp。

申请开发者角色在一个事务内：

1. `select id from profiles where id=$1 and not is_suspended for update`。
2. Actor 不存在或已封禁时抛出 `developer_actor_unavailable`。
3. `developer_profiles` 以 `draft` 幂等插入。
4. `user_roles(developer)` 幂等插入。

提交认证资料在一个事务内：

1. 解析并验证现有 `DeveloperApplicationInput`。
2. 锁定未封禁 Actor Profile；不可用时拒绝。
3. 幂等写入 developer 角色。
4. upsert `developer_profiles`，写入表单字段，将 `starting_price_cents`、`hourly_rate_cents` 清空，状态改为 `pending`，清空 `rejection_reason`。
5. `returning` 完整资料，事务成功后返回。

所有值使用参数，不拼接用户输入。数据库异常经开发者 Repository 错误边界记录操作名、耗时和安全错误码，不记录表单内容、联系方式或收款主体。

## 5. 调用方迁移

以下入口移除 `createClient()` / `createServiceClient()`：

- `app/(marketing)/developers/page.tsx`
- `app/(marketing)/developers/[id]/page.tsx`
- `app/(workspace)/workspace/developer/apply/page.tsx`
- `app/(workspace)/workspace/developer/profile/page.tsx`
- `app/api/developers/apply/route.ts`

入口继续先解析服务端 Actor。Repository 永远不接受浏览器传入的 Actor ID，写操作只使用 `requireRequestActor()` 的结果。

## 6. 测试与退出条件

单元测试必须证明：

- 工厂选择正确后端并对生产 PostgreSQL 失败关闭。
- 领域服务解析输入并只调用 Repository。
- PostgreSQL 查询参数化、公开字段受限、只展示 approved。
- Actor 锁、角色插入和资料 upsert 位于一个事务。
- 事务中任一步失败会回滚。
- 五个入口不再导入或创建 Supabase 客户端。

真实 PostgreSQL 17 集成测试必须覆盖：申请角色幂等、提交后状态 pending、重新提交清除拒绝原因、公开列表不泄露 pending/rejected、本人资料可读取私有审核字段、封禁 Actor 被拒绝。

最终执行 lint、typecheck、全量 Vitest、生产构建及一次性 PostgreSQL 演练。本批完成时，开发者领域入口没有运行时 Supabase 数据访问；生产仍保持 `DATA_BACKEND=supabase`，不得连接生产或启用 PostgreSQL 生产模式。
