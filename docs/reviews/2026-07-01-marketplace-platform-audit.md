# 码上好交易平台工程审核报告

审核日期：2026-07-01  
审核分支：`codex/boundary-merge-smoke`  
审核提交：`e04c704e2acfad33c2f9d0d2e4554cd626dc5ab0`  
审核范围：当前干净工作区、从 `f6927a0` 到当前 HEAD 的边界清理/产品市场/数字员工/部署材料/测试修复，以及公网连通性抽查  
审核方法：代码差异审查、关键实现阅读、数据库约束查询、迁移历史查询、静态检查、单元/集成测试、Playwright E2E、公网页面 HEAD 检查、敏感信息扫描

## 1. 审核结论

工程师这轮工作相比 2026-06-25 审核有实质进展：

- 工作区已经收敛为干净状态，相关改动已提交到 `codex/boundary-merge-smoke`。
- 默认 `pnpm verify` 已恢复绿色，ESLint/Vitest 不再被 `.worktrees/` 和 `.pnpm-store/` 污染。
- 完整 Supabase 环境下 `pnpm test` 通过：33 个测试文件、146 个测试全部通过。
- 默认 Playwright E2E 通过：19/19，通过了注册、登录、后台、主交易 UI 闭环、服务层交易流和安全检查。
- `app/**` 中未再发现直接 `.from()` / `.rpc()`，页面与数据访问边界清理方向正确。
- 生产域名 `https://www.mshcode.com` 当前已可访问，`/digital-employees`、`/products`、`/sitemap.xml` 均返回 200。
- 新增 AI 应用市场、产品上架/购买/交付密钥快照等能力，代码和测试覆盖有明显扩展。

但不能诚信地给出“完整正确、可正式上线运营”的结论。当前仍有几个阻断或高风险问题：

- `digital_employee` 仍只存在于应用层和页面选项，数据库约束 `demands_project_type_known` 没有包含该值；用户提交数字员工需求会被数据库拒绝。
- 本地数据库 schema 与迁移历史漂移：`products/product_purchases/product_secrets` 表存在，但 `supabase_migrations.schema_migrations` 只记录到 `202606170006`，没有记录 `202606170007_products`。
- `pnpm exec supabase db reset` 当前无法运行，错误为本机 Supabase CLI profile 空文件导致 `failed to read profile`；因此本次不能证明“从零迁移可重建”。
- README 仍是旧静态原型/Vercel 指南，与当前 Next.js + Supabase + 腾讯云部署事实严重不符。
- 公开页 E2E 没有覆盖 `/digital-employees`、`/products`，主 UI E2E 也没有覆盖 `digital_employee` 类型或产品购买链路。
- 真实微信支付、真实退款、真实分账、对账和生产运维闭环仍未完成；当前仍只能按 mock payment 阶段对外表述。

综合判断：

| 范围 | 审核判断 |
|---|---|
| 本地构建/默认测试门禁 | 通过 |
| Supabase 环境下单元/集成测试 | 通过 |
| Playwright 默认 E2E | 通过 |
| 页面/数据访问边界清理 | 基本通过 |
| 数字员工需求入口 | 不完整，数据库约束阻断 |
| 产品市场 | 代码与测试有基础，但迁移历史漂移、E2E 覆盖不足 |
| 生产域名静态访问 | 基础可达 |
| 生产业务验收 | 证据不足 |
| 真实资金上线 | 不通过，禁止对外开放真实收款 |

## 2. Fresh Verification Evidence

以下均为本次审核重新执行，不引用旧报告结论。

| 验证项 | 结果 | 结论 |
|---|---:|---|
| `git status --short` | 初始为空 | 工作区已收敛；验证后 `next-env.d.ts` 曾被 Next 自动改动，已还原 |
| `git rev-parse HEAD` | `e04c704e2acfad33c2f9d0d2e4554cd626dc5ab0` | 当前审核提交明确 |
| `pnpm verify` | exit 0 | lint、typecheck、默认 Vitest、Next build 全部通过 |
| 默认 Vitest | 25 files passed，8 skipped；113 passed，33 skipped | 无 Supabase env 时数据库集成测试仍跳过 |
| Next build | 42 个路由/页面构建完成 | 包含 `/digital-employees`、`/products`、`/workspace/purchases`、`/admin/products` |
| `pnpm test` with Supabase env | exit 0；33 files passed，146 tests passed | 本地 Supabase API 可连接时完整单元/集成测试通过 |
| `pnpm test:e2e` with Supabase env | exit 0；19 passed | 默认 Playwright E2E 通过 |
| `pnpm exec supabase db reset` | exit 1 | CLI 读取 `/Users/yangchao/.supabase/profile` 失败，profile 文件为空 |
| Docker 查询迁移历史 | 17 rows，最后 `202606170006_storage_order_files` | 未记录 `202606170007_products` |
| Docker 查询产品表 | `products/product_purchases/product_secrets` 均存在 | 本地 schema 与迁移历史不一致 |
| Docker 查询需求类型约束 | 不包含 `digital_employee` | 数字员工类型不能落库 |
| `rg "\.(from\|rpc)\(" app` | 无命中 | 页面层直接 Supabase 数据访问清理有效 |
| 敏感信息扫描 | 未发现真实生产 service role/private key | 模板/测试引用为占位或代码变量名 |
| `curl -I https://www.mshcode.com` | HTTP 200，Nginx + Next.js | 生产域名 HTTPS 基础可达 |
| `curl -I http://www.mshcode.com` | HTTP 301 -> HTTPS | HTTP 到 HTTPS 跳转可达 |
| `curl -I http://82.157.139.80` | HTTP 404 | IP 根路径当前不再返回站点首页 |
| `curl -I /digital-employees` | HTTP 200 | 新数字员工页公网可达 |
| `curl -I /products` | HTTP 200 | 产品页公网可达 |
| `curl -I /sitemap.xml` | HTTP 200 | sitemap 公网可达 |

说明：一次集成测试曾因我手动填错 service role JWT 而失败，该结果不作为工程结论；使用正确本地 key 后完整通过。

## 3. 已完成工作核验

### 3.1 边界清理

当前 `app/**` 已不直接调用 Supabase `.from()` / `.rpc()`，页面层主要调用 `lib/domain/**` 与 query/form helper。新增的 `lib/domain/*/queries.ts`、`form.ts` 和相关单元测试覆盖了开发者、需求、订单、通知、设置、后台列表等边界迁移。这个方向是正确的，也降低了页面组件直接承载数据权限逻辑的风险。

### 3.2 测试与构建门禁

`eslint.config.mjs` 与 `vitest.config.ts` 已显式排除 `.worktrees/**`、`.pnpm-store/**`、`playwright-report/**`、`test-results/**` 等目录。之前默认验证被本地目录污染的问题已经解决。当前：

- `pnpm verify` 通过。
- Supabase env 下 `pnpm test` 通过 146 项。
- Playwright 默认 19 项通过。

这是本轮最重要的正向进展。

### 3.3 AI 应用市场

新增能力包括：

- `products`、`product_secrets`、`product_purchases` 设计与 migration 文件。
- 开发者产品上架页面 `/workspace/developer/products`。
- 公共产品市场 `/products` 与产品详情。
- 买家购买记录 `/workspace/purchases`。
- 后台产品审核 `/admin/products`。
- `purchase_product` 和 `confirm_product_purchase` RPC，购买确认时将卖家密钥快照到购买记录。
- 多组 `tests/unit/products/service.test.ts` 和相关 query/service 测试。

代码方向基本合理：公开商品与私密交付内容分表存放，购买交付走 security definer RPC，而不是公开查询直接暴露密钥。

### 3.4 生产域名访问

`https://www.mshcode.com`、`/digital-employees`、`/products`、`/sitemap.xml` 当前都返回 200，HTTP 域名会跳转 HTTPS。相较旧报告“域名无法解析”的状态，公网访问已明显推进。

需要注意：HEAD 200 只能证明页面基础可达，不能证明生产 Supabase Auth、登录、发布需求、产品购买、后台审核、文件下载、支付回调等业务链路已经在生产环境完成验收。

## 4. Findings

### P0-1：`digital_employee` 仍未进入数据库约束，数字员工需求提交会失败

**证据**

- `lib/domain/demands/schema.ts` 允许 `digital_employee`。
- `/digital-employees` 和需求创建页都会把该类型作为入口/选项。
- 数据库约束仍为：

```sql
CHECK ((project_type = ANY (ARRAY[
  'ai_app'::text,
  'mini_program'::text,
  'website'::text,
  'automation'::text,
  'other'::text
])))
```

**影响**

用户从“定制数字员工”入口提交需求时，应用层校验通过，但数据库 insert/update 会失败。该功能不能算完整正确。

**建议**

新增 migration 修改 `demands_project_type_known`，加入 `digital_employee`；同时在 `tests/integration/demands/lifecycle.test.ts` 或等价测试中增加 `projectType: "digital_employee"` 的真实写库用例。生产库也必须同步约束。

### P1-1：本地数据库 schema 与迁移历史漂移

**证据**

- `supabase/migrations/202606170007_products.sql` 已存在。
- 本地数据库 `products/product_purchases/product_secrets` 表也存在。
- 但 `supabase_migrations.schema_migrations` 只记录 17 条，到 `202606170006_storage_order_files` 为止，没有 `202606170007_products`。
- `pnpm exec supabase db reset` 当前又无法运行，无法用标准 reset 证明迁移链完整。

**影响**

这意味着本地数据库状态可能来自手工 SQL、旧运行残留或非标准迁移应用。CI、生产、换机和灾备重建可能出现“迁移文件存在但历史不一致”的问题；后续 `db push/reset` 的行为也不可靠。

**建议**

修复本机 Supabase CLI profile 后执行 `pnpm exec supabase db reset`，确认从空库可以应用到 `202606170007_products`；必要时清理本地数据库并重新 reset。生产库必须以受控迁移方式记录 `202606170007`，不要只手工执行聚合 SQL。

### P1-2：README 仍严重过期

**证据**

`README.md` 仍描述静态 HTML 文件、Vercel 免费部署、按钮只弹窗、未来再接 Supabase/数据库/表单。实际仓库已经是 Next.js 16 + Supabase + 腾讯云部署 + 模拟交易平台 + AI 应用市场。

**影响**

README 是接手工程师和部署者第一入口。当前内容会误导执行错误部署路径、错误技术栈判断和错误产品状态汇报。

**建议**

立即更新 README：当前技术栈、环境变量、`pnpm verify`、Supabase 本地启动/reset、E2E、腾讯云部署入口、mock payment 限制、真实支付未完成项、生产验收要求。旧静态原型说明可移到 `legacy` 或历史文档。

### P1-3：E2E 覆盖没有跟上新增产品/数字员工能力

**证据**

- `tests/e2e/public-pages.spec.ts` 只覆盖 `/`、`/demands`、`/developers`、规则页和基础导航；没有 `/digital-employees`、`/products`、`/products/[id]`。
- `tests/e2e/full-ui-flow.spec.ts` 主流程仍只选择 `ai_app`，没有覆盖 `digital_employee`。
- 当前 Playwright 没有覆盖产品上架、产品审核、购买确认、买家查看授权内容。

**影响**

E2E 绿色不能证明新增产品市场和数字员工入口在浏览器层可用。`digital_employee` 的数据库约束问题正是因此漏过。

**建议**

新增至少三条 E2E/集成覆盖：

1. `/digital-employees` 页面和 CTA 预填 `projectType=digital_employee`。
2. `digital_employee` 需求从创建到审核发布的真实写库路径。
3. 产品上架 -> 后台审核 -> 公共详情 -> 买家购买 -> 确认后查看交付内容。

### P1-4：产品市场容错掩盖迁移缺失风险

**证据**

`listPublishedProducts` 和 `listBuyerPurchases` 在报错信息包含 `public.products` 或 `public.product_purchases` 时返回空列表。这个容错能避免未迁移环境页面 500，但也会让生产迁移遗漏表现为“暂无产品/暂无购买”，而不是明显报警。

**影响**

如果生产库缺少产品表或 schema cache 未刷新，用户看到的是空状态，运营可能误以为只是没有数据。对新功能上线而言，这会掩盖部署错误。

**建议**

开发/预生产环境应把缺表视为失败；生产可在用户页面降级为空，但必须写结构化错误日志和告警。部署验收也应直接检查表、RPC、RLS policy 和 migration history。

### P2-1：部署文档仍有旧状态残留

**证据**

`docs/deployment/tencent-cloud-preflight.md` 同时记录了生产 Supabase 信息、服务器 IP，也仍写着 `curl -I http://82.157.139.80` 无法连接、生产 Supabase 项目未确认等旧阻塞项。本次实测域名 HTTPS 已 200，公网 IP 根路径为 404。

**影响**

部署 runbook 不是单一事实源，接手人员可能重复执行或误判当前生产状态。

**建议**

把部署文档按 2026-07-01 当前状态重写：域名 HTTPS 已可达、IP 根路径 404、哪些路由通过、哪些生产业务链路未验收、生产 Supabase 迁移历史是否已核验。

### P2-2：真实资金和生产运维仍不能宣称完成

当前仍保持 `PAYMENT_PROVIDER=mock`。微信支付商户、回调验签、退款、分账、账单对账、二级商户进件、生产监控告警、备份恢复演练、密钥轮换和客服/争议 SOP 没有完整验收证据。

这不否定本地模拟交易平台的进展，但对外必须继续使用“模拟交易/试运营获客/真实支付未接入”的口径。

## 5. 建议处理顺序

1. 立即补 `digital_employee` 数据库约束 migration 和真实写库测试。
2. 修复 `/Users/yangchao/.supabase/profile` 空文件问题，恢复 `pnpm exec supabase db reset`，确认迁移历史包含 `202606170007_products`。
3. 做一次本地 fresh reset 后完整运行：`pnpm verify`、Supabase env `pnpm test`、`pnpm test:e2e`。
4. 给新增能力补 E2E：数字员工入口、产品上架审核购买闭环。
5. 更新 README 和部署 runbook，消除静态原型/Vercel/旧阻塞状态。
6. 生产环境做业务 smoke test：注册/登录、发布需求、产品列表、购买、后台审核、文件、通知、mock payment。
7. 真实支付另立阶段，不得在当前 mock 状态下对外宣称资金托管、担保交易或自动分账。

## 6. 诚信声明

本报告确认了工程师的实际进展：默认验证、完整测试、E2E、边界清理和域名访问都有明显改善。但报告也不会把这些通过项扩大解释为生产业务完整可用。`digital_employee` 数据库约束缺口、迁移历史漂移和 README 失真都是真实存在的问题，必须修复后才能说当前工作完整正确。
