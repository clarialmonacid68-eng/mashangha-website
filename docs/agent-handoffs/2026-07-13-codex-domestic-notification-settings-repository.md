# 国内通知与设置 Repository 交接

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

站内通知的有效读取和尽力写入已迁移到 `NotificationRepository`。PostgreSQL 17 应用账号演练通过。设置页继续使用国内 Request Actor 和安全 Cookie，旧 Supabase 设置查询已删除。

## 已完成

- 通知 Repository 支持 Supabase 过渡适配器与 PostgreSQL 国内适配器。
- 工作台通知页移除直接 Supabase 服务端客户端。
- 列表按显式接收人过滤、按时间倒序并限制最多 50 条。
- PostgreSQL 写入校验接收人和非空操作者账号。
- `(recipient_id,event_key)` 冲突时返回原通知，不覆盖内容或新增行。
- 系统通知使用空操作者，不使用伪造身份字符串。
- Repository 创建和写入错误均在尽力通知边界内记录，不反向影响已完成业务。
- 生产 PostgreSQL 防误切保护继续保留。
- 无调用方的 Supabase 设置查询模块和测试已删除。
- 设置页角色选择仍只改变工作台 Cookie，不授予新角色。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_notification_rehearsal_passed
role=application recipient_isolation=verified event_deduplication=verified suspended_guard=verified best_effort_boundary=verified payment_routes=closed
```

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：94 个测试文件通过、19 个跳过；427 项测试通过、59 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-notifications`：通过。

## 保留边界

- 不提供通知已读、删除、偏好设置、队列或 Outbox。
- 腾讯云 SES 真实邮件投递仍属于后续独立批次。
- 通用后台治理、后台审计查询和用户风控仍需迁移。
- COS、国内生产环境配置和全站切换预演尚未执行。
- 付款、退款和分账执行入口继续关闭。

## 下一步

下一批迁移通用后台治理与审计 Repository；随后独立完成 COS、SES 和全站切换预演。生产切换必须在已批准的 6 至 12 小时维护窗口内另行执行。
