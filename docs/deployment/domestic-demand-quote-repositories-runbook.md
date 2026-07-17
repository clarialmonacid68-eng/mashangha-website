# 国内需求与报价 Repository Runbook

日期：2026-07-12

范围：验证需求生命周期、报价和选标能够通过原生 PostgreSQL Repository 运行。仅允许本地或经批准的非生产克隆环境；生产 `DATA_BACKEND=postgres` 继续由代码拒绝。

## 已迁移入口

- 公开需求列表与详情。
- 客户需求列表、收到的报价与选标。
- 开发者可报价需求与我的报价。
- 需求创建、报价创建和选标 API。

上述入口不再创建 Supabase 客户端。Supabase 集成/E2E 测试显式使用过渡适配器，不再把客户端传入领域服务。

## 安全规则

- Actor ID 只来自服务端 Session 与角色门禁。
- 草稿和附件元数据在一个事务中写入；对象二进制不属于数据库 Repository。
- 客户修改、提交和关闭必须验证资源所有权及允许状态。
- 公开查询只返回 published、未封禁需求，搜索关键词使用参数化 ILIKE 和单字符转义符。
- 创建报价要求未封禁且 approved 的开发者，并锁定 published 需求。
- 选标按 demand 后 chosen quote 的固定顺序加锁；选择、拒绝其余报价、订单创建和需求 matched 在同一事务。
- 日志不记录描述、方案、附件路径或金额。
- 真实支付保持关闭，订单以 `in_progress` 和 1000 bps 历史平台费规则创建。

## 一次性演练

```bash
corepack pnpm run db:domestic:rehearse-marketplace
```

成功输出必须包含：

```text
domestic_marketplace_rehearsal_passed
role=application demand_flow=verified quote_permissions=verified concurrent_selection=single_winner
```

演练使用固定 digest PostgreSQL 17、迁移账号建 Schema、应用最小权限账号执行业务。它创建纯合成身份和数据，并在结束时删除容器。

## 停止条件

以下任一情况禁止后续生产切换：Actor 越权成功、pending/suspended 需求公开、非 approved 开发者报价成功、两个并发选标都成功、订单数不为一、报价状态不为一 selected/其余 rejected、需求未 matched，或事务失败后存在部分写入。

## 剩余边界

后台审核、订单履约、争议、商品、通知、审计、历史支付、COS 和 SES 仍有 Supabase 或未迁移依赖。本批通过不代表全系统可切换 PostgreSQL，也不得删除生产 Supabase 凭据。
