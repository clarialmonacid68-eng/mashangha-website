# 国内订单协作 Repository Runbook

日期：2026-07-12

订单参与方读取、留言/附件元数据、交付版本、验收/退回和评价已支持原生 PostgreSQL。文件签名、争议和结算明确不在本批，生产 PostgreSQL 业务门禁保持关闭。

## 安全规则

- 每个父/子读取 SQL 都验证 Actor 是 customer 或 developer。
- 留言、附件元数据、交付和状态历史使用事务。
- 交付只允许未封禁 developer，订单必须未冻结且 in_progress。
- 验收/退回只允许 customer，订单必须 delivered。
- 评价只允许 completed 订单参与方，每位作者一次。
- 通知在数据库事务提交后发送；通知失败不伪造数据库回滚。
- Storage 上传/下载 API 仍等待 COS Provider，不能据此启用 PostgreSQL 生产模式。

## 本地演练

```bash
corepack pnpm run db:domestic:rehearse-orders
```

成功输出：

```text
domestic_order_rehearsal_passed
role=application participant_scope=verified messaging=verified delivery_cycle=verified review_unique=verified
```

演练使用固定 PostgreSQL 17 镜像和应用最小权限账号，从需求/报价创建真实订单，再完成全部协作状态。容器及合成数据自动清理。

## 停止条件

outsider 能读取任何订单子记录、冻结/越权操作成功、交付版本不递增、旧交付仍 current、状态历史缺失、重复评价成功或事务留下部分写入时，必须停止后续迁移。

## 尚未迁移

COS 文件签名、订单争议、支付/退款/分账、后台治理、商品、通知 Repository 和审计仍未完成；生产 Supabase 凭据不得删除。
