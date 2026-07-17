# 国内通知 Repository 本地演练手册

日期：2026-07-13

## 用途

验证国内 PostgreSQL 应用账号能够幂等创建站内通知，并严格按接收人读取，同时保持通知失败不影响主业务和资金入口关闭。

本手册仅使用本地一次性 Docker 数据库，不连接生产、远端数据库、邮件供应商或真实资金渠道。

## 前置条件

- Docker Desktop 可用。
- 项目依赖已安装。
- 本机可拉取仓库锁定摘要的 PostgreSQL 17 Alpine 镜像。

## 执行

```bash
pnpm run db:domestic:rehearse-notifications
```

脚本自动创建随机命名容器和随机本地端口，创建迁移/应用账号，应用国内迁移，仅使用应用账号运行通知集成测试，并在成功或失败时删除容器。

## 成功输出

```text
domestic_notification_rehearsal_passed
role=application recipient_isolation=verified event_deduplication=verified suspended_guard=verified best_effort_boundary=verified payment_routes=closed
```

## 验证边界

- 相同接收人和事件键重复提交只保留一条通知，并返回原通知 ID。
- 每个接收人只能读取自己的通知，列表最多返回 50 条。
- 不存在或已封禁的接收人不能生成通知。
- 有业务操作者时校验有效账号；系统通知使用空操作者。
- 通知正文和元数据不写入安全日志。
- 通知写入或 Repository 创建失败只记录 `notification.create_failed`，不撤销已成功的主业务操作。
- 演练不得创建付款、退款或分账记录。

## 安全保护

- 测试连接只允许 `localhost`、`127.0.0.1` 或 `::1`。
- 数据库名必须为 `mshcode_domestic_notification_test`。
- URL 不允许查询参数。
- 付款和模拟确认 API 必须继续返回 HTTP `410`。
- 不发送真实邮件，不启用腾讯云 SES。
- 不包含生产确认参数、后端切换或部署步骤。

失败时保留命令输出并检查接收人隔离与幂等断言，不得换用生产数据库复现。
