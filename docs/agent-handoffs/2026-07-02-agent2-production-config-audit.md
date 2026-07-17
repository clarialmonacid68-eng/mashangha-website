# Agent 2 生产配置与部署核查报告

日期：2026-07-02  
执行人：Agent 2  
环境：生产站点 / 腾讯云 / Supabase  
分支/站点：`codex/boundary-merge-smoke` / `https://www.mshcode.com`

## 结论

- 通过：
  - 生产域名 `https://www.mshcode.com` 解析到 `82.157.139.80`，HTTPS 证书校验通过，首页与指定公共路由均返回 200。
  - HTTP 会 301 跳转到 HTTPS；根路径与 `/products` 均验证通过。
  - 线上响应头显示 `Server: nginx/1.24.0 (Ubuntu)` 与 `X-Powered-By: Next.js`，符合腾讯云 Nginx 反代 Next.js 的部署形态。
  - `sitemap.xml` 与 `robots.txt` 均使用 `https://www.mshcode.com` 生产域名。
  - 首页 HTML 已展示并链接 ICP 备案号 `陕ICP备2026015803号-1`。
  - 文档与 `.env.production.example` 均指向生产 Supabase 项目 `lvinajipyscukaemiwys`；Supabase endpoint 响应头也返回 `sb-project-ref: lvinajipyscukaemiwys`。
- 阻断：
  - 无法通过当前会话登录腾讯云服务器。`deploy`、`ubuntu`、`root` 三个用户的只读 SSH 均返回 `Permission denied (publickey,password)`，因此未能直接确认 PM2/systemd/Docker、Nginx 实际配置、服务器 `.env.production`、服务器时间、磁盘、内存。
  - 无 Supabase Dashboard / Management API 权限，不能直接读取 Auth Site URL、Redirect URLs、SMTP 开关状态。只能依据文档和应用行为记录预期配置。
- 非阻断风险：
  - 生产 Supabase 业务结构已通过 SQL Editor 手动补齐，但迁移历史仍未校准，后续正式迁移流程存在重复执行或历史漂移风险。
  - 生产 SMTP 可达性与送达率仍未验证；当前不作为邮箱密码登录核心流程的唯一阻断，但会影响邮箱确认、邮箱变更、找回密码等能力。
  - `docs/deployment/tencent-cloud-server-init.md` 仍保留 IP 阶段的 `NEXT_PUBLIC_APP_URL=http://82.157.139.80` 配置说明，容易被误用到当前生产域名阶段。

## 执行范围

实际读取的项目文档：

- `README.md`
- `docs/deployment/tencent-cloud-preflight.md`
- `docs/deployment/tencent-cloud-server-init.md`
- `docs/deployment/production-supabase-manual-migration-2026-07-02.md`
- `docs/reviews/2026-07-02-agent-results-triage.md`
- `.env.production.example`
- `ecosystem.config.cjs`
- `docs/deployment/generated/nginx-mshcode-ip.conf`
- `app/robots.ts`
- `app/sitemap.ts`

实际执行的检查：

- 生产站点 HEAD 检查：
  - `curl -I https://www.mshcode.com/`
  - `curl -I https://www.mshcode.com/demands`
  - `curl -I https://www.mshcode.com/developers`
  - `curl -I https://www.mshcode.com/digital-employees`
  - `curl -I https://www.mshcode.com/products`
  - `curl -I https://www.mshcode.com/login`
  - `curl -I https://www.mshcode.com/register`
  - `curl -I https://www.mshcode.com/sitemap.xml`
  - `curl -I https://www.mshcode.com/robots.txt`
- HTTP 到 HTTPS 跳转：
  - `curl -I http://www.mshcode.com/`
  - `curl -I http://www.mshcode.com/products`
- TLS / DNS / 证书：
  - `curl -I --verbose https://www.mshcode.com/`
- Supabase endpoint：
  - `curl -I https://lvinajipyscukaemiwys.supabase.co/auth/v1/health`
- 线上内容抽查：
  - `curl -L --fail https://www.mshcode.com/sitemap.xml`
  - `curl -L --fail https://www.mshcode.com/robots.txt`
  - `curl -L --fail https://www.mshcode.com/`
- 服务器只读 SSH 尝试：
  - `ssh -o BatchMode=yes -o ConnectTimeout=8 deploy@82.157.139.80 '...'`
  - `ssh -o BatchMode=yes -o ConnectTimeout=8 ubuntu@82.157.139.80 '...'`
  - `ssh -o BatchMode=yes -o ConnectTimeout=8 root@82.157.139.80 '...'`

未执行任何服务重启、Nginx 修改、PM2 修改、环境变量修改或数据库迁移。

## 发现项

| 编号 | 严重级别 | 问题 | 证据 | 复现步骤 | 建议 |
| --- | --- | --- | --- | --- | --- |
| A2-P1-1 | P1 | 生产服务器内部状态未能直接核查 | `deploy`、`ubuntu`、`root` SSH 均返回 `Permission denied (publickey,password)`；因此无法读取 PM2、systemd、Docker、Nginx 实际配置、服务器时间、磁盘、内存、真实 `.env.production` | 执行 `ssh -o BatchMode=yes -o ConnectTimeout=8 deploy@82.157.139.80 'pm2 status'` | 由有服务器权限的人执行只读核查命令，或给验收线程临时只读 SSH 权限；不要在未确认前重启服务 |
| A2-P1-2 | P1 | 真实生产环境变量未能直接确认 | 本仓库只有 `.env.production.example` 和 `.env.example`，没有真实 `.env.production`；SSH 登录失败，无法读取腾讯云服务器环境 | 执行 `find . -maxdepth 2 -name '.env*' -print` 只能看到示例文件；服务器 SSH 失败 | 在服务器执行脱敏命令确认 `NEXT_PUBLIC_APP_URL`、`NEXT_PUBLIC_SUPABASE_URL`、anon/service key 是否存在、`PAYMENT_PROVIDER=mock`、`ORDER_FILE_MAX_BYTES`；只输出存在性和 hash 前后缀，不输出完整 secret |
| A2-P1-3 | P1 | Supabase Auth Dashboard 配置未能直接读取 | Site URL、Redirect URLs、SMTP 状态不是公网可读配置；当前会话无 Dashboard/Management API 权限 | 无法通过公开 endpoint 获取 Auth Site URL / Redirect URLs | 由 Supabase 管理员截图或执行 Dashboard 核验：Site URL 为 `https://www.mshcode.com`；Redirect URLs 包含 `https://www.mshcode.com` 与 `https://www.mshcode.com/auth/callback` |
| A2-P1-4 | P1 | 生产迁移历史仍有漂移风险 | `production-supabase-manual-migration-2026-07-02.md` 明确本次 SQL Editor 操作未写入标准迁移历史；`agent-results-triage` 也保留该风险 | 阅读 `docs/deployment/production-supabase-manual-migration-2026-07-02.md` | 保留手动迁移记录；恢复正式迁移流程后先校准迁移历史，避免重复执行非幂等 migration |
| A2-P2-1 | P2 | 服务器初始化文档仍含 IP 阶段 env 示例，当前生产阶段易误用 | `tencent-cloud-server-init.md` 第 10 节仍展示 `NEXT_PUBLIC_APP_URL=http://82.157.139.80`，之后才说明备案后改为 `https://www.mshcode.com` | 阅读 `docs/deployment/tencent-cloud-server-init.md` 第 10、15 节 | 在文档中明确“当前生产必须使用 `https://www.mshcode.com`，IP 配置仅限早期临时 smoke，不适用于当前环境” |
| A2-P2-2 | P2 | 生产 SMTP 状态仍未形成可验收证据 | `tencent-cloud-preflight.md` 仍写“生产 SMTP 需要继续确认可达性与送达率” | 阅读 `docs/deployment/tencent-cloud-preflight.md` 当前阻塞项 | 记录 Supabase Auth SMTP 当前开关；如启用，做 QQ/163/企业邮箱送达率 smoke；如未启用，明确暂不开放依赖邮件确认/找回密码的能力 |

## 已验证通过项

- `https://www.mshcode.com/`：HTTP 200，`Server: nginx/1.24.0 (Ubuntu)`，`X-Powered-By: Next.js`。
- `https://www.mshcode.com/demands`：HTTP 200。
- `https://www.mshcode.com/developers`：HTTP 200。
- `https://www.mshcode.com/digital-employees`：HTTP 200。
- `https://www.mshcode.com/products`：HTTP 200。
- `https://www.mshcode.com/login`：HTTP 200。
- `https://www.mshcode.com/register`：HTTP 200。
- `https://www.mshcode.com/sitemap.xml`：HTTP 200，`Content-Type: application/xml`，内容中的 URL 均为 `https://www.mshcode.com/...`。
- `https://www.mshcode.com/robots.txt`：HTTP 200，`Sitemap: https://www.mshcode.com/sitemap.xml`。
- `http://www.mshcode.com/`：HTTP 301，`Location: https://www.mshcode.com/`。
- `http://www.mshcode.com/products`：HTTP 301，`Location: https://www.mshcode.com/products`。
- `http://82.157.139.80/`：HTTP 404；与文档中“正式访问以生产域名和 HTTPS 为准”的解释一致，不视为站点失败。
- TLS：`www.mshcode.com` 解析到 `82.157.139.80`；证书 subject 为 `CN=mshcode.com`，SAN 覆盖 `www.mshcode.com`；issuer 为 Let's Encrypt `YE2`；有效期 `2026-06-25` 到 `2026-09-23`；curl 校验 `SSL certificate verify ok`。
- Supabase endpoint：`https://lvinajipyscukaemiwys.supabase.co/auth/v1/health` 返回 HTTP 401 `UNAUTHORIZED_MISSING_API_KEY`，响应头包含 `sb-project-ref: lvinajipyscukaemiwys`。这证明目标 Supabase 项目 ref 存在且 endpoint 可达；401 是未带 API key 的预期保护行为。
- 线上首页 HTML 包含 ICP 展示 `陕ICP备2026015803号-1`，链接 `https://beian.miit.gov.cn/`。
- `.env.production.example` 当前预期值：
  - `NEXT_PUBLIC_APP_URL=https://www.mshcode.com`
  - `NEXT_PUBLIC_SUPABASE_URL=https://lvinajipyscukaemiwys.supabase.co`
  - `PAYMENT_PROVIDER=mock`
  - `ORDER_FILE_MAX_BYTES=52428800`
- `ecosystem.config.cjs` 预期 PM2 进程：
  - app name `mshcode`
  - command `pnpm start --hostname 127.0.0.1 --port 3000`
  - cwd `/var/www/mshcode/app`
  - `NODE_ENV=production`
- `docs/deployment/generated/nginx-mshcode-ip.conf` 预期 Nginx proxy：
  - `proxy_pass http://127.0.0.1:3000`
  - `client_max_body_size 50m`

## 未覆盖项

- 未覆盖腾讯云服务器内部 PM2/systemd/Docker 进程状态：当前会话没有可用 SSH 凭据。
- 未覆盖生产 Nginx 实际配置文件内容：当前只能通过公网响应和仓库模板间接判断。
- 未覆盖服务器真实 `.env.production`：当前会话不能登录服务器；仓库中不存在真实 env 文件是正确的安全状态。
- 未覆盖服务器时间、磁盘、内存、负载：SSH 认证失败。
- 未覆盖 Supabase Auth Site URL、Redirect URLs、SMTP Dashboard 状态：当前会话没有 Supabase 管理权限。
- 未覆盖 authenticated 生产业务 smoke：本报告范围聚焦生产配置和公共连通性，未登录真实账号执行需求发布、产品购买、文件上传、通知等业务链路。
- 未覆盖数据库迁移执行：按任务要求未执行迁移。

## 给 Codex 的建议

1. 让有腾讯云权限的人执行一次只读生产命令并回填结果：

```bash
hostname
date -Is
pm2 status
systemctl is-active nginx
ss -ltnp | grep -E ':(80|443|3000) '
df -h /
free -h
uptime
```

2. 在腾讯云服务器执行脱敏环境变量核查，不输出密钥明文：

```bash
cd /var/www/mshcode/app
node -e '
const keys = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PAYMENT_PROVIDER",
  "ORDER_FILE_MAX_BYTES"
];
for (const key of keys) {
  const value = process.env[key] || "";
  const safe = value
    ? (key.includes("KEY") ? `${value.slice(0, 8)}...${value.slice(-6)} len=${value.length}` : value)
    : "<missing>";
  console.log(`${key}=${safe}`);
}
'
```

3. 在 Supabase Dashboard 复核并截图归档：
   - Site URL：`https://www.mshcode.com`
   - Redirect URLs：包含 `https://www.mshcode.com` 和 `https://www.mshcode.com/auth/callback`
   - SMTP：记录启用/未启用；若启用，补送达率 smoke。

4. 修订 `docs/deployment/tencent-cloud-server-init.md`，把当前生产阶段的 env 放到醒目位置，避免误用 IP 阶段 `NEXT_PUBLIC_APP_URL=http://82.157.139.80`。

5. 继续保持 `PAYMENT_PROVIDER=mock`；真实支付、退款、分账、对账未完成前，不要开放或宣传真实资金能力。
