# 国内需求与报价 Repository 设计

日期：2026-07-12
状态：依据已确认的腾讯云全量国内迁移总体设计执行

## 1. 目标与范围

将需求市场、客户需求工作台、开发者报价和客户选标从入口直接 Supabase 调用迁移到 `DemandRepository` 与 `QuoteRepository`。Supabase 适配器维持生产行为，原生 PostgreSQL 适配器在非生产国内 Schema 上实现相同行为。

覆盖需求草稿及附件元数据、草稿修改、提交审核、发布/匹配/关闭、客户列表、公开筛选和详情；覆盖创建报价、客户查看报价、开发者报价列表和选标创建订单。对象二进制、后台审核 UI、订单后续履约不在本批。

## 2. 架构

领域服务只解析输入和调用 Repository，不再接收 `SupabaseClient`。每个 Repository 有 Supabase 与 PostgreSQL 两个实现及失败关闭工厂。`DATA_BACKEND=postgres` 仍在 production 被统一门禁拒绝。

需求和报价保持独立接口，但选标事务由 `QuoteRepository.selectForOrder()` 完整拥有，因为它必须同时锁定报价与需求、更新所有报价状态、创建订单并把需求改为 matched。

## 3. 需求规则

- 创建草稿先锁定并验证未封禁客户，再在一个事务写入 demand 与全部附件元数据。
- 修改、提交审核和关闭都必须用服务端 Actor ID 验证 `customer_id`。
- 仅 draft 可修改或提交；仅 published/matched 可关闭。
- 发布和标记 matched 是后台能力，使用明确 Repository 方法，不接受浏览器 Actor。
- 公开列表/详情只返回 published 且未 suspended，最多 24 条。
- 搜索使用参数化 `ILIKE`，关键词转义 `%`、`_` 和 `\`，不拼接 SQL。
- 金额 bigint 在 Repository 边界校验为 JavaScript safe integer；附件只迁移 `storage_path` 等元数据。

## 4. 报价与选标规则

- 创建报价要求 Actor 未封禁且 developer profile 为 approved。
- 锁定目标需求；需求必须 published、未 suspended，且客户不能给自己的需求报价。
- 数据库唯一约束保证同一开发者对同一需求只有一条有效记录；冲突映射为稳定领域错误。
- 选标先验证客户 Actor，再按固定顺序锁定 demand、chosen quote。
- chosen quote 必须 active、未过期，需求必须属于 Actor、published 且未 suspended。
- 同一事务把 chosen 改为 selected、其他 active 改为 rejected、创建 `in_progress` 订单（commission 1000 bps）、需求改为 matched。
- 任何一步失败整体回滚；并发选标只能有一个事务成功。

## 5. 入口与安全

迁移公开需求两页、客户需求列表/报价页、开发者需求/报价页，以及需求创建、报价创建、选标三个 API。入口继续使用 `requireRequestActor()`/角色门禁，且不得导入 Supabase 客户端或直接 `.from()`/`.rpc()`。

日志只记录操作名、耗时、SQL code/constraint，不记录需求内容、报价方案、附件路径或金额。生产继续使用 Supabase，直到其余领域、COS、SES 和联合预演完成。

## 6. 验收

单元测试覆盖服务委托、工厂、参数化筛选、Actor 所有权、事务顺序、回滚和入口源码边界。固定 PostgreSQL 17 集成演练覆盖完整客户草稿到发布、approved 开发者报价、越权/自报价拒绝、并发选标单胜者、订单字段、其余报价 rejected 和需求 matched。最终执行 lint、typecheck、全量测试、生产构建和演练；不连接生产。
