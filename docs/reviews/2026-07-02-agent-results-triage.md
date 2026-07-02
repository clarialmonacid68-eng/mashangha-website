# 三 Agent 结果核对与修复排序

日期：2026-07-02  
分支：`codex/boundary-merge-smoke`  
依据：`docs/reviews/2026-07-01-marketplace-platform-audit.md`、当前代码、当前迁移文件、当前测试覆盖、2026-07-02 生产 Supabase SQL Editor 执行结果。

## 结论摘要

三组反馈的大方向是对的：先把会阻断真实业务的数据库/迁移问题排在前面，再处理测试覆盖、文档、生产烟测和真实支付。但其中多条反馈已经被后续提交或生产操作修复，不能再按 2026-07-01 报告原样执行。

当前排序如下：

| 优先级 | 事项 | 判断 | 当前处理 |
| --- | --- | --- | --- |
| P0 | `digital_employee` 数据库约束缺失 | 曾是真问题，当前已修复 | 本地已有 `202607010001_allow_digital_employee_demands.sql`；生产库已通过 SQL Editor 执行并验证约束包含 `digital_employee` |
| P0 | 生产缺少产品市场表/RPC/权限 | 曾是真问题，当前已修复 | 生产库已补 `products`、`product_purchases`、`product_secrets`、`product_status`、RPC 与 `service_role` 权限 |
| P1 | 本地/生产迁移历史漂移 | 仍是真风险 | 生产项目无法通过 `supabase_migrations.schema_migrations` 记录本次手动 SQL；需保留人工迁移记录，并择机用正式迁移流程校准 |
| P1 | README 仍是旧静态原型 | 旧报告已过期 | 当前 README 已更新为 Next.js + Supabase + 腾讯云，但待办项需要同步最新生产迁移状态 |
| P1 | E2E 未覆盖数字员工和产品市场 | 旧报告已过期 | 当前已覆盖 `/digital-employees`、`/products`、数字员工写库、产品购买 UI 闭环 |
| P1 | 产品市场缺表容错会掩盖迁移问题 | 部分真实，已缓解 | 当前会返回空列表并写 `products.optional_marketplace_schema_missing` 错误日志；仍建议生产健康检查直接查表/RPC |
| P2 | 部署 runbook 状态陈旧 | 仍需修 | 需要把“待执行迁移”改成“已手动执行并验证”，保留邮箱/手机号/真实支付/监控待办 |
| P2 | 真实资金能力未完成 | 真问题，但不是当前代码缺陷 | 继续保持 `PAYMENT_PROVIDER=mock`，真实微信支付、退款、分账、对账单独立项 |

## 真问题

1. **迁移历史/生产记录仍需补齐**
   - 生产库结构已经补齐，但这次是 SQL Editor 手动执行，且生产项目迁移历史表不可用/不可访问。
   - 需要用文档记录执行内容、验证结果和后续校准要求。

2. **部署文档仍有旧待办**
   - `docs/deployment/tencent-cloud-preflight.md` 仍把 `202607010001` 和 `202607010002` 写成待执行。
   - README 的“已知待办”也仍提示至少执行这两个迁移。

3. **生产业务 smoke 仍需要继续**
   - HEAD/页面可达和本地 E2E 不等于生产真实业务闭环。
   - 下一步仍应在生产域名验证数字员工需求、产品上架审核购买、文件上传/下载、通知、后台动作。

4. **真实资金仍 blocked**
   - 当前只能以 mock payment 试运行。
   - 不能对外宣称真实资金托管、担保交易、自动分账或真实退款。

## 误报或已过期项

1. **README 仍是旧静态原型**
   - 当前 `README.md` 已描述 Next.js 16、Supabase、腾讯云、mock payment 和生产域名。
   - 该结论来自旧快照。

2. **E2E 没有覆盖 `/digital-employees`、`/products`、产品购买**
   - 当前 `tests/e2e/public-pages.spec.ts` 已覆盖 `/digital-employees` 和 `/products`。
   - 当前 `tests/e2e/customer-flow.spec.ts` 已覆盖 `digital_employee` 写库发布。
   - 当前 `tests/e2e/product-flow.spec.ts` 已补产品上架、后台审核、购买、确认模拟付款、查看交付内容的 UI 闭环。

3. **产品缺表完全静默**
   - 当前 `lib/domain/products/service.ts` 对缺少产品市场表会降级为空列表，但同时写 `products.optional_marketplace_schema_missing` 错误日志。
   - 仍建议生产健康检查直接验证表/RPC，不只依赖页面空状态。

## 建议修复顺序

1. 记录 2026-07-02 生产 Supabase 手动迁移事实与验证结果。
2. 更新 README 和腾讯云 preflight，把迁移状态从“待执行”改成“已执行，迁移历史需后续校准”。
3. 验证并提交当前未提交的产品购买 UI E2E 改动。
4. 用户确认后，再执行本地 `supabase db reset`，验证从零迁移链和本地迁移历史。
5. 继续生产业务 smoke test。
6. 真实支付保持独立 blocked 阶段。
