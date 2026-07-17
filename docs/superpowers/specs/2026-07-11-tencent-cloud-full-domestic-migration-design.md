# 腾讯云全量国内迁移总体设计

日期：2026-07-11

状态：设计已确认，技术决策由总工程师负责

## 1. 目标

把生产系统的运行时依赖完整迁到腾讯云，最终删除生产环境中的 Supabase URL、Anon Key 和 Service Role Key。迁移完成后：

- Next.js 继续运行在腾讯云 CVM，由 Nginx 和 PM2 管理。
- 认证数据和全部业务数据运行在同一套 TencentDB for PostgreSQL。
- 服务端使用原生 `pg` 连接数据库，浏览器不直接访问数据库。
- 头像、作品、需求、订单、交付和争议附件存储在腾讯云 COS。
- 注册验证和密码重置邮件通过腾讯云 SES 发送。
- `auth_identities.id = profiles.id`，所有历史业务 UUID 保持不变。
- 真实支付、退款、分账和对账继续关闭，`PAYMENT_PROVIDER=mock` 保持不变。

“认证入口改成国内 Session，但业务数据仍在 Supabase”只属于过渡状态，不属于完成。

## 2. 当前状态

已经完成：

- `msh_session` 已成为应用层唯一身份来源。
- 页面、API 和领域服务使用服务端解析的显式 Actor。
- Auth 已有原生 PostgreSQL Repository、连接池、事务和错误边界。
- 总设计师线程记录显示生产 Supabase 已执行加法式 Auth bootstrap，并把现有用户 UUID 复制到 `auth_identities`；本设计阶段没有重新连接生产复核该状态。
- Profile 外键切换和保守回滚包已在一次性 PostgreSQL 17 环境验证。

尚未完成：

- 大量页面、API 和后台仍调用 `createServiceClient()` 访问 Supabase PostgREST。
- 生产 `DATA_BACKEND` 仍为 `supabase`。
- 订单附件仍使用 Supabase Storage。
- COS Provider、对象复制和签名 URL 流程尚未实现。
- SES 真实域名、模板和 QQ/163/企业邮箱投递验收尚未完成。
- 业务数据尚未导入 TencentDB，生产应用也尚未切换。

## 3. 目标架构

```text
Browser
  |
  v
Tencent Cloud Nginx -> Next.js / PM2
                         |-- native pg -> TencentDB PostgreSQL
                         |-- server signer -> Tencent Cloud COS
                         `-- SES API -> Tencent Cloud SES
```

数据库访问采用以下固定边界：

```text
Page / API / Server Action
          |
          v
server-validated Request Actor
          |
          v
Domain Service
          |
          v
Domain Repository / Transaction
          |
          v
TencentDB PostgreSQL
```

不建设长期 PostgREST 兼容层，不采用长期双写，不让浏览器持有数据库或 COS 密钥。

## 4. 子项目拆分与顺序

### 4.1 Auth 发布门禁修复

先修复验证 Token 可重新激活 `disabled` 账号的问题，统一重复 Auth RPC 的最终语义，建立生产 bootstrap 执行记录，并把生产切换包合入统一分支。这一阶段不得部署应用或连接生产写库。

退出条件：Auth 安全回归测试通过，迁移顺序唯一，生产操作文档不再互相矛盾。

### 4.2 TencentDB Schema 与迁移工具

从版本化 SQL 建立完整国内 Schema；创建最小权限的迁移账号和应用账号；实现可重复执行的数据导出、导入、行数校验、外键孤儿检查和关键字段摘要校验。

退出条件：一份脱敏生产快照能够在全新 TencentDB 测试库完整恢复，所有校验通过。

### 4.3 业务 PostgreSQL Repository

按依赖顺序迁移：

1. 用户、角色、开发者资料和后台权限。
2. 需求、开发者申请和报价。
3. 订单、留言、交付、评价和争议。
4. 商品、购买记录、通知和审计。
5. 支付、退款和分账历史记录的只读/线下语义。

每个领域使用独立 Repository；多表状态变化使用数据库事务；所有权限依据服务端 Actor、资源归属、角色、审核状态和封禁状态判断。

退出条件：`app/**`、`components/**` 和 `lib/**` 中没有运行时 Supabase 数据访问。

### 4.4 COS 存储迁移

实现统一 Storage Provider。公开头像和公开作品使用公有读或 CDN 地址；订单、交付和争议附件使用私有 Bucket，并且只有通过业务参与方校验后才能生成短期签名 URL。

对象在维护窗口前完成首轮复制；维护窗口内冻结上传并执行最终差异复制。数据库中的 `storage_path` 保持稳定对象键，不保存临时签名 URL。

退出条件：对象数量、大小汇总和抽样 SHA-256 一致，上传、下载和越权测试通过。

### 4.5 SES 生产闭环

配置腾讯云 SES 发信域名、SPF、DKIM、DMARC、发件地址和审核模板。验证邮件与重置邮件使用独立模板，日志只记录收件人 Hash、TemplateId、RequestId、MessageId 和安全错误码。

退出条件：QQ、163 和企业邮箱均完成注册验证、重发验证、找回密码、过期和重复点击测试。

### 4.6 全量预演

使用生产快照在非生产腾讯云环境执行完整迁移，运行客户、开发者和管理员业务闭环，并演练应用回滚与数据库恢复。至少连续完成两次全新环境预演。

退出条件：两次预演结果一致，执行时长小于 8 小时，为正式窗口保留至少 4 小时缓冲。

### 4.7 生产离线切换

正式维护窗口为 6 至 12 小时。切换期间停止 PM2 并启用维护页，冻结注册、登录、需求、报价、订单、后台和文件写入。

执行顺序：

1. 记录当前应用提交、环境变量名称和数据库计数。
2. 创建 Supabase 数据库全量备份并确认恢复负责人。
3. 执行最终数据库导出、导入和自动校验。
4. 执行 COS 最终差异复制和对象校验。
5. 配置 `DATA_BACKEND=postgres`、COS 和 SES，移除生产 Supabase 凭据。
6. 构建并启动应用，执行只读检查和三角色核心烟测。
7. 全部通过后解除维护页。

## 5. 数据迁移规则

- 目标 Schema 只由版本化 SQL 创建，不从 Supabase 系统 Schema 直接恢复。
- 不复制 Supabase 密码 Hash、JWT Session 或 Storage 内部策略。
- 国内 `auth_identities`、`auth_email_tokens` 和 `auth_sessions` 使用项目自己的 Schema。
- 业务数据按外键拓扑导入，所有 UUID 保持不变。
- 文件二进制由 COS 工具迁移，PostgreSQL 只保留对象键和业务元数据。
- 每张表校验行数；关键表额外校验主键集合和稳定字段摘要。
- 所有外键孤儿数必须为零；任何计数或摘要不一致都停止切换。

## 6. 回滚边界

解除维护页之前，生产切换可完整回滚：恢复原应用环境、重新启用 Supabase 连接，并保持腾讯云数据库只读用于排查。

解除维护页并允许第一笔腾讯云写入后，不自动切回 Supabase，因为源库已经不再包含新写入。此后出现问题时重新进入维护状态，优先向前修复；若必须回迁，需要先把腾讯云新增数据反向导入 Supabase 并完成单独审核。

Supabase 在切换后保留至少 30 天只读快照。应用和 PM2 环境在切换时立即删除 Supabase 凭据；只读快照所需的恢复凭据由恢复负责人单独保管，不进入应用环境。观察期结束且备份恢复演练通过后，才允许撤销恢复凭据和删除远端资源。

## 7. 全局验收标准

- 生产环境没有 Supabase URL、Anon Key 或 Service Role Key。
- 源码运行路径不导入 Supabase Auth、PostgREST 或 Storage 客户端。
- 腾讯云 PostgreSQL、COS 和 SES 均通过生产烟测。
- 所有数据库表行数、主键集合、关键摘要和外键校验通过。
- 客户、开发者、管理员完整业务流程通过。
- 另一用户不能查看或修改订单、附件、通知、商品私密内容或后台数据。
- 数据库备份、COS 版本/生命周期、日志和告警已经启用。
- `PAYMENT_PROVIDER=mock`，真实资金入口保持关闭。
