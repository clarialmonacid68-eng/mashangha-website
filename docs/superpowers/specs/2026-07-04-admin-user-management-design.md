# 后台用户管理页设计

日期：2026-07-04  
范围：新增后台用户管理页 `/admin/users`  
状态：设计待确认，尚未进入实现

## 目标

新增一个以用户为中心的后台治理页面，让运营管理员可以快速查看用户身份、角色、封禁状态、开发者审核状态，以及该用户关联的全部需求和订单。页面用于排查账号问题、处理风控和客服工单，不作为高权限账号系统或真实资金系统。

## 非目标

第一版不做以下能力：

- 删除用户。
- 修改用户邮箱、密码或 Supabase Auth 身份。
- 直接授予或移除 `admin` 角色。
- 修改订单金额、支付记录、购买记录或历史财务数据。
- 展示或导出 service role key、JWT、商品交付密钥、密码、邮箱确认 token、reset token。
- 批量封禁、批量解封或批量角色调整。

## 页面入口

- 路由：`/admin/users`
- 导航：在 `AdminShell` 中新增“用户管理”。
- 访问控制：沿用现有 `requireAdmin()`。

访问行为：

- 未登录用户访问 `/admin/users`：跳转 `/login`。
- 已登录但非 admin 用户访问 `/admin/users`：跳转 `/workspace/settings`。
- admin 用户访问 `/admin/users`：可查看用户管理页面并执行允许的治理动作。

## 页面结构

### 1. 用户列表

默认展示最近更新的用户，分页或 limit 第一版保持与现有后台列表一致，建议 50 条。

字段：

- 用户 ID。
- 昵称 / `profiles.display_name`。
- 封禁状态 / `profiles.is_suspended`。
- 当前角色集合 / `user_roles.role`。
- 开发者审核状态 / `developer_profiles.review_status`，没有开发者资料时显示“未申请”。
- 最近更新时间 / `profiles.updated_at`。
- 快捷操作：
  - 查看详情。
  - 封禁 / 解封。
  - 跳转查看该用户需求。
  - 跳转查看该用户订单。

### 2. 筛选与搜索

第一版支持：

- 用户 ID 精确查询。
- 昵称模糊查询。
- 角色筛选：customer / developer / admin。
- 封禁状态筛选：全部 / 已封禁 / 正常。
- 开发者状态筛选：未申请 / pending / approved / rejected。

搜索和筛选通过 query string 表达，便于复制链接和后台协作。

### 3. 用户详情

用户详情可以做成同一路由 query 状态，也可以做成 `/admin/users/[id]`。推荐第一版使用 `/admin/users/[id]`，因为“全部需求/订单详情”信息量较大，独立页面更清晰。

详情页区块：

- 基础资料：
  - 用户 ID。
  - 昵称。
  - 封禁状态。
  - 创建/更新时间。
- 角色信息：
  - `user_roles` 全量角色。
  - 是否含 admin，显示高风险标记。
- 开发者资料：
  - 审核状态。
  - headline。
  - skills。
  - rejection reason。
  - reviewed at。
- 近期审计：
  - 最近 20 条该用户作为实体的 audit log。
  - 最近 20 条该用户作为操作者的 audit log。

### 4. 某用户全部需求详情

在用户详情页新增“需求”标签或区块，展示该用户作为客户创建的全部需求。

字段：

- 需求 ID。
- 标题。
- 项目类型。
- 状态。
- 是否暂停。
- 预算区间。
- 创建时间。
- 发布时间。
- 审核备注。
- 关联报价数量。
- 关联订单数量。
- 操作入口：
  - 跳转 `/admin/demands` 并带需求 ID 或关键词。
  - 跳转公开需求页，只有已发布且未暂停时显示。

权限和限制：

- admin 可查看该用户全部需求摘要和审核字段。
- 第一版不在用户详情页直接审核、关闭、暂停需求，避免同一治理动作在多个页面重复实现。
- 需求治理仍在 `/admin/demands` 完成，用户详情只做关联排查和跳转。

### 5. 某用户全部订单详情

在用户详情页新增“订单”标签或区块，展示该用户作为客户或开发者参与的全部订单。

字段：

- 订单 ID。
- 用户在订单中的角色：客户 / 开发者。
- 需求标题。
- 订单状态。
- 金额。
- 是否冻结。
- 支付时间。
- 创建时间。
- 对方用户 ID。
- 是否存在争议。
- 最近交付状态摘要。
- 操作入口：
  - 跳转 `/admin/orders` 并带订单 ID。
  - 跳转 `/workspace/orders/[id]` 不建议给 admin 直接使用，除非已有 admin 视角支持。

权限和限制：

- admin 可查看该用户参与的全部订单摘要、冻结状态和争议摘要。
- 第一版不在用户详情页直接冻结/解冻订单，避免分散财务治理动作。
- 订单治理仍在 `/admin/orders` 完成。
- 不展示订单附件下载直链，不展示私密交付内容全文。

## 治理动作

第一版只允许：

- 封禁用户。
- 解封用户。

动作规则：

- 必须填写备注。
- 只更新 `profiles.is_suspended`。
- 必须写入 `audit_logs`。
- 复用现有 `setUserSuspension()`。
- 封禁只阻止后续活动，不修改历史订单、支付、购买和争议记录。

审计动作：

- `user.suspend`
- `user.unsuspend`

## 数据访问设计

新增只读查询建议放在 `lib/domain/admin/queries.ts`：

- `listAdminUsers(service, filters)`
- `getAdminUserDetail(service, userId)`
- `listAdminUserDemands(service, userId)`
- `listAdminUserOrders(service, userId)`
- `listAdminUserAuditLogs(service, userId)`

服务端页面流程：

1. 页面先调用 `requireAdmin()`。
2. 创建 service-role client。
3. 调用 admin query 函数读取列表或详情。
4. 页面只负责展示和表单提交。
5. 写动作调用 `setUserSuspension()`。
6. action 完成后 `revalidatePath()` 并 redirect 回当前用户页。

## 权限矩阵

| 能力 | 未登录 | 普通用户 | 开发者 | 管理员 |
| --- | --- | --- | --- | --- |
| 访问 `/admin/users` | 否，跳 `/login` | 否，跳 `/workspace/settings` | 否，跳 `/workspace/settings` | 是 |
| 查看用户列表 | 否 | 否 | 否 | 是 |
| 查看用户详情 | 否 | 否 | 否 | 是 |
| 查看某用户全部需求 | 否 | 否 | 否 | 是 |
| 查看某用户全部订单摘要 | 否 | 否 | 否 | 是 |
| 封禁/解封用户 | 否 | 否 | 否 | 是，必须备注 |
| 修改 admin 角色 | 否 | 否 | 否 | 否，第一版不支持 |
| 修改邮箱/密码 | 否 | 否 | 否 | 否 |
| 修改历史支付/订单金额 | 否 | 否 | 否 | 否 |

## UI 原则

- 页面保持现有后台风格，使用列表、状态标签、详情区块和简短表单。
- 不做营销式大卡片，不做复杂图表。
- 高风险信息用明显状态标记：已封禁、含 admin 角色、存在争议、订单冻结。
- 治理按钮必须靠近备注输入，避免误点。
- 需求和订单列表以可扫描表格或紧凑卡片展示，优先显示状态和关联入口。

## 错误处理

- 缺少备注：跳回当前页并显示 `error=missing_note`。
- 用户不存在：显示空状态或 404 风格提示，不暴露内部错误。
- 数据库查询失败：抛出错误交给 Next 错误边界；同时后续可接入业务日志。
- 封禁/解封失败：保留当前页面状态，并显示错误 query。

## 测试计划

单元测试：

- `listAdminUsers` 能按用户 ID、昵称、角色、封禁状态、开发者状态构建查询。
- `listAdminUserDemands` 查询指定 customer_id 的全部需求。
- `listAdminUserOrders` 查询 customer_id 或 developer_id 等于目标用户的全部订单。
- `setUserSuspension` 已有覆盖；如缺少 redirect/action 测试，补页面 action 的 missing note 测试。

组件/页面测试：

- admin 导航出现“用户管理”。
- 用户列表展示角色、封禁状态、开发者状态。
- 用户详情展示需求和订单区块。

E2E：

- admin 可进入 `/admin/users`。
- 非 admin 访问 `/admin/users` 被拦截。
- admin 可封禁测试用户并看到 audit log。
- admin 可在详情页看到该测试用户创建的需求和参与的订单摘要。

## 上线验收

通过标准：

- admin 账号可访问用户管理页。
- 非 admin 账号不能访问。
- 能查到测试用户详情。
- 能查看该用户全部测试需求和订单摘要。
- 封禁/解封测试用户必须写入 audit log。
- 不展示敏感 token、密码、service role key、交付密钥。

阻断上线：

- 非 admin 可访问用户管理页。
- 封禁/解封不写 audit log。
- 页面暴露敏感凭据或交付密钥。
- 用户详情页允许修改历史订单金额或支付记录。
