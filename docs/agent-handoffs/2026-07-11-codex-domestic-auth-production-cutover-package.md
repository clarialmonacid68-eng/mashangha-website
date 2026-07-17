# 国内认证生产切换包本地验收

日期：2026-07-11
分支：`codex/domestic-auth-production-cutover`

## 结论

生产切换包已在一次性 PostgreSQL 17 环境完成本地演练。前向外键切换和回滚均可重复执行，已有 UUID、profile 和角色计数保持不变；切换后国内注册事务能够原子创建 identity/profile/customer role/token；存在国内独有账号时，回滚会按设计拒绝执行。

本轮没有连接或修改生产数据库，没有部署应用，也没有接入真实资金。

## 交付物

- `supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql`
- `docs/deployment/generated/domestic-auth-cutover-rollback.sql`
- `docs/deployment/domestic-auth-production-cutover-checklist.md`
- `tests/unit/auth/domestic-auth-production-cutover.test.ts`
- `docs/superpowers/plans/2026-07-11-domestic-auth-production-cutover.md`

## TDD 证据

首次运行：

```bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-production-cutover.test.ts
```

结果：3 项失败。失败原因是前向迁移不存在，且旧回滚脚本缺少锁和切换前外键目标检查。

实现后运行：

```bash
corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts
```

结果：2 个文件、9 项测试通过。

## 一次性 PostgreSQL 演练

环境：本机 Docker `postgres:17-alpine`，独立测试数据库，无生产连接串或生产凭据。

执行顺序：

1. 创建 `anon`、`authenticated`、`service_role` 测试角色。
2. 执行 `domestic-auth-local-fixture.sql`。
3. 执行 `202607110001_domestic_auth_supabase_bootstrap.sql`。
4. 执行两次 `202607110003_domestic_auth_profiles_cutover.sql`。
5. 在事务中调用 `create_domestic_identity_with_customer_role(...)` 并回滚测试数据。
6. 执行两次 `domestic-auth-cutover-rollback.sql`。
7. 再次切换并持久创建一个合成的国内独有账号，确认回滚失败。
8. 删除一次性合成账号后恢复回滚状态。

### 切换前

```text
auth.users=1
profiles=1
user_roles=1
auth_identities=1
profiles_id_fkey=auth.users
```

### 连续切换两次后

```text
auth.users=1
profiles=1
user_roles=1
auth_identities=1
profiles_id_fkey=auth_identities
```

注册事务验证：

- identity：1
- profile：1
- customer role：1
- 未消费邮箱验证 token：1
- 事务最终回滚，基线计数未改变

### 连续回滚两次后

```text
auth.users=1
profiles=1
user_roles=1
auth_identities=1
auth_email_tokens=0
auth_sessions=0
profiles_id_fkey=auth.users
三个国内 Auth 表仍存在
```

### 回滚保护

切换后持久创建一个没有 `auth.users` 映射的合成国内账号，再执行回滚：

```text
exit=3
ERROR: profiles_without_auth_users:1
```

说明回滚不会把国内独有用户变成孤儿或静默丢失。

## 安全性质

- 前向和回滚均使用显式事务。
- 修改前锁定 `public.profiles`。
- 未知外键类型或目标会中止。
- profile/identity UUID 不完整会中止。
- 非小写、未 trim 或重复邮箱会中止。
- 只改 `profiles_id_fkey`，业务表继续引用 `profiles(id)`。
- 不删除 `auth.users`、国内 Auth 表、profiles、roles 或业务数据。
- 不包含数据库连接串、密钥、邮箱凭据、密码、raw token 或 raw Session。

## 尚未执行

- 未连接生产。
- 未在生产执行 Actor RPC。
- 未在生产切换 `profiles_id_fkey`。
- 未部署国内会话应用。
- 未完成 QQ/163/企业邮箱的生产验证和找回密码邮件 smoke。

以上动作必须按 `docs/deployment/domestic-auth-production-cutover-checklist.md` 在独立变更窗口执行，并在执行前重新获得生产写入确认。

## 独立审查与修复

独立 PostgreSQL/security 审查发现并复现了五项重要问题：外键定义校验不足、首次新注册会关闭自动回滚边界、权限回查不完整、迁移锁顺序可能与注册死锁，以及移除 `auth.users` 后无法幂等重跑。

修复后新增真实 PostgreSQL 集成测试，覆盖：

- 拒绝其他名称的 `profiles.id` 竞争外键；
- 拒绝同名但绑定错误列的 `profiles_id_fkey`；
- 精确校验本列、父列、目标表、`ON DELETE CASCADE` 和已验证状态；
- 已切换且 `auth.users` 不存在时仍可幂等重跑；
- 按 `auth_identities -> profiles` 顺序锁表，并发注册不再出现 `40P01`；
- 正向和回滚连续执行两次后都保留唯一、精确的外键定义。

生产清单同步增加：停止 PM2/排空写事务、Auth 表 RLS/ACL 回查、Actor RPC 完整签名/权限回查，以及阶段 6A/6B 的明确不可自动回滚分界点。

修复后运行：

```bash
CUTOVER_TEST_DATABASE_URL=<loopback-test-url> \
  corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/integration/auth/production-cutover.test.ts
```

结果：2 个文件、8 项测试通过。测试连接安全门只接受 loopback 主机、无查询参数且数据库名精确为 `mshcode_cutover_test`；报告不保存实际测试连接串。

第二次独立复核又发现清单中的两个 Actor RPC 名称与迁移不一致，以及 Auth 表 ACL 查询没有覆盖角色继承和 RLS policy。清单现已使用迁移中实际存在的 12 个 Actor RPC 名称，要求结果精确为 12 行；表权限回查改为 `has_table_privilege` 检测继承权限，并要求三个 Auth 表的 RLS policy 数为 0。静态守卫会阻止旧错误名称和不完整权限查询再次出现。

## 最终验证

- 真实 PostgreSQL 17：2 个文件、10 项测试通过。
- `DATA_BACKEND=supabase corepack pnpm lint`：通过。
- `DATA_BACKEND=supabase corepack pnpm typecheck`：通过。
- 全量 Vitest：66 个文件通过、10 个跳过；293 项通过、39 项跳过。
- `DATA_BACKEND=supabase corepack pnpm build`：通过，生成 45 个路由页面；仅有既有多 lockfile workspace-root 提示。
- 最终独立复核：无剩余 Critical 或 Important 问题。

残余风险为生产操作风险：执行人必须逐项核对清单中的计数、函数签名、ACL/RLS 结果，并严格遵守阶段 6B 的不可自动回滚分界点。
