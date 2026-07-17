# 腾讯云部署前检查清单

**日期：** 2026-07-01
**适用项目：** `/Users/yangchao/Desktop/mahcod-website`
**目标域名：** `https://www.mshcode.com/`
**目标服务器：** 腾讯云轻量应用服务器 / CVM
**已知服务器信息：** 中国大陆北京地域，Ubuntu 24.04 LTS，2 核 CPU / 2GB 内存，40GB SSD，200GB/月流量，公网 IPv4 `82.157.139.80`
**当前建议：** 生产域名已可访问，继续保持“第一阶段模拟交易演示 / 试运营获客站”定位；不要开放真实支付、真实退款、自动分账或资金托管宣传。每次发布前必须确认 Supabase 生产迁移已执行，尤其是新增迁移不随代码推送自动生效。

## 1. 当前代码部署形态

项目是标准 Next.js 应用：

- Node 框架：Next.js `16.2.9`
- 包管理：`pnpm`
- 构建命令：`pnpm build`
- 运行命令：`pnpm start`
- 默认运行端口：`3000`
- 数据/Auth/Storage：当前代码使用 Supabase SDK
- 支付：当前应保持 `PAYMENT_PROVIDER=mock`

最近已通过的本地验证：

- `pnpm verify`
- `pnpm build`
- `pnpm test`

最近已通过的生产烟测：

- `https://www.mshcode.com/`、`/demands`、`/developers`、`/products`、`/login`、`/register` 等公共路由返回 200
- 核心 mock 交易链路已跑通：客户需求 -> 后台审核 -> 开发者报价 -> 防自选报价 -> 选择第二开发者报价 -> 生成订单 -> mock 全额付款 -> 订单进入 `in_progress`
- 烟测数据已做软清理

## 2. 腾讯云部署推荐路线

### 推荐路线 A：腾讯云 CVM 只部署 Next.js，Supabase 继续托管

这是当前代码改动最小的路线。

适合：

- 想尽快把新版站点放到 `www.mshcode.com`
- 暂时接受数据库/Auth/Storage 仍由 Supabase 托管
- 先做演示和试运营，不开放真实资金流

需要准备：

- 腾讯云 CVM 一台，建议 Linux 系统
- Node.js、pnpm、Nginx、PM2 或 systemd
- 生产 Supabase 项目
- Supabase Auth redirect 配置加入 `https://www.mshcode.com/auth/callback`
- Supabase Storage 创建私有 bucket：`order-files`
- 域名 DNS 指向腾讯云 CVM 公网 IP
- 由于当前服务器在中国大陆北京地域，必须保持 ICP 备案信息真实有效
- 备案完成后仍需评估并跟进公安联网备案要求

主要风险：

- 用户访问网站在腾讯云，但 Auth/DB/Storage 请求仍跨到 Supabase；大陆网络稳定性必须实测
- 当前产品不采集手机号，不启用短信 OTP 或手机号找回密码
- 生产数据备份、恢复、权限审计仍要在 Supabase 侧配置

### 路线 B：腾讯云 CVM + 自托管 Supabase

这是中期路线，迁移成本明显高于路线 A。

适合：

- 希望数据和服务尽量放在自己服务器
- 能承担数据库、Auth、Storage、备份、安全升级的运维责任

需要准备：

- Docker / Docker Compose
- PostgreSQL 持久化磁盘和自动备份
- Supabase Auth SMTP 配置
- Storage 持久化或接入腾讯云 COS
- 防火墙、内网访问控制、日志与监控

主要风险：

- 运维复杂度高
- 安全边界更难维护
- 升级 Supabase 组件需要额外测试

### 路线 C：全腾讯云产品替换 Supabase

这是长期生产路线，不建议现在立刻做。

可能替换关系：

- Supabase Auth -> 自研账号系统 + 企业邮箱
- Supabase PostgreSQL -> 腾讯云数据库 PostgreSQL
- Supabase Storage -> 腾讯云 COS
- Supabase RLS/RPC -> 应用服务层鉴权 + SQL/RPC 重写

主要风险：

- 需要重写认证、RLS、Storage 签名 URL 和大量集成测试
- 当前第一阶段目标会被基础设施迁移拖慢

## 3. 生产环境变量

模板见根目录 `.env.production.example`。

必填：

```bash
NEXT_PUBLIC_APP_URL=https://www.mshcode.com
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
PAYMENT_PROVIDER=mock
```

建议也配置：

```bash
SUPABASE_URL=
SUPABASE_ANON_KEY=
ORDER_FILE_MAX_BYTES=52428800
```

暂不启用：

```bash
WECHATPAY_MCH_ID=
WECHATPAY_APP_ID=
WECHATPAY_SERIAL_NO=
WECHATPAY_PRIVATE_KEY=
WECHATPAY_API_V3_KEY=
WECHATPAY_NOTIFY_URL=
```

## 4. Supabase 生产侧检查

每次发布前必须确认：

- 已创建生产 Supabase 项目，不能使用本地 CLI key
- 已执行全部 `supabase/migrations/*.sql`
- 已创建私有 Storage bucket：`order-files`
- Auth Site URL 设置为 `https://www.mshcode.com`
- Redirect URLs 至少包含：
  - `https://www.mshcode.com`
  - `https://www.mshcode.com/auth/callback`
- 生产 SMTP 已配置或明确暂不开放邮箱确认/重置邮件
- 不启用手机号登录、短信 OTP 或手机号找回密码
- Service Role Key 只放在服务器环境变量中，不进入前端、不进入仓库
- 新增迁移必须在生产 Supabase SQL Editor 或正式迁移流程里执行；仅推送 GitHub 不会改变生产数据库结构

当前生产 Supabase 状态：

- Organization：`mshcode`
- Project：`mshcode-production`
- Project ref：`lvinajipyscukaemiwys`
- Region：Southeast Asia (Singapore)
- Project URL：`https://lvinajipyscukaemiwys.supabase.co`
- Storage：已创建私有 bucket `order-files`
- Database：`docs/deployment/generated/production-migrations.sql` 已重新聚合到最新迁移，可用于新环境初始化；既有生产库在 2026-07-02 已通过 Supabase SQL Editor 手动补齐数字员工约束与商品市场基础结构
- 当前生产迁移状态：
  - `supabase/migrations/202607010001_allow_digital_employee_demands.sql`：已手动执行并验证，`demands_project_type_known` 已包含 `digital_employee`
  - `supabase/migrations/202606170007_products.sql`：已手动执行商品市场核心结构，`products`、`product_purchases`、`product_secrets`、`product_status`、购买 RPC 已存在
  - `supabase/migrations/202607010002_grant_product_admin_service_role.sql`：已手动执行并验证，`service_role` 对 `public.products` 具备 `select/update`
  - 注意：本次生产 SQL Editor 操作未写入标准迁移历史；记录见 `docs/deployment/production-supabase-manual-migration-2026-07-02.md`
- 验证结果：Table Editor 已显示 `audit_logs`、`demands`、`orders`、`payments`、`profiles`、`quotes`、`user_roles` 等 public 表
- API keys：需要在服务器 `.env.production` 填入兼容当前代码的 `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`；不要把 `service_role` key 发到聊天窗口或提交到仓库

## 5. 腾讯云 CVM / Nginx 部署清单

详细命令见：`docs/deployment/tencent-cloud-server-init.md`。

服务器基础：

- 安装 Node.js 20 或更新的 LTS 版本
- 启用 pnpm
- 安装 Nginx
- 使用 PM2、systemd 或 Docker 管理 Next.js 进程
- 腾讯云安全组开放端口：`80`、`443`
- 应用仅监听本机端口，例如 `127.0.0.1:3000`

典型部署步骤：

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Nginx 反向代理要点：

```nginx
server {
  listen 80;
  server_name mshcode.com www.mshcode.com;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

HTTPS：

- 推荐使用腾讯云 SSL 证书或 Certbot
- 强制 HTTP 跳转 HTTPS
- Supabase Auth 回调必须使用 HTTPS 域名

## 6. DNS 与备案

当前已知：

- 用户已有 `mshcode.com`
- 当前生产域名：`https://www.mshcode.com`
- 当前线上站点已切到腾讯云大陆北京服务器
- ICP 备案已通过

必须确认：

- `mshcode.com` 域名实名认证状态
- 因服务器位于中国大陆地域，必须持续保持 ICP 备案信息有效
- 页脚展示备案号，并链接到工信部备案系统
- DNS 记录：
  - `www` CNAME 或 A 记录指向腾讯云入口
  - 根域 `@` 根据 DNS 服务能力配置 A 记录或跳转

当前访问状态：

- 服务器公网 IPv4：`82.157.139.80`
- 生产域名 `https://www.mshcode.com` 已返回 Next.js 应用
- 公网 IP 仅用于底层连通性排查；正式访问以生产域名和 HTTPS 为准

## 7. 上线前功能开关

必须保持：

- `PAYMENT_PROVIDER=mock`
- 页面文案不得写“资金托管”“担保交易”“保证退款”“自动分账”
- 对外成交仍走线下合同 + 人工收款

建议限制：

- 管理后台路径 `/admin/*` 只给内部管理员账号使用
- 生产首批账号由管理员人工审核
- 文件上传上限先保持 50 MB

## 8. 上线验收步骤

部署完成后按顺序检查：

1. `https://www.mshcode.com/` 返回 200
2. `/demands`、`/developers`、`/rules/service` 可访问
3. `robots.txt` 和 `sitemap.xml` 使用生产域名
4. 邮箱登录回调跳回 `/workspace/settings`
5. 管理员可审核需求和开发者
6. 客户可发布需求
7. 开发者可报价
8. 客户可选标并完成模拟全额付款
9. 开发者可提交交付
10. 客户可验收、评价
11. 订单附件上传和下载可用
12. 管理后台争议、冻结、暂停、退款模拟动作可用

## 9. 当前阻塞项

这些不是写代码能直接绕过的事项：

- 生产 Supabase 已手动补齐最新业务结构，但迁移历史仍需后续用正式流程校准
- 生产 SMTP 需要继续确认可达性与送达率
- 手机号登录和短信 OTP 已从当前产品范围移除
- 微信支付商户、退款、分账、对账未完成准入
- 生产监控、日志告警、备份策略未落地
- 产品购买、数字员工需求已有本地 E2E 覆盖；生产环境仍需补充业务烟测，文件上传/下载、通知也需要继续验收

## 10. 我建议的下一步

1. 在生产环境补做 `/digital-employees`、产品购买、文件上传/下载、通知链路 smoke test。
2. 用正式迁移流程或迁移历史校准方式处理 2026-07-02 SQL Editor 手动执行带来的历史漂移。
3. 校正并验证生产 SMTP，确保邮箱确认/找回密码可稳定送达。
4. 建立生产健康检查与告警，至少覆盖首页、登录、需求列表、产品列表、Supabase API、Storage。
5. 继续保持 `PAYMENT_PROVIDER=mock`，真实支付准入完成后再开独立分支接入。
6. 再决定是否迁移到自托管 Supabase 或腾讯云数据库/COS。
