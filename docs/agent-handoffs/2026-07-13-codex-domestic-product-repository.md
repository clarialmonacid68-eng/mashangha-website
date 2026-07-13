# 国内商品 Repository 交接

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

公开商品、开发者商品提交与管理、买家线下购买意向和后台商品治理已迁移到 `ProductRepository`。PostgreSQL 17 应用账号演练通过。交付密钥、购买确认、平台付款和自动交付继续保持隔离或关闭。

## 已完成

- 公开列表和详情只返回明确列出的安全字段，并要求商品已发布且未暂停。
- 已审核开发者可在一个事务内创建商品、保存交付密钥并进入待审核状态。
- 开发者、买家和管理员查询都按当前操作者限定数据范围。
- 管理员审核、暂停和恢复均校验权限、锁定商品并写入审计日志。
- 购买动作只创建 `pending_payment` 线下意向，不创建付款记录。
- 买家不能购买自己的商品，也不能购买暂停或未发布商品。
- 公开和后台运行入口不读取 `product_secrets` 或 `delivered_payload`。
- 买家只能读取自己历史订单中已有的交付快照；新意向不写入交付内容。
- 五个商品运行入口已移除直接 Supabase 服务端客户端调用。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_product_rehearsal_passed
role=application submission_atomicity=verified secret_isolation=verified moderation_audit=verified purchase_intent=verified suspension=verified payment_routes=closed
```

## 全量验证

- `DATA_BACKEND=supabase pnpm lint`：通过。
- `DATA_BACKEND=supabase pnpm typecheck`：通过。
- `DATA_BACKEND=supabase pnpm test`：92 个测试文件通过、18 个跳过；422 项测试通过、58 项跳过。
- `DATA_BACKEND=supabase pnpm build`：通过，生成 45 个页面。
- `pnpm run db:domestic:rehearse-products`：通过。

## 保留边界

- 不调用商品购买确认，不自动读取或交付 `product_secrets`。
- 不创建新的付款、退款或分账记录，付款 API 继续返回 HTTP `410`。
- 通知、设置和通用后台治理仍需迁移到国内 Repository。
- COS、SES、国内生产环境配置和全站切换预演仍未执行。
- 真实资金能力必须等待微信支付商户准入，并另行审批。

## 下一步

下一批迁移通知与设置 Repository；随后处理通用后台治理，再独立完成 COS、SES 和全站切换预演。生产切换必须在已批准的 6 至 12 小时维护窗口内另行执行。
