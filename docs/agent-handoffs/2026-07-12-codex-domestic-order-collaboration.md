# 国内订单协作 Repository 交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`

## 结论

订单参与方读取和协作主流程已迁移到 OrderRepository，并在 PostgreSQL 17 应用最小权限账号下完成真实演练。生产、远端数据库、部署、推送和真实资金均未操作。

## 已完成

- 订单/消息/附件/交付/评价读取全部在 SQL 内验证参与方。
- 留言与附件元数据原子写入。
- 交付版本、current 标志、订单状态和状态历史原子更新。
- 客户退回后可再次交付，验收后进入 accepted。
- completed 订单双方评价规则和唯一约束。
- 协作 API 移除直接 Supabase 客户端；详情页结算和 Storage 边界仍明确保留。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_order_rehearsal_passed
role=application participant_scope=verified messaging=verified delivery_cycle=verified review_unique=verified
```

演练得到 1 条附件、2 个 delivery 版本、4 条协作状态历史和 1 条唯一评价；outsider 读取为空。

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：83 个测试文件通过、15 个跳过；389 项测试通过、55 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-orders`：通过。

## 下一步

下一批迁移争议与证据 Repository，然后迁移通知/审计和支付历史；COS Provider 需独立完成，不能混入数据库事务。
