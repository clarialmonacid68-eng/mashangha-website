# 国内通知与设置 Repository 设计

日期：2026-07-13

状态：方案 A 已确认，待实施

## 1. 目标

把站内通知的有效读写路径迁移到可切换的 `NotificationRepository`，使 `DATA_BACKEND=postgres` 时只访问国内 PostgreSQL；同时清理设置域已不再使用的 Supabase 查询残留。

本批次完成后：

- 工作台通知页不再创建 Supabase 服务端客户端。
- 订单、交付、争议和历史线下财务流程产生的站内通知可写入国内 PostgreSQL。
- 每个用户只能读取自己的通知。
- 重复业务事件不会生成重复通知。
- 通知写入失败不会回滚已经完成的主业务操作，但会记录安全日志。
- 设置页继续只使用国内 Request Actor 和安全 Cookie，不创建新的设置表。

## 2. 当前状态

- `public.notifications` 已存在于国内 Schema，包含接收人、操作者、事件键、事件类型、正文、元数据、已读时间和创建时间。
- `(recipient_id, event_key)` 已有唯一约束，可作为幂等边界。
- `lib/notifications/repository.ts` 当前直接创建 Supabase 客户端，通知写入仍依赖 Supabase 环境变量。
- `lib/domain/notifications/queries.ts` 和通知页面当前直接使用 Supabase 查询对象。
- 设置页面已经使用 `requireRequestActor()` 获取国内身份，并用 HTTP-only Cookie 保存当前工作台视角。
- `lib/domain/settings/queries.ts` 中两个 Supabase 查询已无运行调用方，属于迁移前残留。

## 3. 采用方案

采用渐进式 Repository 适配：保留 Supabase 适配器作为过渡实现，新增 PostgreSQL 适配器，并由 `DATA_BACKEND` 工厂选择。通知页面和业务通知助手只依赖 Repository 契约，不感知数据库供应商。

不采用以下方案：

- 只迁移通知页面读取：业务事件仍会把通知写入 Supabase，不能形成国内闭环。
- 本批次引入队列或 Outbox：当前通知是业务提交后的尽力发送，直接增加消息基础设施会扩大迁移范围；可靠队列可在国内主链路稳定后单独设计。

## 4. Repository 契约

`NotificationRepository` 保留现有 `createInApp(event)`，并增加：

```ts
listForRecipient(recipientId: string, limit?: number): Promise<InAppNotification[]>;
```

固定语义：

- `createInApp` 使用 `(recipient_id, event_key)` 幂等写入并返回最终数据库行。
- 相同接收人和事件键重复调用时不新增行，也不把旧通知替换成另一份内容。
- `listForRecipient` 必须以显式 `recipientId` 过滤，按 `created_at desc` 排序，最多返回 50 条。
- 返回值统一使用 `InAppNotification` 的 camelCase 字段，不把数据库行形状泄漏给页面。

## 5. PostgreSQL 实现

新增 `PostgresNotificationRepository`，使用现有原生 `pg` 连接池：

- 写入前确认接收人是存在且未封禁的账号。
- 非空操作者必须是存在的账号；系统事件使用 `null`，不使用伪造 UUID 或字符串身份。
- `insert ... on conflict (recipient_id, event_key) do nothing returning ...` 处理首次写入。
- 冲突时按同一接收人和事件键读取原记录并返回。
- 用户列表查询只选择页面和领域类型需要的字段，不联查其他用户数据。
- PostgreSQL 错误转换为稳定的 `notification_*` 错误，并记录操作名、耗时和安全错误码。

本批次不提供管理员跨用户通知查询，不增加删除通知或批量修改功能。

## 6. Supabase 过渡实现

现有 `SupabaseNotificationRepository` 移到独立适配器文件并实现相同契约：

- 保留 `recipient_id,event_key` 去重语义。
- 列表查询显式限制接收人、字段、顺序和数量。
- 现有 Supabase 专用测试通过显式注入适配器，不依赖全局后端选择。

`lib/notifications/repository.ts` 只负责工厂、兼容导出和尽力写入助手，不再直接包含 Supabase 查询实现。

## 7. 运行数据流

读取路径：

```text
通知页面 -> Request Actor -> NotificationRepository.listForRecipient(actor.id)
         -> Supabase 或国内 PostgreSQL -> 仅返回该用户通知
```

写入路径：

```text
业务事务成功提交 -> createServiceInAppNotification(event)
               -> DATA_BACKEND Repository -> 幂等写入站内通知
               -> 失败时记录日志，不反向撤销主业务事务
```

Repository 工厂创建也包含在尽力写入错误边界中，数据库配置错误不得让已经成功的订单、交付或争议动作对用户返回失败。

## 8. 设置域处理

设置页当前实现已经符合国内迁移目标：

- 身份、角色和开发者审核状态来自国内 Request Actor。
- 当前工作台选择存放在 HTTP-only、`SameSite=Lax` Cookie 中。
- Cookie 只选择视角，不授予新角色；服务端继续按 Actor 权限校验。

因此本批次只删除无调用方的 `lib/domain/settings/queries.ts` 及对应 Supabase 查询测试。不会新增通知偏好、个人资料编辑、手机号修改或数据库设置表。

## 9. 错误与安全边界

- 通知页面读取失败按现有服务器错误边界处理，不降级为其他用户数据或 Supabase 旁路读取。
- 通知写入继续是主业务提交后的尽力操作；失败记录 `notification.create_failed`，日志不得包含正文或完整元数据。
- 接收人不存在或已封禁时拒绝写入。
- 页面、Repository 和日志都不得泄漏其他接收人的通知。
- 不把邮件发送并入数据库事务。
- 真实支付、退款和分账保持关闭；本批次不恢复任何资金通知入口。
- 不连接生产、不切换生产 `DATA_BACKEND`、不推送远端。

## 10. 测试与验收

单元测试覆盖：

- 工厂按 `DATA_BACKEND` 选择适配器，并保留生产 PostgreSQL 防误切保护。
- Supabase 与 PostgreSQL 都按接收人列出最多 50 条通知。
- PostgreSQL 首次写入、重复事件返回原记录、无效接收人拒绝和 SQL 参数化。
- 通知助手在 Repository 创建或写入失败时记录日志且不抛给主业务调用方。
- 通知页面不再包含 `createServiceClient` 或 Supabase 数据访问。
- 设置页仍只使用国内 Actor；旧设置查询文件已删除。

本地 PostgreSQL 17 演练覆盖：

1. 创建两个有效用户和一个封禁用户。
2. 用户 A 创建一条通知并重复提交同一事件。
3. 断言数据库只有一行且返回同一通知 ID。
4. 为用户 B 创建通知，断言 A 与 B 只能读取自己的数据。
5. 断言不存在接收人和封禁接收人均被拒绝。
6. 断言演练不创建付款、退款或分账记录。

最终运行 lint、类型检查、全量测试、生产构建、一次性 PostgreSQL 演练和 `git diff --check`，记录精确数量到交接文档。

## 11. 后续范围

本批完成后，下一批进入通用后台治理与审计 Repository；随后单独完成 COS、SES 和全站切换预演。腾讯云 SES 的真实邮件投递不属于本设计。
