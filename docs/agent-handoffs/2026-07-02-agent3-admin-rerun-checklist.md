# Agent 3 后台复跑清单

日期：2026-07-02  
执行人：Agent 3  
环境：生产站点 / 生产 Supabase  
状态：等待验收负责人提供生产管理员测试账号、非管理员测试账号、测试数据或允许创建测试数据的通道。  

## 使用边界

- 只使用测试账号和测试数据。
- 不删除数据。
- 不改 RLS policy。
- 不重跑迁移。
- 不伪造迁移历史。
- 不对真实用户、真实需求、真实开发者、真实商品、真实订单做审核或治理动作。
- 每个后台动作必须填写明确测试备注，格式建议：`Agent3 YYYY-MM-DD <动作> 测试`。
- 每个动作后必须检查对应 `audit_logs` 行。

## 复跑前置条件

验收负责人需要提供或确认：

- 管理员测试账号：
  - email：
  - 登录方式：
  - 是否已确认拥有 `admin` role：
- 非管理员测试账号：
  - email：
  - role：customer 或 developer
  - 是否可正常登录：
- 测试需求：
  - id：
  - 初始状态：建议 `pending_review`
  - 是否允许暂停/恢复：
- 测试开发者：
  - user_id：
  - 初始状态：建议 `pending`
- 测试商品：
  - id：
  - seller_id：
  - 初始状态：建议 `pending_review`
  - 是否允许暂停/恢复：
- 测试订单/争议/异常支付：
  - order_id：
  - dispute_id：
  - payment_id：
  - 初始状态与允许动作：

## 1. 管理员后台页面访问

用管理员测试账号登录 `https://www.mshcode.com/login` 后逐页访问：

| 页面 | Expected | 实际结果 | 证据 |
| --- | --- | --- | --- |
| `/admin` | 显示“运营后台”，无 500/空白 |  |  |
| `/admin/demands` | 显示“需求审核”，可见测试需求或空状态 |  |  |
| `/admin/developers` | 显示“开发者审核”，可见测试开发者或空状态 |  |  |
| `/admin/products` | 显示“AI 应用市场审核”，可见测试商品或空状态 |  |  |
| `/admin/orders` | 显示“订单中心”，无 500/空白 |  |  |
| `/admin/disputes` | 显示“争议中心”，无 500/空白 |  |  |
| `/admin/risk` | 显示“风控基础”，无 500/空白 |  |  |
| `/admin/audit` | 显示“审计日志”，无 500/空白 |  |  |

记录：

- 浏览器：
- 时间：
- 是否出现 hydration error / 控制台错误：
- 是否出现 500、404、无限重定向、空白页：

## 2. 需求审核

测试数据要求：

- 使用测试需求，初始状态建议 `pending_review`。
- 不使用真实客户需求。

步骤：

1. 登录管理员账号。
2. 打开 `/admin/demands`。
3. 找到测试需求。
4. 在审核备注填写：`Agent3 2026-07-02 demand approve test`。
5. 点击“发布”。
6. 记录页面跳转是否包含 `?reviewed=<demand_id>`。
7. 检查测试需求状态是否变为 `published`，`published_at` 是否有值，`review_notes` 是否为测试备注。
8. 检查 `audit_logs` 是否有：
   - `action = demand.approve`
   - `entity_type = demand`
   - `entity_id = <demand_id>`
   - `metadata.note` 为测试备注。

结果记录：

| demand_id | 初始状态 | 动作后状态 | audit action | 结果 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## 3. 需求暂停 / 恢复

测试数据要求：

- 使用测试需求。
- 优先使用上一步已发布测试需求。

步骤：

1. 打开 `/admin/demands`。
2. 找到测试需求。
3. 在暂停/恢复原因填写：`Agent3 2026-07-02 demand suspend test`。
4. 点击“暂停下架”。
5. 检查 `is_suspended = true`。
6. 检查 `audit_logs` 是否有 `demand.suspend`。
7. 再填写：`Agent3 2026-07-02 demand resume test`。
8. 点击“恢复展示”。
9. 检查 `is_suspended = false`。
10. 检查 `audit_logs` 是否有 `demand.resume`。

结果记录：

| demand_id | suspend ok | resume ok | audit suspend | audit resume | 结果 |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

## 4. 开发者审核

测试数据要求：

- 使用测试开发者资料，初始 `review_status = pending`。
- 不使用真实开发者资料。

步骤：

1. 打开 `/admin/developers`。
2. 找到测试开发者。
3. 审核备注填写：`Agent3 2026-07-02 developer approve test`。
4. 点击“通过”。
5. 检查 `developer_profiles.review_status = approved`。
6. 检查 `reviewed_at` 是否有值。
7. 检查 `audit_logs` 是否有：
   - `action = developer.approve`
   - `entity_type = developer_profile`
   - `entity_id = <developer_user_id>`
   - `metadata.note` 为测试备注。

结果记录：

| developer_user_id | 初始状态 | 动作后状态 | audit action | 结果 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## 5. 产品审核

测试数据要求：

- 使用测试商品，初始 `status = pending_review`。
- 测试商品必须属于测试开发者。
- 不使用真实商品。

步骤：

1. 打开 `/admin/products`。
2. 找到测试商品。
3. 审核备注填写：`Agent3 2026-07-02 product approve test`。
4. 点击“通过上架”。
5. 检查 `products.status = published`。
6. 检查 `published_at` 是否有值。
7. 检查 `audit_logs` 是否有：
   - `action = product.approve`
   - `entity_type = product`
   - `entity_id = <product_id>`
   - `metadata.note` 为测试备注。
8. 打开 `/products`，确认测试商品可见。

结果记录：

| product_id | 初始状态 | 动作后状态 | audit action | `/products` 可见 | 结果 |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

## 6. 产品暂停 / 恢复

测试数据要求：

- 使用测试商品。
- 优先使用上一步已发布测试商品。

步骤：

1. 打开 `/admin/products`。
2. 找到测试商品。
3. 下架/恢复原因填写：`Agent3 2026-07-02 product suspend test`。
4. 点击“下架”。
5. 检查 `products.is_suspended = true`。
6. 检查 `audit_logs` 是否有 `product.suspend`。
7. 打开 `/products`，确认测试商品不可见。
8. 再填写：`Agent3 2026-07-02 product resume test`。
9. 点击“恢复上架”。
10. 检查 `products.is_suspended = false`。
11. 检查 `audit_logs` 是否有 `product.resume`。
12. 打开 `/products`，确认测试商品重新可见。

结果记录：

| product_id | suspend ok | resume ok | audit suspend | audit resume | 公开页行为 | 结果 |
| --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |

## 7. 订单页检查

步骤：

1. 打开 `/admin/orders`。
2. 确认页面无 500/空白。
3. 找到测试订单。
4. 若允许冻结/解冻测试：
   - 填写 `Agent3 2026-07-02 order freeze test`，点击“冻结订单”。
   - 检查 `orders.is_frozen = true`。
   - 检查 `audit_logs.action = order.freeze`。
   - 填写 `Agent3 2026-07-02 order unfreeze test`，点击“解除冻结”。
   - 检查 `orders.is_frozen = false`。
   - 检查 `audit_logs.action = order.unfreeze`。
5. 若测试订单处于 `refund_review`，只有在验收负责人明确允许时才执行模拟退款。

结果记录：

| order_id | 页面可访问 | freeze/unfreeze 是否执行 | audit 检查 | 结果 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## 8. 争议页检查

步骤：

1. 打开 `/admin/disputes`。
2. 确认页面无 500/空白。
3. 找到测试争议。
4. 仅在验收负责人明确指定测试争议和允许裁决时执行：
   - 继续履约：检查 `dispute.resolve_continue`。
   - 验收结算：检查 `dispute.resolve_accept`。
   - 全额退款：检查 `dispute.resolve_refund`，订单应进 `refund_review`。
5. 每个裁决都必须填写裁决说明。

结果记录：

| dispute_id | decision | order 状态变化 | dispute 状态变化 | audit action | 结果 |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

## 9. 风控页检查

步骤：

1. 打开 `/admin/risk`。
2. 确认页面无 500/空白。
3. 若验收负责人提供测试用户：
   - 填写用户账号 ID。
   - 操作原因填写 `Agent3 2026-07-02 user suspend test`。
   - 点击“封禁用户”。
   - 检查 `profiles.is_suspended = true`。
   - 检查 `audit_logs.action = user.suspend`。
   - 操作原因填写 `Agent3 2026-07-02 user unsuspend test`。
   - 点击“解封用户”。
   - 检查 `profiles.is_suspended = false`。
   - 检查 `audit_logs.action = user.unsuspend`。
4. 若存在测试异常支付：
   - 人工核对结论填写 `Agent3 2026-07-02 payment manual review test`。
   - 点击“标记已人工核对”。
   - 检查 `audit_logs.action = payment.manual_review`。

结果记录：

| entity | action | 状态变化 | audit action | 结果 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## 10. Audit Log 检查

每个后台动作后检查 `/admin/audit` 和生产只读 SQL 结果。

页面检查：

- `/admin/audit` 可访问。
- 新动作出现在审计列表中。
- action、entity type、entity id、actor id 和 note 可追踪。

SQL 检查模板（只读）：

```sql
select
  id,
  action,
  actor_id,
  entity_type,
  entity_id,
  metadata,
  created_at
from public.audit_logs
where created_at >= now() - interval '2 hours'
  and action in (
    'demand.approve',
    'demand.suspend',
    'demand.resume',
    'developer.approve',
    'product.approve',
    'product.suspend',
    'product.resume',
    'order.freeze',
    'order.unfreeze',
    'dispute.resolve_continue',
    'dispute.resolve_accept',
    'dispute.resolve_refund',
    'user.suspend',
    'user.unsuspend',
    'payment.manual_review'
  )
order by created_at desc
limit 100;
```

## 11. 非管理员不能访问后台

测试数据要求：

- 使用已登录的非管理员测试账号。
- 不使用管理员账号。

步骤：

1. 登录非管理员测试账号。
2. 依次访问：
   - `/admin`
   - `/admin/demands`
   - `/admin/developers`
   - `/admin/products`
   - `/admin/orders`
   - `/admin/disputes`
   - `/admin/risk`
   - `/admin/audit`
3. Expected：
   - 不显示后台页面内容。
   - 跳转 `/workspace/settings` 或 `/login`。
   - 不出现 500。

结果记录：

| 页面 | final URL | 是否显示后台内容 | 结果 |
| --- | --- | --- | --- |
| `/admin` |  |  |  |
| `/admin/demands` |  |  |  |
| `/admin/developers` |  |  |  |
| `/admin/products` |  |  |  |
| `/admin/orders` |  |  |  |
| `/admin/disputes` |  |  |  |
| `/admin/risk` |  |  |  |
| `/admin/audit` |  |  |  |

## 12. 复跑结论模板

复跑完成后追加：

```md
## 复跑结论

日期：
执行人：
管理员测试账号：
非管理员测试账号：

- 通过：
- 阻断：
- 非阻断风险：

### 动作汇总

| 动作 | 测试对象 | 页面结果 | 数据结果 | audit 结果 | 结论 |
| --- | --- | --- | --- | --- | --- |
| 需求审核 |  |  |  |  |  |
| 需求暂停/恢复 |  |  |  |  |  |
| 开发者审核 |  |  |  |  |  |
| 产品审核 |  |  |  |  |  |
| 产品暂停/恢复 |  |  |  |  |  |
| 订单检查 |  |  |  |  |  |
| 争议检查 |  |  |  |  |  |
| 风控检查 |  |  |  |  |  |
| 非管理员后台访问 |  |  |  |  |  |
```
