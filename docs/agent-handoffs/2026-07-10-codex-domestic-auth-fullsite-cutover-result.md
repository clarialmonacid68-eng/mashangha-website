# 国内身份全站切换结果

日期：2026-07-10
分支：`codex/domestic-auth-application`

## 结论

本轮已完成应用层身份来源切换：`msh_session` 是全站唯一登录身份来源，页面、Server Action、API、后台权限、订单读写和历史模拟支付适配器均不再读取或交换 Supabase Auth 会话。

这不等于业务数据库已经迁出 Supabase。需求、报价、订单、通知和对象存储目前仍通过 Supabase PostgreSQL/PostgREST/Storage 过渡访问，但所有需要当前用户身份的入口均由服务器解析国内会话，并把可信 `actorId` 显式传给服务层。

## 完成范围

### 身份基础

- 国内邮箱注册、登录、验证、找回密码和会话仓储已形成可提交基线。
- 全局导航、工作台布局、账号设置和退出登录统一使用 `msh_session`。
- 管理员权限由国内会话角色判断，不再查询 Supabase Auth 用户。
- 旧 `/auth/callback` 不再交换 Supabase 会话，只返回旧回调已停用的登录提示。
- 账号邮箱是注册时绑定的恢复邮箱；设置页不再提供 Supabase 邮箱改绑表单。

### 市场领域

- 需求、报价、开发者申请、商品发布和购买意向均使用显式 Actor。
- 高风险写入通过仅 `service_role` 可执行的 Actor RPC 完成。
- 选标后订单直接进入 `in_progress`，不创建或确认平台内付款。

### 订单领域

- 订单列表、详情、消息、附件、交付、评价、通知、购买和争议读取均使用显式 Actor 过滤。
- 新增 Actor RPC：
  - `submit_order_delivery_as_actor`
  - `accept_order_delivery_as_actor`
  - `reject_order_delivery_as_actor`
  - `open_order_dispute_as_actor`
  - `complete_accepted_order_without_settlement_as_actor`
  - `create_order_review_as_actor`
- 每个 RPC 校验 Actor、账号封禁状态、订单归属、冻结状态和允许的状态迁移。
- RPC 全部撤销 `public`、`anon`、`authenticated` 执行权，仅授权 `service_role`。
- 文件上传/下载签名、订单留言和附件写入使用服务端 Actor 参与者校验。

### 防回归控制

- 新增应用源码守卫，禁止 `app/**`、`components/**`、`lib/**` 再调用 Supabase Auth 的登录、会话交换、用户更新或找回密码方法。
- 新增入口守卫，要求订单页面/API使用 `requireRequestActor` 和 `createServiceClient`。
- 新增 SQL 合约测试，检查 Actor RPC 名称、`security definer` 与服务角色授权。

## 关键提交

- `07b9e47` `feat(auth): add domestic email authentication foundation`
- `68b5f0d` `docs(auth): add domestic migration and SES controls`
- `1a64ade` `feat(auth): add domestic request actor boundary`
- `e491bb8` `feat(auth): migrate global identity and logout to domestic sessions`
- `a883dcd` `feat(auth): require domestic sessions for workspace identity`
- `6102fe5` `feat(auth): add actor-aware marketplace RPCs`
- `5a0cd39` `feat(auth): migrate marketplace flows to domestic actors`
- `eb73fff` `feat(auth): migrate order workspace reads to domestic actors`
- `c33aa57` `feat(auth): add actor-aware order RPCs`
- `88dd8fa` `feat(auth): migrate order writes to domestic actors`
- `ef805163` `refactor(auth): remove legacy Supabase auth callbacks`

## 验证证据

- 本地数据库完整重置成功，所有迁移执行至 `202607100002_domestic_actor_orders.sql`。
- 订单协作、验收、通知和历史模拟支付兼容集成测试：4 个文件、15 项通过。
- 全量 Vitest：55 个文件通过、8 个跳过；200 项通过、33 项跳过。
- `pnpm lint`：通过，无警告。
- `pnpm typecheck`：通过。
- `pnpm build`：通过，生成 45 个路由页面。
- `supabase db lint --local`：本轮 Actor RPC 无问题；仅报告旧 `confirm_mock_payment` / `close_mock_payment` 的既有复合 OUT 参数警告。

## 未执行事项

- 未推送、未合并、未部署到生产。
- 未在生产数据库执行 Actor RPC 迁移。
- 未切换生产邮件配置或生产环境变量。
- 未接入任何真实支付、代收、托管、分账或退款渠道。

## 下一阶段

1. 评审并合并 `codex/domestic-auth-application`。
2. 在生产变更窗口备份数据库，执行两份 Actor RPC 迁移，并完成客户/开发者/管理员核心流程烟测。
3. 按“全部迁回国内”的最终目标，将业务 PostgreSQL、通知仓储和对象存储分批迁往国内基础设施；当前 Supabase 仅是业务数据过渡层。
4. 迁移业务数据后删除 `lib/auth/server.ts` 的匿名 Supabase 传输客户端、旧 RLS Auth RPC 和 Supabase Auth 测试夹具。
