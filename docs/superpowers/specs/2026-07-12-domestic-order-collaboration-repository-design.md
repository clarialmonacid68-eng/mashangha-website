# 国内订单协作 Repository 设计

日期：2026-07-12
状态：依据已确认的腾讯云全量国内迁移总体设计执行

## 1. 目标与范围

将参与方订单列表/详情、留言、附件元数据、交付版本、验收/退回和评价迁移到 `OrderRepository`。Supabase 适配器保留生产行为，PostgreSQL 适配器在国内 Schema 上执行显式权限检查与事务。

不包含文件上传/下载签名、COS 对象、争议仲裁、模拟支付结算和后台治理。这些分别属于 Storage、争议、支付和后台批次。

## 2. 边界

`OrderRepository` 返回订单、消息、附件、交付和评价的明确类型，并提供 `createMessage`、`submitDelivery`、`acceptDelivery`、`rejectDelivery`、`createReview`。领域服务负责输入校验和事务成功后的通知，不接收数据库客户端。

所有参与方读取必须在 SQL 中同时验证 Actor 是 customer 或 developer，不能只靠页面先查订单。消息及附件、交付和评价读取也必须通过参与方订单 join，防止通过已知 order_id 越权。

## 3. PostgreSQL 事务

- 留言：锁定未冻结参与方订单，写 message 和全部附件元数据，返回收件人。
- 交付：验证未封禁 developer、锁订单、要求 in_progress，旧 delivery 非 current，计算下一版本，写 delivery/附件、订单改 delivered、写状态历史。
- 验收：验证 customer、锁 delivered 订单，改 accepted、写 accepted_at/version 和状态历史。
- 退回：验证 customer、理由至少 5 字，锁 delivered 订单，改回 in_progress 并写状态历史。
- 评价：验证参与方和未封禁、订单 completed、每位作者仅一次，subject 是另一参与方；依靠唯一约束处理并发重复。

固定错误不泄露记录内容；所有 SQL 参数化，日志不记录留言、交付说明、附件路径或评价正文。

## 4. 入口与验收

迁移订单列表页、订单详情页、消息/交付/验收/退回 API。文件签名 API 保留 Storage Provider 待办，不伪装为 PostgreSQL 能力。真实 PostgreSQL 17 应用账号演练必须从已选标订单开始，验证双方读取、越权读取拒绝、留言附件、两次交付版本、退回后再交付、验收、完成状态测试准备和评价唯一性。生产 PostgreSQL 仍保持门禁。
