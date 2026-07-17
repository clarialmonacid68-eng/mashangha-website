# 国内后台治理与审计 Repository 交接

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

后台用户、风控与审计已迁移到 `AdminRepository`；需求、开发者和订单治理已迁移到各自领域 Repository。7 个原有后台直连 Supabase 页面已全部收口，PostgreSQL 17 应用账号真实演练通过。

## 已完成

- `AdminRepository` 提供用户列表/详情、关联需求/订单、审计、封禁用户、异常支付核对和通用审计写入。
- `DemandRepository` 提供后台列表、审核和暂停/恢复。
- `DeveloperRepository` 提供后台列表和审核。
- `OrderRepository` 提供后台列表和冻结/解冻。
- PostgreSQL 写操作显式验证管理员，锁定管理员与目标记录，并在同一事务写入审计。
- 用户自封禁和最后可用管理员保护已实现并通过真实数据库验证。
- 支付人工核对仅允许失败/关闭支付，且只写审计。
- 开发者审核备注通过 `AdminRepository.listAuditLogs()` 获取。
- 产品、争议和财务 Repository 继续保持权威边界；退款流程未迁入通用后台模块。
- `app/admin` 已无直接 Supabase 客户端、包导入、`.from()` 或 `.rpc()`。
- 无调用方的旧通用后台 Supabase 查询和治理函数已删除。
- 生产 PostgreSQL 防误切保护继续保留。

## 提交

- `aafa336f docs(db): design admin governance repository`
- `ced273d6 docs(db): plan admin governance repository`
- `66655cda refactor(admin): extract governance repository`
- `09bc8529 feat(admin): add PostgreSQL governance core`
- `52eb5c01 feat(admin): migrate domain governance`
- `dfb9e5c6 refactor(admin): switch remaining runtime`

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_admin_rehearsal_passed
role=application admin_guards=verified governance_atomicity=verified audit_trail=verified payment_review=audit_only payment_routes=closed
```

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=postgres pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：100 个测试文件通过、20 个跳过；439 项测试通过、60 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-admin`：通过。
- `git diff --check`：通过。

## 保留边界

- 本批次没有连接生产、切换后端、部署、推送或合并。
- Supabase 适配器仍作为过渡回退路径保留，尚未从依赖中移除。
- 腾讯云 COS 文件存储与对象迁移仍需独立完成。
- 腾讯云 SES 真实邮件投递与烟雾测试仍需独立完成。
- 国内生产环境配置汇总、全站切换预演和最终验收尚未执行。
- 付款、模拟确认和真实资金执行入口继续关闭。

## 下一步

继续完成 COS 与 SES 独立批次，然后汇总生产切换包。在已批准的 6 至 12 小时维护窗口内，生产数据迁移、后端切换和验收必须获得单独明确授权后执行。
