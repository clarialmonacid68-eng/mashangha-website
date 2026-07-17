# 国内 Auth 全站接入设计

日期：2026-07-10
状态：待书面确认后实施

## 目标

让 `msh_session` 成为应用唯一登录态，移除核心业务对 Supabase Auth 会话的依赖，同时在数据库完全迁往国内前继续安全使用现有 Supabase PostgreSQL 作为过渡数据源。

本轮完成后：

- 新注册、邮箱验证、登录、退出、找回密码和重置密码统一使用国内 Auth。
- 工作台、营销页登录状态、Server Action 和 API Route 统一读取国内 Session。
- 订单、需求、报价、商品、通知、购买、争议和开发者资料不再调用 `supabase.auth.getUser()`。
- 高风险业务写入由服务端解析出的 `actorId` 驱动，并在领域服务或数据库 RPC 内再次校验资源归属和角色。
- 现有用户 UUID 保持不变；旧 Supabase Auth 密码不迁移，旧用户通过绑定邮箱重置密码进入国内 Auth。
- `PAYMENT_PROVIDER=mock` 保持不变，不恢复模拟付款确认，也不连接真实资金渠道。

## 非目标

- 本轮不执行生产数据库 cutover。
- 本轮不删除 Supabase SDK、Supabase 数据库或现有 RLS 策略。
- 本轮不迁移对象存储到 COS。
- 本轮不实现微信、支付宝、银行卡或其他真实支付。
- 本轮不改动开发者、客户和管理员的业务角色定义。

## 当前问题

国内 Auth 已经能创建 `msh_session`，工作台外壳和账号设置也能识别该 Session，但大量页面和领域服务仍调用 `supabase.auth.getUser()`。国内 Auth 登录后不会自动产生 Supabase JWT，因此这些调用会返回未登录；依赖 `auth.uid()` 的 RLS 查询和 RPC 也无法代表国内 Auth 用户执行。

这意味着当前实现存在两类风险：

1. 国内账号登录成功后，子页面仍可能重定向到登录页或返回空数据。
2. 如果简单改用 service-role 客户端而没有显式授权，调用方可能访问或修改其他用户的数据。

## 选定架构

### 1. 唯一身份来源

应用层只信任由服务器读取并验证的 `msh_session`。

- `getCurrentDomesticUser()`：允许匿名，返回当前国内用户或 `null`。
- `requireDomesticUser()`：要求登录，失败时抛出 `domestic_auth_required`。
- 页面、Server Action 和 API Route 不接受客户端提交的用户 ID 作为当前用户身份。
- Supabase Auth 只在迁移期保留为旧会话兼容入口；完成模块迁移后，核心流程不得再调用 `supabase.auth.getUser()`。

### 2. 数据访问过渡层

在数据库迁往国内前，服务端仍通过 Supabase service-role 访问现有 PostgreSQL，但必须经过领域授权边界：

- 页面只负责读取 `actor`、解析输入、调用领域服务和渲染结果。
- 领域查询和命令显式接收 `actorId`，必要时同时接收角色和开发者审核状态。
- 读取前校验资源归属或参与关系；写入通过事务 RPC 原子校验并变更。
- 禁止把 service-role 客户端传到浏览器。
- 禁止仅凭客户端传入的 `customerId`、`developerId`、`authorId` 或 `buyerId` 授权。

### 3. 授权接口

新增小型身份上下文接口，避免各页面重复实现：

```ts
export type RequestActor = {
  developerReviewStatus: "approved" | "draft" | "pending" | "rejected" | null;
  email: string;
  id: string;
  isSuspended: boolean;
  roles: AccountRole[];
};

export async function getRequestActor(): Promise<RequestActor | null>;
export async function requireRequestActor(): Promise<RequestActor>;
export function requireActorRole(actor: RequestActor, role: AccountRole): void;
```

第一阶段实现可以复用 `getCurrentDomesticUser()`；接口名称独立于存储实现，便于以后把 repository 从 Supabase 过渡客户端替换为腾讯云 PostgreSQL。

## 模块迁移范围

### 公共身份与导航

- `app/(marketing)/layout.tsx`
- `app/actions/auth.ts`
- `app/auth/callback/route.ts`
- `app/(workspace)/workspace/layout.tsx`
- `app/(workspace)/workspace/settings/page.tsx`

行为：营销页登录标识、工作台入口、退出登录和设置页统一使用国内 Session。Supabase callback 在切换完成后只保留明确的旧链接兼容提示，不再创建主应用会话。

### 工作台页面

- 客户需求列表、需求详情报价、新建需求。
- 开发者需求、报价、商品、认证申请和资料。
- 订单列表、订单详情、交付、验收、拒收、消息和争议。
- 通知、购买记录和账号设置。

行为：页面从 `requireRequestActor()` 获取用户，使用 service-role 数据客户端调用带 `actorId` 的领域查询；页面不能直接决定资源归属。

### API Route 与 Server Action

- 需求创建与报价查询。
- 开发者申请。
- 报价选中。
- 订单消息、交付、验收、拒收和争议。
- 文件签名与下载。

行为：每个入口先解析服务器 Session，再把 `actor` 传给领域服务。未登录统一返回 401；角色不足或资源不属于调用者返回 403；资源不存在返回 404；业务状态冲突返回 409。

### 领域服务

受影响的主要文件：

- `lib/domain/demands/service.ts`
- `lib/domain/demands/form.ts`
- `lib/domain/developers/service.ts`
- `lib/domain/quotes/service.ts`
- `lib/domain/orders/service.ts`
- `lib/domain/products/service.ts`
- `lib/payments/service.ts`
- `lib/security/audit.ts`

行为：删除领域服务内部的 `auth.getUser()`；服务签名显式接收 `actor` 或 `actorId`。所有 service-role 查询必须限定资源归属，所有高风险写入必须调用数据库函数完成“校验 + 变更”。

## 授权规则

- 客户只能创建和管理自己的需求。
- 只有审核通过且未封禁的开发者可以报价、管理自己的商品或交付订单。
- 需求客户只能查看该需求的报价并选择有效报价。
- 订单只有客户、开发者或管理员可以读取。
- 订单消息、附件和交付物只有订单参与者可以创建或读取。
- 只有订单客户可以验收或拒收交付。
- 争议只有订单参与者可以发起；裁决只允许管理员执行。
- 通知只能由接收者读取。
- 购买记录只能由买家、卖家或管理员读取。
- 管理员入口除 Session 外还必须校验 `admin` 角色。
- 被封禁用户不能执行新的业务写入。

## 数据库策略

### 过渡期

现有 RLS 保留，继续保护通过旧 Supabase JWT 发起的请求。国内 Auth 路径使用 service-role，因此需要新增或复用安全定义函数，以显式参数和表内关系完成授权。

数据库函数遵守：

- `actor_id` 从服务器 Session 得到，不从请求体得到。
- 函数内部验证角色、审核状态、封禁状态、资源归属和当前业务状态。
- 函数在同一事务中完成校验与变更，避免检查后写入的竞态。
- 函数只向 service-role 授权执行；不向匿名客户端开放。
- 错误使用稳定业务码，应用层映射为 401、403、404 或 409。

### 国内数据库切换后

应用接口和领域服务签名保持不变，只替换 repository/client 实现。这样可以从 Supabase service-role 迁到腾讯云 PostgreSQL 连接池，而不再次重写页面。

## 错误处理

- Session 缺失、过期、已撤销：清理 Cookie，跳转登录或返回 401。
- 用户已停用或封禁：拒绝写操作，返回稳定提示。
- 权限不足：不泄露目标资源是否存在，页面按场景返回 403 或 `notFound()`。
- 数据库暂时不可用：不回退到信任客户端用户 ID，记录不含邮箱、Token、Cookie 或密钥的结构化错误。
- 旧 Supabase 登录链接：显示迁移提示，引导使用绑定邮箱找回密码。

## 测试策略

### 单元测试

- Request actor：有效、过期、撤销、封禁和角色判断。
- 每个领域服务：允许的参与者成功；非参与者失败；客户端伪造 ID 不影响 actor。
- 页面：国内 Session 用户不再触发 Supabase Auth；未登录用户跳转登录。
- API：401、403、404、409 映射正确。

### 集成测试

- 客户发布需求、开发者报价、客户选择报价、订单协作、交付、验收和争议。
- 通知与购买记录只能由正确用户读取。
- 管理员与普通用户权限隔离。
- 所有写入使用国内用户 UUID，并保持与现有业务表主外键一致。

### 静态门禁

迁移范围完成时，以下扫描在核心应用和领域目录必须为零：

```bash
rg -n "auth\.getUser\(\)" app lib/domain lib/payments lib/security
```

允许保留的 Supabase Auth 代码只能位于明确标注的旧会话兼容模块，并在生产切换完成后删除。

## Git 与提交策略

当前工作区包含多个已验收但尚未提交的国内 Auth、SQL、SES、测试和交接文件。提交分为：

1. `feat(auth): add domestic email authentication foundation`
2. `docs(auth): document domestic auth and SES migration controls`
3. 按业务模块提交全站接入，每笔提交包含失败测试、实现和对应文档。

压缩包、数据库连接串、邮箱授权码、腾讯云 Secret、Supabase service key、测试账号密码和本地临时产物不进入提交。

## 发布门禁

只有以下条件全部满足，才允许生产切换：

- 国内 Auth 全站接入测试、lint、typecheck 和 build 通过。
- 核心目录不再依赖 `supabase.auth.getUser()`。
- 包含真实业务数据的非生产克隆库 dry-run 和回滚演练通过。
- 腾讯云 SES 对 QQ、163 和企业邮箱的注册验证、重发验证、找回密码测试通过。
- 生产数据库已有备份、执行窗口、执行人和回滚负责人。
- `PAYMENT_PROVIDER=mock` 已确认，真实资金渠道仍关闭。
