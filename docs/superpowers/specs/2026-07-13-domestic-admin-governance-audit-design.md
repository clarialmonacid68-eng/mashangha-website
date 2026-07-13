# 国内后台治理与审计 Repository 设计

日期：2026-07-13

状态：方案 A 已确认，待实施

## 1. 目标

把剩余后台用户治理、风险查询、审计查询、需求审核、开发者审核和订单冻结路径迁移到可切换 Repository，使 `DATA_BACKEND=postgres` 时七个剩余后台页面不再访问 Supabase。

本批次完成后：

- `/admin/users`、`/admin/users/[id]`、`/admin/risk`、`/admin/audit`、`/admin/demands`、`/admin/developers` 和 `/admin/orders` 不再创建 Supabase 服务端客户端。
- 每个后台 Repository 方法接收显式 `adminId`，数据库再次验证管理员角色和账号状态。
- PostgreSQL 治理写入在同一事务内完成权限检查、目标锁定、状态修改和审计写入。
- 管理员不能封禁自己，也不能封禁系统中的最后一个正常管理员。
- 异常付款人工核对只写审计日志，不修改付款、退款或分账记录。
- 后台退款继续使用已完成的 `FinancialRepository`，不在本批重写。

## 2. 当前状态

已经迁移：

- 国内 Request Actor 和 `requireAdmin()` 已是后台请求身份来源。
- 商品和争议后台页面已使用各自 PostgreSQL Repository。
- 历史模拟退款已使用 `FinancialRepository`。
- 国内 Schema 已包含 `profiles`、`user_roles`、`audit_logs`、`demands`、`developer_profiles`、`orders`、`payments` 等所需表和外键。

仍需处理：

- 用户列表、详情、封禁和用户关联数据仍通过 `lib/domain/admin/queries.ts` 访问 Supabase。
- 风险页的封禁用户、异常付款和人工核对仍依赖 Supabase。
- 审计页仍直接创建 Supabase 服务端客户端。
- 需求、开发者和订单后台页面仍通过 Supabase 版 `admin/governance.ts` 与 `admin/queries.ts` 操作。
- `lib/security/audit.ts` 的独立 `writeAuditLog` 仍直接写 Supabase。

## 3. 采用架构

采用按领域归属迁移，不创建包含所有后台业务的巨型 Repository：

```text
Admin Page / Server Action
          |
          v
requireAdmin() -> explicit adminId
          |
          v
Domain Service / Admin Facade
          |
          +-- AdminRepository: users, risk, audit, payment review
          +-- DemandRepository: admin demand list/review/suspension
          +-- DeveloperRepository: admin list/review
          `-- OrderRepository: admin list/freeze
                         |
                         v
               Supabase or PostgreSQL adapter
```

`lib/domain/admin/queries.ts` 和 `lib/domain/admin/governance.ts` 保留页面友好的函数名，但改成后端中立服务层，不再接收 Supabase 客户端。领域专属操作委托对应领域 Repository。

## 4. AdminRepository 边界

新增 `lib/domain/admin/repository.ts`，负责通用后台读模型和用户/风险/审计操作：

```ts
type AdminRepository = {
  getUserDetail(adminId: string, userId: string): Promise<AdminUser | null>;
  listUsers(adminId: string, filters: AdminUserFilters): Promise<AdminUser[]>;
  listUserDemands(adminId: string, userId: string): Promise<AdminUserDemand[]>;
  listUserOrders(adminId: string, userId: string): Promise<AdminUserOrder[]>;
  listAuditLogs(adminId: string, filters?: AdminAuditFilters): Promise<AdminAuditLog[]>;
  listSuspendedProfiles(adminId: string): Promise<SuspendedProfile[]>;
  listAbnormalPayments(adminId: string): Promise<AbnormalPayment[]>;
  setUserSuspension(input: UserSuspensionInput): Promise<void>;
  recordPaymentReview(input: PaymentReviewInput): Promise<void>;
  writeAudit(input: AuditWriteInput): Promise<void>;
};
```

固定读取限制：

- 用户、需求、订单和普通治理列表最多 50 条。
- 风险列表最多 20 条。
- 全局审计最多 100 条；单用户相关审计最多 40 条。
- 所有筛选参数化；关键词去除首尾空白并转义 `%`、`_` 和反斜杠。
- 用户详情不存在时返回 `null`。
- 审计元数据只对已验证管理员返回，不进入业务日志。

## 5. 领域 Repository 扩展

### DemandRepository

增加：

- `listAdmin(adminId)`
- `reviewAdmin(adminId, demandId, decision, note)`
- `setAdminSuspended(adminId, demandId, suspended, note)`

审核只允许 `pending_review` 需求。批准写入 `published` 和 `published_at`；拒绝写入 `closed` 并清空发布时间。状态修改与 `demand.approve`、`demand.reject`、`demand.suspend` 或 `demand.resume` 审计在同一 PostgreSQL 事务内。

### DeveloperRepository

增加：

- `listAdmin(adminId)`
- `reviewAdmin(adminId, developerId, decision, note)`

审核只允许 `pending` 开发者资料。批准写入 `approved` 并清空拒绝原因；拒绝写入 `rejected` 和原因。审核时间与 `developer.approve` 或 `developer.reject` 审计在同一事务内。

开发者页需要的最近审核备注通过 `AdminRepository.listAuditLogs(adminId, { entityType: "developer_profile", limit: 100 })` 获取。

### OrderRepository

增加：

- `listAdmin(adminId)`
- `setAdminFrozen(adminId, orderId, frozen, note)`

冻结或解冻只修改 `orders.is_frozen`，不修改订单状态、付款、退款、分账或历史金额。状态与 `order.freeze` 或 `order.unfreeze` 审计在同一事务内。

## 6. PostgreSQL 管理员校验

每个 PostgreSQL 后台方法必须在 SQL 内验证：

- `profiles.id = adminId`
- `profiles.is_suspended = false`
- `user_roles.role = 'admin'`

写操作在事务内锁定管理员资料和目标行。页面的 `requireAdmin()` 只负责请求级跳转，不能替代 Repository 权限校验。

无权限统一返回领域稳定错误，例如 `admin_forbidden`、`demand_admin_forbidden`、`developer_admin_forbidden` 或 `order_admin_forbidden`，不暴露数据库错误文本。

## 7. 用户封禁安全规则

`setUserSuspension` 的 PostgreSQL 事务固定执行：

1. 锁定并验证操作管理员。
2. 锁定目标用户资料。
3. 拒绝 `adminId === userId` 的封禁请求；管理员可以解封自己以外的账号，但已封禁管理员无法建立有效请求 Actor。
4. 如果目标具有管理员角色且本次要封禁，锁定全部管理员角色和资料行，统计正常管理员。
5. 正常管理员数量小于或等于 1 时拒绝操作，返回 `admin_last_active_admin_required`。
6. 修改 `profiles.is_suspended`。
7. 写入 `user.suspend` 或 `user.unsuspend` 审计，元数据只包含清理后的原因。
8. 提交事务后记录不含备注正文的业务事件。

普通用户封禁只阻止后续登录和业务动作，不删除 Session、历史订单、需求、通知或财务数据。现有认证层会把已封禁 Profile 视为不可用身份。

## 8. 异常付款人工核对

`recordPaymentReview` 只允许对存在且状态为 `failed` 或 `closed` 的付款记录写入 `payment.manual_review` 审计。

该操作禁止：

- 修改付款状态、金额、Provider 字段或时间戳。
- 创建退款或分账。
- 调用支付 Provider。
- 恢复付款 API。

审计写入前在同一事务内锁定付款记录并验证状态。

## 9. Supabase 过渡适配

为每个新增契约保留 Supabase 适配器，确保 `DATA_BACKEND=supabase` 下现有测试与迁移期行为可运行。页面和服务必须显式依赖 Repository，不得直接引用适配器或 Supabase 类型。

Supabase 不支持本项目原生 PostgreSQL 事务封装，因此只作为过渡兼容实现；最终验收以 PostgreSQL 事务测试和一次性 PostgreSQL 17 演练为准。

## 10. 服务与页面迁移

页面改造后：

- `requireAdmin()` 返回的 `admin.id` 传给每个列表和治理函数。
- 页面不导入 `createServiceClient`、Supabase 客户端或 `.from()` 查询。
- `admin/queries.ts` 负责过滤规范化和读方法委托。
- `admin/governance.ts` 负责备注/决策验证、Repository 委托和成功后的业务事件。
- `lib/security/audit.ts` 的 `requireAdmin()` 保持不变；`writeAuditLog()` 改为委托 `AdminRepository.writeAudit()`。
- 商品、争议和退款页面保持已迁移实现，不重新接入 AdminRepository。

## 11. 错误与审计边界

- 所有高风险动作要求非空、去除首尾空白后的原因。
- 目标不存在、状态不允许、管理员无权、自我封禁和最后管理员保护使用稳定错误码。
- 状态修改成功但审计失败时，PostgreSQL 事务整体回滚。
- 审计成功但状态修改失败时不得留下孤立审计。
- 日志只记录操作名、目标 ID、安全错误码和耗时，不记录审核备注、用户私密资料或审计元数据。
- 管理员列表只返回页面需要的明确字段，不使用 `select *`。

## 12. 测试与验收

单元测试覆盖：

- Repository 工厂按 `DATA_BACKEND` 选择适配器，并保留生产 PostgreSQL 防误切保护。
- 用户筛选、详情、关联需求/订单、审计和风险列表全部参数化且有固定上限。
- 非管理员和封禁管理员被拒绝。
- 自我封禁、最后管理员封禁、目标不存在和空备注被拒绝。
- 用户封禁、需求审核/暂停、开发者审核、订单冻结均验证状态与审计原子性。
- 人工付款核对不包含付款 `update`、退款 `insert` 或 Provider 调用。
- 七个剩余后台页面和 `lib/security/audit.ts` 不再包含 Supabase 数据访问。

本地 PostgreSQL 17 演练覆盖：

1. 创建两个管理员、普通用户、开发者、需求、订单和一条历史异常付款夹具。
2. 验证非管理员不能读取后台数据或执行治理。
3. 验证管理员不能封禁自己，且不能封禁最后一个正常管理员。
4. 验证普通用户封禁/解封与审计同事务完成。
5. 验证需求审核/暂停、开发者审核和订单冻结均产生对应审计。
6. 验证异常付款人工核对只增加审计，付款稳定字段摘要不变。
7. 验证任一失败事务不留下状态或审计残片。

最终运行 lint、类型检查、全量测试、生产构建、一次性 PostgreSQL 演练和 `git diff --check`，把精确数量写入交接文档。

## 13. 明确不做

- 不新增管理员角色授予或撤销界面。
- 不删除用户、订单、需求、付款或审计日志。
- 不恢复真实付款、退款或分账。
- 不迁移 COS 或腾讯云 SES。
- 不连接生产、不切换生产 `DATA_BACKEND`、不部署、不推送远端。

## 14. 后续范围

本批完成后，数据库业务 Repository 迁移进入全站残留扫描；随后处理 COS、SES 和全站切换预演。正式生产切换仍需在已批准的 6 至 12 小时维护窗口中单独执行。
