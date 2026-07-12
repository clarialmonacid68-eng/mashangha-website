# 国内争议 Repository 交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`

## 结论

争议开启、参与方详情与证据元数据读取、后台列表和三类裁决已迁移到 `DisputeRepository`。PostgreSQL 17 应用账号下的真实演练已通过。生产、远端数据库、部署、推送、COS 文件和支付渠道均未操作。

## 已完成

- 参与方详情和证据读取在单条 SQL 内验证订单参与关系。
- 后台列表和裁决在 SQL 内验证未停用管理员角色。
- 发起争议原子更新争议、订单和状态历史。
- 继续履约、验收结算、全额退款原子更新订单、争议、状态历史和审计日志。
- 通知与业务日志只在 Repository 成功后执行。
- 三个运行入口移除直接 Supabase 客户端。
- Supabase 测试场景显式使用过渡适配器。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_dispute_rehearsal_passed
role=application participant_scope=verified evidence_scope=verified ruling_atomicity=verified audit=verified
```

演练验证外部用户无法读取争议或证据，非管理员无法读取后台列表；管理员退款裁决后订单为 `refund_review`、争议为 `resolved_refund`，状态历史与审计记录一致，第二次裁决被拒绝。

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：86 个测试文件通过、16 个跳过；399 项测试通过、56 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-disputes`：通过。

## 保留边界

- `dispute_evidence` 只迁移元数据读取；文件字节和签名仍属于 COS Provider。
- `refund_review` 只表示平台裁决结果，不代表支付渠道已执行退款。
- 通知存储和通用审计查询尚未整体迁移。

## 下一步

下一批迁移支付、退款和分账 Repository；随后迁移通知与通用审计读取。COS Provider 继续独立实施，不能混入数据库事务。
