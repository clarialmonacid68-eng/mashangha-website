# 国内商品 Repository 本地演练手册

日期：2026-07-13

## 用途

验证国内 PostgreSQL 应用账号能够执行商品提交、后台审核、上下架治理和线下购买意向，同时隔离交付密钥并保持公众付款入口关闭。

本手册仅使用本地一次性 Docker 数据库，不连接生产、远端数据库或真实资金渠道。

## 前置条件

- Docker Desktop 可用。
- 项目依赖已安装。
- 本机可拉取仓库锁定摘要的 PostgreSQL 17 Alpine 镜像。

## 执行

```bash
pnpm run db:domestic:rehearse-products
```

脚本自动创建随机命名容器和随机本地端口，创建迁移/应用账号，应用国内迁移，仅使用应用账号运行商品集成测试，并在成功或失败时删除容器。

## 成功输出

```text
domestic_product_rehearsal_passed
role=application submission_atomicity=verified secret_isolation=verified moderation_audit=verified purchase_intent=verified suspension=verified payment_routes=closed
```

## 验证边界

- 未审核开发者不能提交商品。
- 商品、交付密钥和待审核状态在同一事务内写入。
- 公开和后台查询不读取 `product_secrets` 或购买交付快照。
- 新购买记录只表示线下购买意向，不创建付款记录。
- 新购买记录的 `delivered_payload` 必须为空。
- 审核、暂停和恢复都要求有效管理员，并写入审计日志。
- 暂停商品不可公开访问，也不可创建购买意向。

## 安全保护

- 测试连接只允许 `localhost`、`127.0.0.1` 或 `::1`。
- 数据库名必须为 `mshcode_domestic_product_test`。
- URL 不允许查询参数。
- `/api/orders/[id]/pay` 和 `/api/payments/mock/confirm` 必须继续返回 HTTP `410`。
- 不确认商品购买，不填充新交付内容，不执行真实支付。
- 不包含生产确认参数、后端切换或部署步骤。

失败时保留命令输出并检查事务和隔离断言，不得换用生产数据库复现。
