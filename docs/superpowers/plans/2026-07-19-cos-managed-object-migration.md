# COS 受管对象迁移实施计划

> **给实施者：** 执行本计划时必须使用 `superpowers:executing-plans`，逐项完成、测试并记录证据；本计划不授权读取生产对象、写入生产 COS、切换应用或重新开放网站。

**目标：** 把现有 Supabase Storage 中的受管对象以原对象键迁到腾讯 COS 私有桶，并让订单附件、需求附件、争议证据和头像都只能经服务端授权后获得短期访问 URL。

**架构：** 应用继续只保存对象键。服务端依据对象类别与领域授权调用 `StorageProvider`；Supabase 与 COS provider 接收同一个类别化请求。迁移工具先用只读源凭据清点每个源桶和对象，再以对象键写入空 COS 目标、生成不可变清单，并只用 `HeadObject` 校验目标。任何未映射的桶、重复对象键或校验不一致都必须失败，不能悄悄继续。

**技术栈：** Next.js App Router、TypeScript、Vitest、Supabase Storage SDK、`cos-nodejs-sdk-v5`、Node.js 流与 SHA-256。

## 边界与固定安全规则

- 本计划只处理已有模型：`order_attachments`、`demand_attachments`、`dispute_evidence`、`profiles.avatar_path`。`developer_profiles.portfolio_url` 和 `portfolio_image_url` 是外部 URL，保持原值；产品没有图片字段，不新增产品图片能力。
- 订单附件仅订单参与者与管理员可读；需求附件仅需求发布者与管理员可读；争议证据仅争议订单参与者与管理员可读；头像仅头像所属用户与管理员可读。所有读取均为短期签名 GET；不创建公开桶或公开 URL。
- 源端凭据仅拥有列举、下载与读取元数据权限；目标 CAM 仅拥有目标桶的 `PutObject`、`GetObject`、`HeadObject`、`OptionsObject`。迁移过程不需要 `DeleteObject`、目标 `ListBucket` 或账户级权限。
- 生产迁移只在独立维护窗口执行；首次失败的 COS 桶不可复用，必须改用新的空桶并保留失败证据。不会删除源对象；源端和迁移归档至少保留 30 天。

## 任务 1：建立类别化对象键与 provider 接口

**文件：**
- 新增 `lib/storage/managed-object.ts`
- 修改 `lib/storage/provider.ts`
- 修改 `lib/storage/providers/supabase.ts`
- 修改 `lib/storage/providers/tencent-cos.ts`
- 修改 `lib/storage/policy.ts`
- 新增 `tests/unit/storage/managed-object.test.ts`
- 修改 `tests/unit/storage/provider.test.ts`

**步骤：**

1. 在 `lib/storage/managed-object.ts` 定义唯一的对象范围和允许前缀，避免任意对象键被签名：

   ```ts
   export const managedObjectKinds = [
     "order_attachment",
     "demand_attachment",
     "dispute_evidence",
     "avatar",
   ] as const;

   export type ManagedObjectKind = (typeof managedObjectKinds)[number];

   const prefixByKind: Record<ManagedObjectKind, string> = {
     order_attachment: "orders/",
     demand_attachment: "demands/",
     dispute_evidence: "disputes/",
     avatar: "avatars/",
   };

   export function assertManagedObjectKey(kind: ManagedObjectKind, key: string) {
     if (!key || !key.startsWith(prefixByKind[kind]) || key.includes("..")) {
       throw new Error("受管对象键不合法");
     }
   }
   ```

2. 为每个类别定义 Supabase 源桶名称。读取 `SUPABASE_STORAGE_<KIND>_BUCKET`；订单附件默认 `order-files` 以兼容现有部署，其余类别没有默认值，缺失时抛出 `storage_bucket_missing`。COS 保持单一私有桶，使用原对象键。
3. 将 `SignedUploadInput` 和 `SignedDownloadInput` 扩展为 `{ kind: ManagedObjectKind; key: string; contentType?: string | null }`。两个 provider 都先调用 `assertManagedObjectKey`；Supabase provider 按类别选择源桶，COS provider 忽略类别但仍校验键。
4. 保留 `createOrderStoragePath` 的输出格式 `orders/<orderId>/<uuid>-<safe-name>`，并让它返回经过 `assertManagedObjectKey("order_attachment", key)` 校验的键。不要改变已存订单附件的键。
5. 先写单元测试，再实现：合法键可通过；交叉类别、空键、`../` 和缺少 Supabase 桶配置均拒绝；COS 与 Supabase 的签名请求都携带类别。

**验证：**

```bash
corepack pnpm exec vitest run tests/unit/storage/managed-object.test.ts tests/unit/storage/provider.test.ts
```

预期：退出码为 0；不访问真实 Supabase 或 COS。

## 任务 2：为已有数据补齐受控读取服务

**文件：**
- 修改 `lib/domain/orders/files.ts`
- 修改 `lib/domain/demands/repository.ts`
- 修改 `lib/domain/demands/repositories/supabase.ts`
- 修改 `lib/domain/demands/repositories/postgres.ts`
- 新增 `lib/domain/demands/files.ts`
- 修改 `lib/domain/disputes/repository.ts`
- 修改 `lib/domain/disputes/repositories/supabase.ts`
- 修改 `lib/domain/disputes/repositories/postgres.ts`
- 新增 `lib/domain/disputes/files.ts`
- 新增 `lib/domain/profiles/repository.ts`
- 新增 `lib/domain/profiles/files.ts`
- 新增相应 Supabase/Postgres profile repository 实现
- 修改 `app/api/files/download/route.ts`
- 新增 `tests/unit/demands/files.test.ts`、`tests/unit/disputes/files.test.ts`、`tests/unit/profiles/files.test.ts`
- 修改 `tests/unit/orders/files.test.ts`

**步骤：**

1. 让订单下载请求显式传入 `kind: "order_attachment"`，并在调用 provider 前验证附件记录中的键。
2. 为需求 repository 添加 `getOwnedAttachment(actorId, demandId, storagePath)`：SQL/Supabase 查询必须同时匹配 `demand_attachments.demand_id`、`storage_path` 与 `owner_id = actorId`；管理员绕过必须复用现有 server-side 管理员判定，不能由客户端布尔值触发。`createDemandAttachmentDownloadUrl` 只给该查询返回的记录签名。
3. 为争议 repository 添加按争议订单参与者查找单个证据的查询；沿用已有 `orders` 参与者 join。`createDisputeEvidenceDownloadUrl` 只对该记录以 `kind: "dispute_evidence"` 签名。
4. 新建 profile repository 的 `getAvatarForOwner(actorId, profileId)`，普通用户仅可取自己的 `avatar_path`，管理员可按受控后台路径读取。`createAvatarDownloadUrl` 拒绝空头像和不匹配 `avatars/` 前缀的值。
5. 将 `app/api/files/download/route.ts` 改为 server-side 路由分派：请求体为 `{ kind, resourceId, storagePath }`，`kind` 只能是四种枚举；订单、需求、争议、头像分别调用其领域服务。响应只包含当前短期 URL、过期时间和必要 headers，不回传 COS 凭据。
6. 测试覆盖四个类别的授权成功、非所有者/非参与者拒绝、数据库键不存在拒绝、对象键类别错误拒绝，以及 provider 被调用时携带正确类别。每个拒绝测试断言没有调用 `createSignedDownloadUrl`。

**验证：**

```bash
corepack pnpm exec vitest run tests/unit/orders/files.test.ts tests/unit/demands/files.test.ts tests/unit/disputes/files.test.ts tests/unit/profiles/files.test.ts
corepack pnpm exec tsc --noEmit
```

预期：所有鉴权分支通过，类型检查无错误。

## 任务 3：将现有页面改为使用受控下载，不暴露存储键

**文件：**
- 修改 `components/workspace/order-file-upload.tsx`
- 修改订单附件展示页面及其调用点（使用 `rg -n "storage_path|listAttachments" app components` 确定唯一调用点）
- 修改需求详情页面及其调用点（使用 `rg -n "demand_attachments|attachmentPath" app components` 确定唯一调用点）
- 修改争议详情页面及其调用点（使用 `rg -n "dispute_evidence|evidence" app components` 确定唯一调用点）
- 新增 `components/workspace/managed-file-download.tsx`
- 新增 `tests/unit/components/managed-file-download.test.tsx`

**步骤：**

1. 新组件只接收 `{ kind, resourceId, storagePath, fileName }`；点击时请求 `/api/files/download`，将返回的 URL 用 `window.location.assign` 打开。组件不得把数据库 `storage_path` 显示为可复制文本。
2. 订单、需求和争议页面都以该组件渲染已有记录。没有附件/证据时显示现有空态，不制造新上传入口。
3. 头像只在已有个人资料页面的“当前用户头像”位置使用该组件获得 URL；不把头像改成公开对象。
4. 保持开发者作品页的 `portfolio_url` 与 `portfolio_image_url` 仍为普通外链 `Link`；测试确认它们不会调用下载 API。
5. 组件测试模拟 200、401/403 与网络失败，断言失败不会导航、成功只使用服务端返回 URL。

**验证：**

```bash
corepack pnpm exec vitest run tests/unit/components/managed-file-download.test.tsx
corepack pnpm run lint
```

预期：受管对象无公开 URL，外部作品链接行为未变，lint 退出码为 0。

## 任务 4：实现生产前只读对象清点与清单工具

**文件：**
- 新增 `scripts/cos-migration/lib/source-inventory.mjs`
- 新增 `scripts/cos-migration/lib/manifest.mjs`
- 新增 `scripts/cos-migration/inventory.mjs`
- 新增 `tests/unit/storage/source-inventory.test.ts`
- 修改 `package.json`
- 修改 `docs/deployment/generated/tencent-cloud-domestic-env.example`
- 修改 `docs/deployment/tencent-cloud-domestic-infra-runbook.md`

**步骤：**

1. 新 CLI 只接受：

   ```text
   node scripts/cos-migration/inventory.mjs --confirm-read-only-source --report-dir <absolute-safe-dir>
   ```

   缺少确认参数、报告目录不是绝对路径、报告目录权限宽于 `0700`、或已有同名报告时必须失败。
2. 用 `SOURCE_SUPABASE_URL` 与仅能读 Storage 的 `SOURCE_SUPABASE_STORAGE_READ_TOKEN` 构造源客户端；列举全部源桶并递归列举对象。任何桶或分页失败立即停止，报告中写失败状态，绝不当作空桶。
3. 对每个对象流式下载并计算 SHA-256，写入 `manifest.jsonl`：`sourceBucket`、`key`、`sizeBytes`、`sha256`。不要把对象正文、令牌或签名 URL 写入日志或报告。
4. 在生成清单前做碰撞检查：同一目标键在不同源桶出现时，或 DB 中受管路径无法在清单中唯一匹配时，输出明确的冲突记录并以非零状态退出。正常路径要求所有已引用键保留原键；未引用对象也保留其源桶和键用于归档。
5. 写入 `summary.json`，包含每个桶及总体的对象数、字节数、SHA-256 清单摘要、开始/结束时间和工具版本。报告与清单均设为 `0600`。
6. 测试使用内存假源客户端覆盖分页、空桶、下载流摘要、重复键、引用缺失、无效确认参数和不安全报告目录；测试不得调用网络。

**验证：**

```bash
corepack pnpm exec vitest run tests/unit/storage/source-inventory.test.ts
node scripts/cos-migration/inventory.mjs --help
```

预期：测试通过；帮助文本仅展示参数，不触发网络或凭据读取。

## 任务 5：实现 COS 写入与无列举校验工具

**文件：**
- 新增 `scripts/cos-migration/lib/cos-target.mjs`
- 新增 `scripts/cos-migration/copy.mjs`
- 新增 `scripts/cos-migration/verify.mjs`
- 新增 `tests/unit/storage/cos-target.test.ts`
- 新增 `tests/unit/storage/cos-migration-cli.test.ts`
- 修改 `package.json`
- 修改 `docs/deployment/tencent-cloud-domestic-infra-runbook.md`

**步骤：**

1. `copy.mjs` 只接受由任务 4 生成的清单、受限本地归档中的对象副本、`--confirm-empty-target` 与 `--confirm-production-window`。没有两个确认参数、源归档权限不为 `0700/0600`、清单摘要不匹配或对象大小/摘要不匹配时必须失败。
2. 目标 client 只实现 `putObject`、`getObject`、`headObject` 和 CORS 冒烟所需的 `optionsObject`。实现层不得调用 List、Delete、Copy 或账户 API；单元测试对这些方法设置会抛出的假 client，以保证不会误用。
3. 每个对象以原键、私有 ACL、原 content type 写入 COS。写完立即 `HeadObject`，比较 `Content-Length`；若 COS 返回可用的 `ETag`，只记录它作为辅助证据，最终一致性以 SHA-256 复算为准。
4. `verify.mjs` 读取同一清单，对每个目标键调用 `GetObject` 的流并复算 SHA-256，同时比较总对象数、总字节数和总清单摘要。不要依赖目标列举权限。
5. 成功后生成 `copy-summary.json` 与 `verification-summary.json`，权限 `0600`；两者包含清单摘要、桶名、对象数、字节数、失败键数组和结束时间，但绝不包含密钥。
6. 测试覆盖完整复制、单对象 `HeadObject` 大小错误、流摘要错误、CAM 拒绝、重复执行、报告权限与禁止 List/Delete。失败后必须返回非零状态并注明“目标桶不可作为正式切换目标”。

**验证：**

```bash
corepack pnpm exec vitest run tests/unit/storage/cos-target.test.ts tests/unit/storage/cos-migration-cli.test.ts
corepack pnpm run storage:cos:rehearse -- --mode verify
```

预期：真实云端调用为零；本地 rehearsal 继续通过，新的工具测试验证最小权限接口。

## 任务 6：记录基础设施门禁和正式窗口命令序列

**文件：**
- 修改 `docs/deployment/tencent-cloud-domestic-infra-runbook.md`
- 修改 `docs/deployment/domestic-data-transfer-runbook.md`
- 修改 `docs/deployment/generated/tencent-cloud-domestic-env.example`
- 新增 `docs/deployment/cos-migration-evidence-template.md`

**步骤：**

1. 在基础设施 runbook 中写死 COS 条件：私有桶、仅生产站点 Origin 的 `GET, HEAD, PUT, OPTIONS` CORS、`Content-Type` 请求头、无通配 Origin；CAM policy 只覆盖目标桶路径及四个指定操作。
2. 在数据迁移 runbook 中把对象步骤放在最终数据库只读导出之前：停站和冻结写入、源对象清点、清单审核、写入空 COS 桶、`verify.mjs` 通过、记录证据。对象验证失败时停止，不导出最终数据库，也不变更应用环境变量。
3. 环境示例新增 `SOURCE_SUPABASE_STORAGE_READ_TOKEN`、四个 `SUPABASE_STORAGE_<KIND>_BUCKET`、`COS_MIGRATION_REPORT_ROOT`；解释这些是迁移机受限文件，不能部署到网站运行环境。
4. 证据模板逐项要求填写：维护窗口、源桶列表、清单摘要、每桶对象/字节、COS 桶与区域、CAM policy 审核、CORS 审核、未授权 GET/过期 URL/冻结对象拒绝、复制验证摘要、操作者与时间。模板不包含任何密码或 token 字段。
5. 文档明确：本 COS 计划完成不等同于正式切换；仍须完成 SES 实发、最终数据库导入校验、应用环境替换与独立的“开放网站”确认。

**验证：**

```bash
rg -n "TODO|TBD|\*" docs/deployment/tencent-cloud-domestic-infra-runbook.md docs/deployment/domestic-data-transfer-runbook.md docs/deployment/cos-migration-evidence-template.md
git diff --check
```

预期：没有占位操作、空泛权限或空白验收项；`git diff --check` 无输出。

## 任务 7：完成代码级回归门禁

**文件：** 所有上述修改。

**步骤：**

1. 运行相关单测，再运行全量单测、类型检查和生产构建。
2. 用假 Supabase/COS client 执行端到端对象迁移 fixture：订单、需求、争议、头像各一个对象，外部作品 URL 一个值，产品无图片字段。断言四个受管对象校验成功、URL 未进入 COS 清单、产品无新增对象。
3. 将测试输出和清单摘要写入本地受限证据目录；不提交对象正文或任何凭据。

**验证：**

```bash
corepack pnpm exec vitest run
corepack pnpm exec tsc --noEmit
corepack pnpm run lint
corepack pnpm run build
git diff --check
git status --short
```

预期：所有命令退出码为 0；状态中只包含本计划实施创建或修改的文件，绝不暂存用户已有的未跟踪交接文档、归档或脚本。

## 正式迁移前的停止点

在任务 1–7 完成后，只能得到“可预演的 COS 迁移能力”。真正读取生产 Supabase Storage、把对象写入生产 COS、停止网站、迁移最终数据库、替换环境变量和开放网站，均必须由用户针对明确维护窗口再次确认。任何一个验证失败都保持网站不可切换，源系统仍是唯一权威。
