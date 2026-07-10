# 腾讯云 PostgreSQL 直连与 Auth 仓储迁移设计

日期：2026-07-10

状态：设计已确认，待书面规格复核

范围：数据库连接基础设施与国内 Auth 仓储，不包含业务域和生产切换

## 1. 背景与目标

应用已经用 `msh_session` 替代 Supabase Auth 作为唯一登录态，但 `lib/auth/repository.ts` 仍通过 Supabase service-role 和 PostgREST 读写 `auth_identities`、`auth_email_tokens`、`auth_sessions`。这意味着认证协议已经国内化，认证数据传输与存储仍依赖 Supabase。

本子项目的目标是：

- 使用原生 `pg` 连接腾讯云 PostgreSQL，不引入 Prisma、Drizzle 或 PostgREST 兼容层。
- 保持现有 Auth 服务与页面行为不变，替换仓储实现。
- 为后续需求、报价、订单、后台和通知迁移提供统一的连接池与事务基础。
- 在非生产克隆库中完成真实 PostgreSQL 集成验证。
- 保留可控回滚开关，但不在本子项目中执行生产数据库切换。

## 2. 非目标

- 不迁移需求、报价、订单、商品、通知、后台等业务域的数据访问。
- 不迁移对象存储到 COS。
- 不配置或接入微信、支付宝、银行卡、退款、分账等真实资金能力。
- 不删除 Supabase SDK、RLS、RPC 或现有迁移文件。
- 不在两个数据库之间做长期双写。
- 不在浏览器、Client Component 或公开 API 中暴露数据库连接信息。

## 3. 关键约束

### 3.1 单库身份一致性

国内 PostgreSQL 必须同时包含 Auth 表和业务身份表。注册事务会创建：

- `auth_identities`
- `profiles`
- `user_roles(customer)`
- 可选的邮箱验证 token

并长期保持：

```text
auth_identities.id = profiles.id = 现有业务用户 UUID
```

因此 Auth 不能单独部署到一套与业务数据隔离的腾讯云数据库。否则新注册用户只存在于 Auth 库，需求、报价、订单和权限查询无法识别该用户。

### 3.2 阶段性启用限制

`DATA_BACKEND=postgres` 在本子项目中只会被 Auth repository factory 使用。业务域仍使用 Supabase，故该模式仅允许在完整业务 Schema 的非生产克隆库中验证。

生产环境必须继续使用 `DATA_BACKEND=supabase`，直到后续业务域迁移、全量数据校验和回滚演练全部完成。禁止在“Auth 已切腾讯云、业务仍在 Supabase”的状态下对外开放注册或登录。

### 3.3 不采用长期双写

双写会引入部分成功、顺序漂移和冲突恢复问题，尤其注册操作同时涉及身份、资料和角色。本设计只保留二选一仓储选择，不让同一次请求同时写 Supabase 与腾讯云 PostgreSQL。

## 4. 选定架构

### 4.1 分层结构

```text
Auth 页面 / Route / Server Action
            |
            v
      lib/auth/service.ts
            |
            v
 DomesticAuthRepository 接口
       /                 \
Supabase 过渡实现     PostgreSQL 实现
       \                 /
         repository factory
        DATA_BACKEND 选择
```

页面与 Auth service 不读取 `DATABASE_URL`，也不感知 `pg`。它们只依赖 `DomesticAuthRepository` 接口。

### 4.2 新增模块

建议新增以下小型模块：

- `lib/db/postgres/config.ts`
  - 读取并校验 PostgreSQL 环境变量。
  - 禁止在客户端 bundle 中导入。
- `lib/db/postgres/pool.ts`
  - 惰性创建单例 `pg.Pool`。
  - 提供显式测试 pool 构造和关闭方法。
- `lib/db/postgres/transaction.ts`
  - 提供 `withTransaction()`，统一 commit、rollback 和 client release。
- `lib/db/postgres/errors.ts`
  - 识别 SQLSTATE、约束名和允许的数据库业务错误。
  - 映射为现有稳定应用错误码。
- `lib/auth/repositories/supabase.ts`
  - 承载现有过渡实现，行为不变。
- `lib/auth/repositories/postgres.ts`
  - 使用参数化 SQL 和数据库函数实现 Auth repository。
- `lib/auth/repository.ts`
  - 只保留类型、接口与 factory，不继续累积具体实现细节。

新增运行依赖 `pg`，新增开发类型依赖 `@types/pg`。不增加 ORM、迁移框架或查询生成器。

### 4.3 仓储选择

`getDomesticAuthRepository()` 根据 `DATA_BACKEND` 选择实现：

- `supabase`：现有实现，迁移期间默认。
- `postgres`：新实现，只允许服务端使用。
- 缺失或未知值：生产环境 fail closed；开发和测试也应显式配置，避免环境误判。

factory 对每种实现只创建一个实例。测试通过依赖注入传入独立 repository，不修改全局实例。

## 5. PostgreSQL 连接设计

### 5.1 环境变量

使用以下服务端变量：

```dotenv
DATA_BACKEND=supabase
DATABASE_URL=
DATABASE_SSL_MODE=verify-full
DATABASE_CA_CERT=
DATABASE_POOL_MAX=10
DATABASE_CONNECT_TIMEOUT_MS=5000
DATABASE_IDLE_TIMEOUT_MS=30000
DATABASE_STATEMENT_TIMEOUT_MS=10000
```

规则：

- `DATABASE_URL` 只存在于服务器环境，禁止使用 `NEXT_PUBLIC_` 前缀。
- 生产推荐腾讯云内网连接并启用 `verify-full`；CA 内容由 secret 注入，不提交仓库。
- `disable` 只允许本地测试；生产检测到 `disable` 时拒绝启动 PostgreSQL 仓储。
- pool 参数提供保守默认值并校验为正整数。
- 日志不得输出连接串、密码、CA、Session、Token 或邮箱全文。

### 5.2 连接池生命周期

- Next.js Node.js runtime 共享惰性单例 pool，避免每次请求创建连接。
- 不在模块加载时主动连库，减少 build 阶段对数据库的依赖。
- 测试使用显式 pool，并在 `afterAll` 调用 `pool.end()`。
- 腾讯云服务器、PM2 与数据库连接上限共同决定 `DATABASE_POOL_MAX`；初始值 10，生产上线前按实例规格复核。
- Edge runtime 不支持该实现；所有使用 repository 的 Route 和页面保持 Node.js runtime。

### 5.3 事务 helper

`withTransaction(pool, callback)` 必须：

1. `pool.connect()` 获取 client。
2. 执行 `BEGIN`。
3. 成功执行 `COMMIT` 并返回 callback 结果。
4. 失败执行 `ROLLBACK`，保留原始错误作为 cause。
5. 无论成功失败都执行 `client.release()`。

helper 不自动重试非幂等业务操作。后续如需处理序列化冲突，必须由具体领域在确认幂等性后显式添加有限重试。

## 6. Auth PostgreSQL 仓储

### 6.1 接口兼容

页面、Route 和大部分 `lib/auth/service.ts` 签名保持不变。PostgreSQL 实现覆盖：

- 创建身份、客户资料、默认角色和验证 token。
- 按邮箱查询身份。
- 使用预期密码 hash 原子创建 Session，并查询和撤销 Session。
- 查询当前用户、角色、封禁状态和开发者审核状态。
- 替换邮箱验证或密码重置 token。
- 邮箱验证。
- 密码重置并撤销旧 Session。

### 6.2 参数化查询

所有动态值使用 `$1`、`$2` 等参数绑定。表名、列名和排序不能来自请求输入。

当前用户读取使用一次受控 join，返回：

- identity 的 `id`、`email`、`status`、`email_verified_at`
- profile 的 `is_suspended`
- `user_roles` 聚合后的角色数组
- `developer_profiles.review_status`

仓储认定 Session 记录有效时必须同时满足：

- `session_hash` 匹配
- `revoked_at is null`
- `expires_at > now()`

仓储随后读取对应 identity、profile、roles 和 developer profile，但不在 SQL 中过滤 identity 状态或封禁状态。这样用户被停用或封禁时，仓储仍返回可判断的状态，由现有 `getCurrentDomesticUser()` 统一拒绝；无效、过期、已撤销或找不到 identity 的 Session 返回 `null`。激活流程必须同时写入 `email_verified_at`，保证 `status=active` 与邮箱已验证保持一致。

### 6.3 原子操作

以下操作必须在数据库函数或单一事务中完成：

- 注册：identity + profile + customer role + verification token。
- 重发邮件：撤销旧未消费 token + 创建新 token。
- 邮箱验证：消费 token + 激活 identity。
- Session 创建：获取 identity 的 `:auth_session` advisory lock，并仅在 identity 仍为 active、已验证且密码 hash 等于登录时校验过的预期值时插入。
- 密码重置：消费 token + 更新密码 hash + 撤销该 identity 的全部 Session。

Session 创建与密码重置必须使用相同的 identity advisory lock。登录在校验密码后把当时的 `passwordHash` 作为 `expectedPasswordHash` 传给 repository；若 reset 已先提交，Session 插入会因 hash 不再匹配而返回 `false`。若 Session 创建先获得锁，reset 随后会撤销该 Session。这样不会留下使用旧密码竞争创建的有效 Session。

现有 `consumeEmailTokenOnce()` 后再由 service 单独更新 identity 的两步模式会产生中间失败窗口。实现阶段应收紧 repository 接口，新增面向用例的原子方法，例如：

```ts
createSession(input: {
  expectedPasswordHash: string;
  expiresAt: string;
  identityId: string;
  sessionHash: string;
}): Promise<boolean>
verifyEmailWithToken(input): Promise<{ identityId: string } | null>
resetPasswordWithToken(input): Promise<{ identityId: string } | null>
```

service 不再分别调用“消费 token”和“更新身份”。Supabase 过渡实现同步适配同一接口，保持两个后端的可比较行为。

### 6.4 数据库错误映射

应用只暴露稳定错误码，不直接返回 PostgreSQL 原始消息：

- 唯一约束 `auth_identities_email_key` -> `email_already_registered`
- token 不存在、过期或已消费 -> `token_invalid_or_expired`
- Session 唯一冲突 -> `session_create_failed`
- 连接超时或不可用 -> `auth_database_unavailable`
- 未识别数据库错误 -> `auth_repository_failed`

服务端日志记录操作名、SQLSTATE、约束名和 request correlation id；不记录 SQL 参数中的敏感值。

## 7. Auth 数据流

### 7.1 注册

1. service 规范化邮箱并计算 PBKDF2 hash。
2. service 生成 UUID 与邮箱验证 token/hash。
3. repository 原子创建 identity、profile、customer role 和 token。
4. 事务提交后调用腾讯云 SES 发信。
5. 发信失败时保留 pending identity，返回可恢复错误；用户可通过“重新发送验证邮件”继续，不重复创建身份。

### 7.2 邮箱验证

1. Route 只接收 raw token。
2. service 计算 SHA-256 token hash。
3. repository 原子消费 token 并激活 identity。
4. 无匹配行统一返回 `token_invalid_or_expired`，不区分不存在、已消费或过期。

### 7.3 登录

1. 按规范化邮箱查询 identity。
2. 校验已验证、active 和密码 hash。
3. 生成高熵 raw Session，把校验过的 identity password hash 作为预期值交给 repository 原子创建 Session。
4. repository 在共享 advisory lock 内重新校验 active、邮箱已验证和预期 password hash；返回 `false` 时按 `invalid_credentials` 拒绝登录。
5. 数据库只保存 Session hash；Cookie 保持 `httpOnly`、`sameSite=lax`，生产 `secure`。

### 7.4 找回密码

1. 请求接口对存在或不存在的邮箱返回相同成功文案，防止枚举。
2. 已验证且 active 的 identity 原子替换 password reset token。
3. 重置时原子消费 token、更新密码并撤销全部旧 Session。

## 8. Schema 与迁移策略

### 8.1 Schema 来源

本阶段以 `docs/deployment/generated/domestic-auth-schema.sql` 为起点，但实现前需补齐三个原子函数：

- 验证邮箱并激活身份。
- 在预期密码 hash 和共享 advisory lock 保护下创建 Session。
- 重置密码并撤销 Session。

SQL 继续保持可重复执行和增量式，不对生产业务表执行未审查的 destructive 操作。

### 8.2 非生产验证库

集成测试使用包含完整业务 Schema 的独立克隆库，连接变量沿用：

```dotenv
CLONE_DATABASE_URL=postgres://...
```

安全门禁：

- URL 为空则真实数据库集成测试跳过并明确报告。
- URL 命中已知生产主机、数据库名或缺少 clone/test 标识时拒绝运行。
- 每个测试使用独立 UUID 和邮箱；测试结束清理本轮创建的数据。
- 禁止复用生产 `DATABASE_URL` 作为测试地址。

### 8.3 后续生产切换

本子项目完成不等于允许生产启用。生产切换必须等待：

1. 所有业务域改为原生 PostgreSQL repository/service。
2. Supabase 数据全量导入腾讯云并完成行数、外键、关键聚合和抽样校验。
3. COS 迁移及对象引用校验完成。
4. 注册、验证、登录、找回密码和核心业务流程在预生产通过。
5. 备份、维护窗口、DNS/环境切换和回滚演练完成。

## 9. 测试策略

### 9.1 单元测试

- config：缺失、非法数值、生产禁用 SSL、CA 缺失。
- transaction：成功 commit；失败 rollback；始终 release。
- error mapping：唯一约束、连接错误、未知错误。
- factory：`supabase`、`postgres`、未知值 fail closed。
- service：通过 fake repository 验证现有注册、验证、登录、找回和重置行为。

### 9.2 PostgreSQL 集成测试

- 注册一次创建 identity、profile、customer role 和一个有效验证 token。
- 并发或重复注册同一邮箱只产生一个 identity，并返回稳定错误。
- 重发验证只保留一个未消费 token。
- 验证 token 只能成功一次，identity 被激活。
- 登录使用预期密码 hash 原子创建 Session，reset 之后旧 hash 无法创建 Session，raw token 不落库。
- 当前用户查询正确返回角色、封禁状态和开发者审核状态。
- 过期、撤销 Session 无法恢复用户。
- 密码重置 token 只能成功一次，旧密码失效，全部旧 Session 被撤销。
- 查询失败或数据库断连不会降级为信任客户端身份。

### 9.3 全量门禁

实施完成后运行：

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

同时用 `DATA_BACKEND=supabase` 跑现有 Auth 测试，用 `DATA_BACKEND=postgres` + `CLONE_DATABASE_URL` 跑 PostgreSQL Auth 集成测试。两种实现必须满足同一行为契约。

## 10. 可观测性与运行安全

- 为数据库操作记录结构化操作名、耗时、成功/失败和错误类别。
- 不记录邮箱全文、密码 hash、Session hash、Token hash、连接串或 SQL 参数。
- 连接池等待和查询超时进入告警指标。
- 健康检查只执行轻量只读查询，不包含密钥或用户数据。
- 数据库不可用时 Auth 请求明确失败，不回退到 Supabase、不自动双写，也不接受客户端用户 ID。

## 11. 回滚策略

### 11.1 开发与预生产

- 关闭流量后把 `DATA_BACKEND` 从 `postgres` 改回 `supabase` 并重启应用。
- 两个后端不双写，因此测试期间创建的用户只属于对应测试库，不用于生产业务。

### 11.2 最终生产切换

最终切换窗口内必须停止注册和业务写入，执行最后增量同步后再切换。若回滚，需要同样停止写入并把切换后产生的数据按既定回放方案处理；不能只改环境变量后忽略腾讯云新增数据。

因此 `DATA_BACKEND` 是代码回滚能力，不是无条件的一键数据回滚。

## 12. 实施顺序与验收标准

### 批次 A：连接基础

- 安装 `pg` 与类型依赖。
- 实现 config、pool、transaction、errors。
- 单元测试通过。

### 批次 B：Auth repository

- 拆分 Supabase 过渡实现。
- 实现 PostgreSQL repository 与 factory。
- 将验证邮箱和密码重置收紧为原子用例。
- 两个后端的契约测试通过。

### 批次 C：真实 PostgreSQL 验证

- 在非生产克隆库应用 Auth Schema 增量。
- 跑完整 Auth 集成测试。
- 记录 schema diff、测试结果和未覆盖项。

完成标准：

- Auth 页面与 service API 行为不变。
- PostgreSQL 模式不依赖 `SUPABASE_SERVICE_ROLE_KEY`。
- 注册、验证、登录、Session、找回密码在真实 PostgreSQL 测试通过。
- `lint`、`typecheck`、`test`、`build` 全部通过。
- 生产仍保持 Supabase 后端，真实资金仍 blocked。

## 13. 后续子项目

本规格完成后，按独立规格依次迁移：

1. 需求、开发者资料与报价。
2. 订单协作、交付、验收和争议。
3. 商品、购买记录与通知。
4. 后台治理与审计。
5. 文件对象迁移到 COS。
6. 全量数据迁移、预生产验收与生产 cutover。

每个子项目继续复用本阶段的 pool、transaction 和错误映射，不重新引入 Supabase Auth 或真实资金能力。
