# 国内争议 Repository 本地演练手册

日期：2026-07-12

## 用途

验证国内 PostgreSQL 应用账号能够安全执行争议开启、参与方读取、证据元数据读取、管理员列表和裁决事务。

本手册仅用于本地一次性 Docker 数据库，不连接生产、远端数据库或真实 COS/支付服务。

## 前置条件

- Docker Desktop 可用。
- 项目依赖已安装。
- 本机可拉取锁定摘要的 PostgreSQL 17 Alpine 镜像。

## 执行

```bash
pnpm run db:domestic:rehearse-disputes
```

脚本会自动：

1. 创建随机命名的 PostgreSQL 17 容器和随机本地端口。
2. 创建迁移账号与应用账号。
3. 应用 `0001`、`0002` 国内数据库迁移。
4. 仅通过应用账号运行争议集成测试。
5. 删除一次性容器。

## 成功输出

```text
domestic_dispute_rehearsal_passed
role=application participant_scope=verified evidence_scope=verified ruling_atomicity=verified audit=verified
```

## 安全保护

- 测试连接只允许 `localhost`、`127.0.0.1` 或 `::1`。
- 数据库名必须为 `mshcode_domestic_dispute_test`。
- URL 不允许查询参数。
- 容器在成功或失败时都会尝试删除。
- 不接受生产确认参数，也没有远端部署步骤。

## 不包含内容

- 证据文件上传、下载和 COS 签名。
- 支付渠道退款请求与回调。
- 生产后端切换和数据迁移窗口操作。

失败时保留命令输出，先定位迁移、权限或事务断言，不要改用生产数据库复现。
