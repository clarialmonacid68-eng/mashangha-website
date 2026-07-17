# 国内财务 Repository 本地演练手册

日期：2026-07-13

## 用途

验证国内 PostgreSQL 应用账号能够执行无平台结算完成和历史模拟退款，同时保持公众付款入口关闭。

本手册仅使用本地一次性 Docker 数据库，不连接生产、远端数据库、微信支付或真实资金渠道。

## 前置条件

- Docker Desktop 可用。
- 项目依赖已安装。
- 本机可拉取仓库锁定摘要的 PostgreSQL 17 Alpine 镜像。

## 执行

```bash
pnpm run db:domestic:rehearse-finance
```

脚本自动创建随机命名容器和随机本地端口，创建迁移/应用账号，应用国内迁移，仅使用应用账号运行财务集成测试，并在成功或失败时删除容器。

## 成功输出

```text
domestic_financial_rehearsal_passed
role=application completion_atomicity=verified provider_boundary=verified refund_atomicity=verified share_guard=verified payment_routes=closed
```

## 核心事务边界

历史退款严格分为：

1. 准备事务：校验管理员、订单、成功支付和分账状态，创建/恢复退款单并把订单置为 `refunding`。
2. Provider 调用：数据库事务已经提交，不持有行锁。
3. 结果事务：原子更新退款、订单、状态历史和审计日志。

Provider 失败时订单返回 `refund_review`，允许管理员明确重试。

## 安全保护

- 测试连接只允许 `localhost`、`127.0.0.1` 或 `::1`。
- 数据库名必须为 `mshcode_domestic_financial_test`。
- URL 不允许查询参数。
- `/api/orders/[id]/pay` 和 `/api/payments/mock/confirm` 必须继续返回 HTTP `410`。
- 不创建真实支付或分账，不执行微信退款。
- 不包含生产确认参数或部署步骤。

失败时保留命令输出并检查事务断言，不得换用生产数据库复现。
