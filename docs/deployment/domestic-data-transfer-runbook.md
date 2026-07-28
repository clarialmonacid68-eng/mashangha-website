# 国内数据库数据迁移与校验 Runbook

日期：2026-07-12

范围：在批准的 6 至 12 小时维护窗口内，从停止写入后的源 PostgreSQL 生成只读快照归档，原子导入全新国内 PostgreSQL 空库，并以行数、主键摘要、全字段摘要和外键检查决定是否允许切换。COS 对象二进制由独立对象迁移门禁先完成；本文不部署应用，不启用真实支付，也不自行授权生产操作。

## 1. 当前状态

本地 PostgreSQL 17 双数据库演练已通过，生产导出和生产导入尚未执行。只有项目负责人明确批准具体生产窗口、源库和目标库后，才可执行第 5 至第 7 节。

迁移 24 张持久表，严格顺序记录在 `scripts/domestic-db/lib/data-catalog.mjs`。以下临时 Auth 状态不迁移：

- `auth_email_tokens`
- `auth_sessions`

切换后所有用户需要重新登录。若账号被标记为 `password_reset_required`，按国内 Auth 流程重置密码；不得迁移 Supabase JWT、会话或 Supabase Auth 密码哈希。

## 2. 安全边界

- 源库导出事务固定为 `REPEATABLE READ READ ONLY`。
- 目标库必须已经应用不可变的 `0001`、`0002`，且 26 张数据表全部为空。
- 导入先校验归档 SHA-256，再连接目标；全部表在一个事务中导入，任一错误整体回滚。
- UUID、bigint、timestamp、enum、array、JSONB 等均使用 PostgreSQL 文本表示，不经过 JavaScript 数值转换。
- 归档目录权限为 `0700`，文件为 `0600`；归档不得进入 Git、聊天、工单附件或普通对象存储桶。
- 归档必须位于中国大陆区域的加密磁盘或经批准的加密存储中，单独控制访问并记录读取审计。
- 数据库迁移不包含对象二进制。COS 对象清单和对象摘要必须由独立流程验收。
- `PAYMENT_PROVIDER` 保持 `mock`；本批只保留历史支付、退款和分账记录。

## 3. 本地强制演练

每次修改迁移工具后执行：

```bash
corepack pnpm run db:domestic:rehearse-data
```

该命令会创建一次性源库和目标库，执行 Schema、合成数据导出、空库导入和完整校验，再故意篡改一个稳定字段并要求校验失败。成功输出必须包含：

```text
domestic_data_rehearsal_passed
source=read_only target=atomic counts=matched digests=matched foreign_keys=clean mutation=rejected
```

容器和临时归档无论成功或失败都会清理。

## 4. 维护窗口准入

窗口开始前必须同时满足：

1. 已批准具体时间、负责人、操作人、观察人和回退决策人。
2. 国内目标数据库是全新空库，角色和 `0001`、`0002` 已完成。
3. 源库只读账号、目标迁移账号通过秘密管理渠道临时注入，未写入文件和命令历史。
4. 源库、目标库和应用均完成窗口前备份，并记录恢复点。
5. COS 对象清点、复制、全量 SHA-256 校验与访问拒绝 smoke 已记录在 `docs/deployment/cos-migration-evidence-template.md`，国内邮件服务、国内应用部署和监控已有各自通过标准。
6. 已在与生产同规格的测试环境完成批准的全量预演，并记录总耗时，能够落在 6 至 12 小时窗口内；项目负责人已明确接受跳过第二次独立预演的风险。
7. 维护页和停止后台任务的操作已经验证，能够证明源系统无新写入。
8. 归档加密存储位置有足够空间，且已指定 30 天恢复期后的销毁负责人。

任一条件不满足，不进入停写阶段。

## 5. 停写与只读导出

进入窗口后先使网站不可访问，停止 Web 写流量、队列消费者、定时任务和管理后台写操作。确认源库写入指标归零后，记录停止写入时间和源库恢复点。先完成 COS 对象清点、复制和 SHA-256 全量校验；对象门禁未通过时，不导出最终数据库。

导出命令：

```bash
SOURCE_DATABASE_URL="$SOURCE_READ_ONLY_DATABASE_URL" \
SOURCE_EXPECTED_DATABASE="$SOURCE_EXPECTED_DATABASE" \
corepack pnpm run db:domestic:export-data -- \
  --confirm-read-only-source \
  --output "$ENCRYPTED_ARCHIVE_DIRECTORY"
```

成功输出必须为：

```text
domestic_source_archive_created:24
```

随后离线复制 `manifest.json` 到只读审计位置并记录其 SHA-256。不得打开或编辑任何 JSONL 文件。导出失败时删除失败归档，保持源系统停写，排查后从头重新导出。

## 6. 国内空库导入

导入前再次执行迁移状态检查，并由第二人核对目标主机、目标数据库名和空库证明。然后执行：

```bash
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$DOMESTIC_EXPECTED_DATABASE" \
corepack pnpm run db:domestic:import-data -- \
  --confirm-empty-target \
  --archive "$ENCRYPTED_ARCHIVE_DIRECTORY"
```

成功输出必须为：

```text
domestic_archive_imported:24
```

导入失败会整体回滚。禁止手工跳过失败表、修改 `manifest.json`、清空部分表后续跑，或在同一个已污染目标库重试；应保留错误证据并换用从空库恢复点重建的新目标库。

## 7. 强制校验

```bash
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$DOMESTIC_EXPECTED_DATABASE" \
corepack pnpm run db:domestic:verify-data -- \
  --confirm-domestic-target \
  --archive "$ENCRYPTED_ARCHIVE_DIRECTORY"
```

成功输出必须以以下内容开头，外键数量以实际 Schema 为准：

```text
domestic_archive_verified:tables=24:foreign_keys=
```

校验同时要求：

- 24 张表行数逐表一致。
- 每表主键集合 SHA-256 一致。
- 每表全部非生成字段 SHA-256 一致。
- `public` Schema 中动态发现的每个外键均无孤儿。
- `auth_email_tokens` 和 `auth_sessions` 行数均为零。

任何一项失败都禁止切换。不得以抽样检查、人工目测或“只差一条”为理由放行。

## 8. 切换与观察

数据库校验通过后，继续完成 COS 对象摘要、国内邮件、应用健康检查和关键业务只读冒烟。只有全部独立门禁通过，才由获授权操作人部署国内配置并将流量切到国内应用。

开放写流量前至少验证：注册/登录、需求与报价、订单消息、交付元数据、商品购买读取、管理员读取和审计记录。真实支付仍保持关闭。

开放后持续观察错误率、数据库连接、慢查询、登录失败、队列积压和关键业务计数。观察期内不得删除源库或迁移归档。

## 9. 停止与回退

以下任一情况立即停止切换：

- 归档文件 checksum 不一致。
- 目标不是空库或迁移账本不一致。
- 任一行数、主键摘要、稳定字段摘要或外键检查失败。
- 临时 Auth 表非空。
- COS、邮件、应用冒烟或监控门禁失败。
- 剩余窗口不足以完成验证和观察。

流量尚未切换时，保持源系统为唯一权威，废弃失败目标并从空库重建。流量已经切换且产生国内新写入后，不允许简单切回旧源库；必须由回退决策人按已批准的数据回补方案处理，避免双向数据分叉。

## 10. 归档保留与销毁

迁移成功后，归档在加密、限权、可审计位置保留 30 天用于恢复。第 30 天由指定负责人确认国内系统、备份和审计无未决问题，再执行不可恢复删除并保留销毁记录。迁移失败或取消时，按事故证据保留策略处理，不得遗留在操作机临时目录。

生产操作完成后立即清除维护会话中的数据库 URL、密码和临时令牌，并轮换迁移凭据。
