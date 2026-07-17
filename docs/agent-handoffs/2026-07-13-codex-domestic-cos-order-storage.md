# 国内 COS 订单私有附件交接

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

订单私有附件已经具备统一存储 Provider 边界。运行时可通过 `STORAGE_PROVIDER=cos` 使用腾讯云 COS 的短期 PUT/GET 预签名 URL；订单参与方、附件归属和订单冻结状态均在服务端和 Repository 边界验证。浏览器不再导入 Supabase Storage 客户端。

## 已完成

- 新增 `StorageProvider`、过渡期 `SupabaseStorageProvider` 和 `TencentCosStorageProvider`。
- 腾讯 COS 使用官方 `cos-nodejs-sdk-v5`，仅在服务端读取 `TENCENTCLOUD_COS_SECRET_ID`、`TENCENTCLOUD_COS_SECRET_KEY`、`TENCENTCLOUD_COS_PRIVATE_BUCKET` 和 `TENCENTCLOUD_COS_REGION`。
- COS 上传 URL 是短期 `PUT` 签名，并绑定 `Content-Type`；下载 URL 是短期 `GET` 签名。默认分别为 600 秒和 300 秒，可由正整数环境变量覆盖。
- 订单文件签名从旧 `lib/domain/orders/service.ts` 的 Supabase Storage 直连迁到 `lib/domain/orders/files.ts`。
- 两种订单 Repository 均返回 `is_frozen`；上传拒绝陌生人和冻结订单，下载要求 `storage_path` 精确属于该参与方订单。
- `/api/files/sign` 和 `/api/files/download` 不再创建 Supabase Service Client。
- 浏览器上传改为对服务端签发的 URL 直接 `PUT`，只持有 URL、请求头和对象 key。
- 本地 PostgreSQL 17 演练通过：参与方签名、陌生人拒绝、冻结订单拒绝、附件归属下载均被覆盖。

## 提交

- `adf7ed49 docs(storage): plan domestic COS order migration`
- `db7a35b2 feat(storage): add Tencent COS signing provider`
- `beb11b91 refactor(files): route order uploads through providers`

## 演练证据

```text
Test Files 2 passed
Tests 2 passed
domestic_order_rehearsal_passed
role=application participant_scope=verified messaging=verified delivery_cycle=verified review_unique=verified
```

演练使用临时 Docker PostgreSQL 和伪存储签名器；没有连接腾讯云、没有创建 Bucket、没有迁移真实对象、没有写入生产。

## 未完成的生产门槛

- 腾讯云控制台创建私有 Bucket、最小权限 CAM 角色和限制 Origin 的 CORS。
- 在腾讯云测试环境配置 COS 环境变量，完成真实上传、下载、越权和过期 URL smoke。
- 从 Supabase Storage 到 COS 的对象清单、首轮复制、最终差异复制、数量/字节/抽样 SHA-256 校验。
- 需求附件、争议证据、头像、作品和产品图片尚未接入统一 Provider。
- 腾讯云 SES 真实发信和生产切换演练仍未完成。
- 不得在没有单独明确授权的维护窗口内切换 `STORAGE_PROVIDER=cos`、删除 Supabase 凭证或迁移生产对象。
