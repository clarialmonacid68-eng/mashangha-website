# Agent 1 生产核心流程烟测报告

日期：2026-07-02  
执行人：Agent 1  
环境：生产站点 https://www.mshcode.com  
分支/站点：`codex/boundary-merge-smoke` / `https://www.mshcode.com`

## 结论

- 通过：
  - 首页 `https://www.mshcode.com/` 可打开，返回生产 Next.js 站点。
  - `/register` 可打开，注册表单可提交。
  - `/digital-employees` 可打开，页面 CTA 的原始链接包含 `type=digital_employee`。
  - `/products` 可打开，当前为空状态，页面明确显示“暂时没有上架的 AI 应用”。
  - 未登录访问 `/workspace/settings`、`/workspace/customer/demands/new?type=digital_employee` 会跳转到 `/login`。
- 阻断：
  - 新注册账号不会直接进入工作台，而是提示“注册成功。请前往邮箱完成验证后再登录。”；随后用同一邮箱密码登录，页面提示“邮箱或密码不正确，请重试。”。因此本次无法继续生产真实登录态路径，发布需求、开发者报价、订单支付、交付验收、评价、商品购买均被账号邮箱确认阻断。
- 非阻断风险：
  - 工作台没有显式“退出登录”入口；本次只能用新浏览器上下文模拟退出。
  - `/digital-employees` CTA 在未登录状态下点击后跳到 `/login`，未保留原目标 URL 的查询参数；登录后是否能回到预填数字员工需求页未能验证。
  - 产品市场当前没有商品，购买流程按要求记录为空状态，未造测试商品。

## 执行范围

- 实际检查页面：
  - `/`
  - `/register`
  - `/login`
  - `/digital-employees`
  - `/products`
  - `/workspace/settings`
  - `/workspace/customer/demands/new?type=digital_employee`
- 测试账号：
  - 已提交注册：`agent1-focused-1782956999055@example.com`
  - 密码：本次 smoke 专用强密码，未用于其他真实账号。
  - 注册结果：页面提示需要邮箱验证；未进入 `/workspace/settings`。
  - 登录结果：同邮箱同密码登录被拒绝，提示“邮箱或密码不正确，请重试。”
- 未创建/未完成：
  - 客户登录态未建立，因此未能创建数字员工需求或普通需求。
  - 开发者账号、买家账号未继续创建，因为客户注册/登录已成为 P0 阻断。

## 发现项

| 编号 | 严重级别 | 问题 | 证据 | 复现步骤 | 建议 |
| --- | --- | --- | --- | --- | --- |
| A1-P0-1 | P0 | 生产新注册账号被邮箱确认阻断，无法进入工作台继续核心业务流程 | `/register` 提交 `agent1-focused-1782956999055@example.com` 后提示“注册成功。请前往邮箱完成验证后再登录。”；随后 `/login` 同邮箱密码提示“邮箱或密码不正确，请重试。” | 1. 打开 `https://www.mshcode.com/register`；2. 输入邮箱、密码、确认密码；3. 点击“注册”；4. 打开 `/login`；5. 使用同一邮箱密码登录 | 明确生产 Auth 策略：若要支持公开自助注册，需要验证 SMTP 送达和邮件确认回调；若当前阶段不开放自助注册，应在页面文案说明“注册后需邮件验证/人工开通”，并准备已确认的 smoke 测试账号 |
| A1-P0-2 | P0 | 由于无法建立登录态，客户发布需求、开发者报价、买家下单、模拟支付、交付验收、评价均未能执行 | 未登录访问 `/workspace/settings` 和 `/workspace/customer/demands/new?type=digital_employee` 均跳转 `/login` | 1. 使用未确认账号登录失败；2. 访问任意 `/workspace/*` 路由 | 先解决账号确认/测试账号问题，再复跑完整交易链路 |
| A1-P1-1 | P1 | 数字员工 CTA 原始链接正确，但未登录点击后只到 `/login`，未保留回跳目标 | CTA `href` 为 `/workspace/customer/demands/new?type=digital_employee&title=...`；点击后 URL 为 `https://www.mshcode.com/login` | 1. 打开 `/digital-employees`；2. 点击第一个“定制这个数字员工” | 登录成功后最好能回到原始目标，或至少在登录页保留 next 参数 |
| A1-P2-1 | P2 | 产品市场为空，商品购买流程无法实测 | `/products` 页面显示“暂时没有上架的 AI 应用” | 1. 打开 `https://www.mshcode.com/products` | 上线前准备一个已审核、可公开购买的生产 smoke 商品，或由管理员先完成商品上架审核后复测 |
| A1-P2-2 | P2 | 工作台未发现显式退出入口 | 阅读 `components/workspace/workspace-shell.tsx` 未发现 logout/signOut；页面侧边栏仅有功能导航 | 登录态可用后进入工作台检查侧边栏 | 增加退出登录按钮，便于用户和验收人员完成“退出、再次登录”路径 |

## 已验证通过项

- `curl -I https://www.mshcode.com` 返回 `HTTP/1.1 200 OK`，服务端为 `nginx/1.24.0 (Ubuntu)`，由 Next.js 输出页面。
- `curl -I https://www.mshcode.com/register` 返回 `HTTP/1.1 200 OK`。
- 首页标题为“码上好 | AI 开发服务交易平台”。
- `/digital-employees` 页面标题为“定制数字员工 | 码上好”。
- 数字员工 CTA 原始链接包含 `type=digital_employee`：
  - `/workspace/customer/demands/new?type=digital_employee&title=%E5%AE%9A%E5%88%B6AI%20%E5%AE%A2%E6%9C%8D%E5%91%98%E5%B7%A5`
- `/products` 页面标题为“AI 应用市场 | 码上好”，当前为空状态，没有伪造演示商品。

## 截图说明

截图保存在本机临时目录，供验收负责人需要时查看：

- `/private/tmp/agent1-focused-before-1782956999055.png`：注册表单填入邮箱和密码前置确认。
- `/private/tmp/agent1-focused-after-1782956999055.png`：注册提交后提示需要邮箱验证。
- `/private/tmp/agent1-production-followup-1782957055201/1-login-after-email-confirmation-required.png`：同一邮箱登录失败提示。
- `/private/tmp/agent1-production-followup-1782957055201/2-digital-employees.png`：数字员工页可达。
- `/private/tmp/agent1-production-followup-1782957055201/3-products.png`：产品市场空状态。
- `/private/tmp/agent1-production-followup-1782957055201/4-workspace-settings.png`：未登录访问工作台跳转登录页。
- `/private/tmp/agent1-production-followup-1782957055201/5-workspace-customer-demands-new-type-digital-employee.png`：未登录访问数字员工需求创建页跳转登录页。

## 可复现步骤

1. 打开 `https://www.mshcode.com/register`。
2. 输入邮箱 `agent1-focused-1782956999055@example.com` 或新的 smoke 邮箱。
3. 输入符合强度的密码并确认。
4. 点击“注册”。
5. 观察提示：“注册成功。请前往邮箱完成验证后再登录。”
6. 打开 `https://www.mshcode.com/login`。
7. 用同一邮箱和密码登录。
8. 观察提示：“邮箱或密码不正确，请重试。”
9. 打开 `https://www.mshcode.com/digital-employees`，确认页面可达。
10. 点击“定制这个数字员工”，观察未登录状态跳到 `https://www.mshcode.com/login`。
11. 打开 `https://www.mshcode.com/products`，确认当前商品为空状态。

## 未覆盖项

- 未覆盖数字员工需求提交落库：账号邮箱确认阻断，无法进入 `/workspace/customer/demands/new`。
- 未覆盖普通需求交易闭环：无法登录客户账号；也没有可用的已确认客户/开发者/管理员测试账号。
- 未覆盖开发者报价：开发者账号需要注册、邮箱确认、资料提交与平台审核，本次被账号确认阻断。
- 未覆盖买家下单、订单模拟全额付款、交付、验收、评价：上游登录态和需求/报价流程未建立。
- 未覆盖商品购买付款后交付内容查看：生产 `/products` 当前无上架商品。
- 未覆盖后台审核：本任务范围未提供管理员账号，且要求不改数据库、不删除生产数据。

## 是否阻断上线

阻断当前“开放真实用户自助注册并完成核心交易流程”的上线验收。  

如果当前产品策略是“仅内部已确认账号试运营”，则需要提供一组已邮箱确认、已审核开发者、管理员和买家 smoke 账号后复跑；在未复跑前，不能确认生产核心业务闭环可用。

## 给 Codex 的建议

1. 最高优先级：明确生产 Supabase Auth 邮箱确认策略，并准备可复用的已确认 smoke 测试账号。
2. 复跑 Agent 1 完整路径：客户发布数字员工需求、普通需求、开发者报价、客户选标、模拟支付、开发者交付、客户验收结算评价。
3. 准备一个生产 smoke 商品：开发者上架、管理员审核通过、买家购买并确认模拟付款。
4. 给登录页增加 next/redirect 参数，未登录点击数字员工 CTA 后，登录成功应回到原来的 `type=digital_employee` 需求创建页。
5. 给工作台增加明确的退出登录入口，便于真实用户和验收人员完成退出/再次登录路径。
