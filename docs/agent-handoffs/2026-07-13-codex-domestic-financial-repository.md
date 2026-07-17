# 国内财务 Repository 交接

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

当前有效的无平台结算完成和历史模拟退款已迁移到 `FinancialRepository`。PostgreSQL 17 应用账号演练通过。公众付款、模拟确认、真实微信支付、真实退款和真实分账均保持关闭。

## 已完成

- 客户确认完成在一个事务内更新订单与状态历史。
- 历史退款采用准备事务、Provider 调用、结果事务三阶段。
- Provider 调用期间不持有数据库事务或行锁。
- 管理员、客户、订单、成功支付和分账状态在 SQL 内校验。
- 已成功分账订单禁止普通退款。
- 成功/失败退款原子更新退款单、订单、状态历史和审计日志。
- 失败退款返回 `refund_review`，支持明确重试。
- 重复准备和相同结果最终落库具备幂等保护。
- 订单详情完成动作移除直接 Supabase 客户端。
- 后台退款动作移除具体数据库客户端参数。
- 付款及模拟确认 API 继续返回 HTTP `410`。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_financial_rehearsal_passed
role=application completion_atomicity=verified provider_boundary=verified refund_atomicity=verified share_guard=verified payment_routes=closed
```

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：89 个测试文件通过、17 个跳过；415 项测试通过、57 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-finance`：通过。

## 保留边界

- 新订单不创建平台支付记录。
- `profit_shares` 只作为退款拦截条件读取，不创建新分账。
- 后台订单列表、冻结治理和通用风控仍属于后续 Admin Repository 批次。
- 商品、通知、设置、通用审计、COS 和 SES 仍需继续完成国内迁移与验收。
- 微信支付商户准入完成前，真实资金功能继续 blocked。

## 下一步

下一批迁移商品 Repository，覆盖公开商品、开发者商品管理和后台审核；随后处理通知/设置与后台治理，再独立完成 COS、SES 和全站切换预演。
