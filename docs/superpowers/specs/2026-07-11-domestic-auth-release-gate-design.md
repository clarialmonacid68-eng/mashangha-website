# 国内 Auth 发布门禁修复设计

日期：2026-07-11

状态：作为全量国内迁移的第一个可执行子项目

## 1. 目标

在继续迁移业务数据库前，修复当前 Auth 迁移中的安全和发布顺序问题，并把分散在两个本地分支的交付物收敛为一个可审查事实源。

本阶段只修改 Auth 服务、版本化 SQL、测试和交接文档；不部署应用，不执行生产数据库写入，不修改生产环境变量。

## 2. 当前问题

### 2.1 被禁用账号可被验证链接重新激活

`verify_domestic_email_token()` 当前消费有效验证 Token 后无条件把 identity 更新为 `active`。`resendVerificationEmail()` 也只检查邮箱是否已验证，没有拒绝 `disabled` identity。待验证账号被禁用后，可以通过旧 Token 或重发 Token 自行恢复。

### 2.2 Auth RPC 存在重复定义

`202607100003_domestic_auth_atomic_rpcs.sql` 与 `202607110001_domestic_auth_supabase_bootstrap.sql` 重复定义验证、Session 创建和密码重置函数，但 `password_reset_required` 语义不同。旧文档仍要求手工执行前一个文件，可能覆盖较新的函数实现。

### 2.3 生产事实源未收敛

生产 bootstrap 已执行，但对应提交仍只存在于领先远端的本地分支；生产迁移历史没有与本地版本目录对齐；当前缺少独立的 2026-07-11 bootstrap 执行记录。

### 2.4 切换包未集成

外键切换、回滚、清单和测试位于 `codex/domestic-auth-production-cutover`，比当前集成分支领先六个提交，但尚未合并。

## 3. 安全行为

### 3.1 验证 Token

只有 `status = 'pending_verification'` 且 `email_verified_at is null` 的 identity 可以消费邮箱验证 Token并变为 `active`。

数据库函数必须在同一事务中锁定 Token 和 identity 行，然后再次检查状态：

- Token 不存在、已消费或已过期：返回空结果。
- Identity 已经 `active`：返回空结果，不重放状态变化。
- Identity 为 `disabled`：返回空结果，不消费 Token，不改变账号状态。
- Identity 为 `pending_verification`：消费 Token，设置验证时间并转为 `active`。

应用层 `resendVerificationEmail()` 只允许 `pending_verification` identity；`disabled` 和已验证 identity 均静默返回，避免泄露账号状态。

### 3.2 密码重置和 Session

最终数据库定义必须同时满足：

- `create_domestic_session()` 要求 identity 为 `active`、邮箱已验证、密码 Hash 匹配且 `password_reset_required = false`。
- `reset_domestic_password()` 原子消费 Token、更新密码、设置 `password_reset_required = false` 并撤销全部活动 Session。
- Session 创建与密码重置继续使用同一个 identity 级 advisory lock。

## 4. 迁移文件策略

已经执行或进入历史的迁移文件不作为后续手工运行入口。新增一个前向 hardening 迁移，作为三个 Auth RPC 的最终定义。

文件顺序调整为：

1. `202607110001_domestic_auth_supabase_bootstrap.sql`：已执行的加法式 bootstrap。
2. `202607110002_domestic_auth_release_gate_hardening.sql`：新增，修复验证和密码重置语义。
3. `202607110003_domestic_auth_profiles_cutover.sql`：由尚未执行的 `202607110002_domestic_auth_profiles_cutover.sql` 重命名。

README、Adapter handoff 和生产清单必须统一指向 hardening 迁移，禁止再次把 `202607100003_domestic_auth_atomic_rpcs.sql` 作为生产手工执行入口。全新数据库按版本顺序执行后，最终函数定义必须来自 hardening 迁移。

## 5. 测试设计

新增真实 PostgreSQL 回归场景：

- `pending_verification` + 有效 Token：验证成功并转为 `active`。
- `disabled` + 有效 Token：返回空结果，状态保持 `disabled`，Token 保持未消费。
- 已验证 `active` + 重放 Token：返回空结果，不改变状态。
- 密码重置清除 `password_reset_required` 并撤销旧 Session。
- 密码重置与 Session 创建并发时，最终没有使用旧密码创建的活动 Session。
- 全新迁移链执行后，三个 RPC 都包含 hardening 语义和正确权限。

应用单元测试覆盖 `resendVerificationEmail()` 对 `disabled`、`active` 和 `pending_verification` 三种状态的行为。

## 6. 文档与事实源

新增生产 bootstrap 执行记录，至少包含：

- 执行日期、目标项目标识和执行方式。
- 实际执行文件及 SHA-256。
- 执行前后 identity/profile/role 数量。
- 表、函数、ACL、RLS 和外键只读回查结果。
- 未执行事项和回滚边界。
- Supabase 临时访问令牌最终删除确认状态。

当前只能从已有线程确认的内容必须标记为“线程记录”，没有重新只读回查的内容不得写成当前已验证事实。

## 7. 分支收敛

以 `codex/domestic-auth-production-cutover` 为最新基线完成本阶段修改。验证通过后，通过快进或明确审查的合并方式把它收敛到唯一集成分支。旧 `codex/production-domain-cutover` 不整支合并，只按需重新实现仍有效的 Nginx 和域名文档。

任何推送、Pull Request、生产写入或部署都需要单独执行并报告结果。

## 8. 退出标准

- 被禁用 identity 无法通过验证 Token 恢复为 `active`。
- Auth 三个原子 RPC 只有一个最终迁移定义和一个生产执行入口。
- 真实 PostgreSQL 回归、Auth 单元测试、全量 Vitest、lint、typecheck 和 build 全部通过。
- 切换分支工作树干净，生产清单与 README 不再矛盾。
- 生产 bootstrap 执行记录已进入仓库，但不伪造迁移历史或未复核结果。
- 本阶段没有连接或修改生产数据库。

