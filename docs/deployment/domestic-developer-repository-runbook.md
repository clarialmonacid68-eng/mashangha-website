# 国内开发者 Repository Runbook

日期：2026-07-12

范围：验证开发者资料和认证申请能够通过原生 PostgreSQL Repository 运行。本文只用于本地或经批准的非生产克隆环境；不得据此启用生产 `DATA_BACKEND=postgres`。

## 1. 已迁移入口

- `/developers`
- `/developers/[id]`
- `/workspace/developer/apply`
- `/workspace/developer/profile`
- `POST /api/developers/apply`

这些入口不再创建 Supabase 客户端。领域服务通过 `DeveloperRepository` 选择 Supabase 过渡实现或 PostgreSQL 实现。

## 2. 固定安全规则

- 写操作的 Actor ID 只来自服务端 `requireRequestActor()`。
- 申请角色和提交资料先锁定未封禁的 `profiles` 行。
- `developer_profiles` 与 `user_roles` 在同一个事务中写入。
- 公开列表和详情只返回 `review_status='approved'`。
- 公开结果不包含联系方式、收款主体、拒绝原因或审核状态。
- SQL 全部参数化；日志不记录资料内容。
- `NODE_ENV=production && DATA_BACKEND=postgres` 固定拒绝并返回 `postgres_business_not_ready_for_production`。

## 3. 一次性演练

```bash
corepack pnpm run db:domestic:rehearse-developers
```

该命令使用固定 digest 的 PostgreSQL 17 镜像，自动完成角色引导、`0001`/`0002` 迁移，并把应用最小权限登录交给集成测试。成功输出必须包含：

```text
domestic_developer_rehearsal_passed
role=application actor_lock=verified idempotency=verified public_boundary=verified suspended_actor=rejected
```

容器在成功或失败路径都会删除。测试身份使用 `example.invalid` 和合成密码 Hash，不包含真实账号或资料。

## 4. 非生产克隆环境

仅在已批准的国内非生产克隆库中设置：

```text
DATA_BACKEND=postgres
DATABASE_URL=<application-role-url>
DATABASE_SSL_MODE=verify-full
DATABASE_CA_CERT=<tencentdb-ca-certificate>
```

数据库 URL 必须属于 `mshcode_app` 组的独立登录，不得使用管理员或迁移账号。验证公开页面、本人资料、首次提交、重复提交和封禁账号拒绝后，立即恢复测试环境配置并清除临时凭据。

## 5. 错误边界

- `developer_actor_unavailable`：Actor 不存在或已封禁，不进行任何角色/资料写入。
- `developer_database_unavailable`：连接或 PostgreSQL 服务不可用。
- `developer_repository_failed`：其他数据库失败，事务回滚。
- `data_backend_required` / `data_backend_invalid`：后端配置缺失或非法。
- `postgres_business_not_ready_for_production`：生产 PostgreSQL 业务切换门禁。

## 6. 尚未迁移

账户设置、后台开发者审核、需求、报价、订单、商品、通知、审计、支付历史和文件对象仍存在 Supabase 运行时访问。因此本批不满足全域 PostgreSQL 生产切换条件，也不得删除生产 Supabase 凭据。
