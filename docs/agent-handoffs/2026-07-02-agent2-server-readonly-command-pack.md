# Agent 2 服务器只读核查命令包

日期：2026-07-02  
用途：给有腾讯云生产服务器权限的用户/管理员执行，并把输出截图或文本回填给验收负责人。  
边界：只读核查；不要修改文件、不要重启服务、不要输出密钥明文。

## 执行前提

- 登录腾讯云生产服务器：`82.157.139.80`
- 推荐在服务器 Shell 中执行，不要在本地机器执行。
- 如果项目目录不是 `/var/www/mshcode/app`，请先用实际部署目录替换命令中的路径。
- 执行输出里如果出现完整 secret、token、JWT、私钥，请在发回前手动打码。

## 1. 基础系统状态

```bash
hostname
date -Is
df -h /
free -h
uptime
```

回填要求：

- 记录 hostname。
- 记录服务器时间是否接近当前时间。
- 记录 `/` 磁盘使用率。
- 记录内存与 swap 状态。
- 记录负载是否异常。

## 2. Next.js 进程状态

优先检查 PM2：

```bash
pm2 status
pm2 describe mshcode
```

如果服务器没有使用 PM2，请执行等价进程查询：

```bash
ps -eo pid,ppid,user,stat,etime,cmd | grep -E 'next|pnpm|node' | grep -v grep
```

回填要求：

- 确认是否存在名为 `mshcode` 的 PM2 进程。
- 确认状态是否为 online。
- 确认启动命令是否类似 `pnpm start --hostname 127.0.0.1 --port 3000`。
- 如果不是 PM2，记录实际进程管理方式和命令。

## 3. Nginx 与端口监听

```bash
systemctl is-active nginx
ss -ltnp | grep -E ':(80|443|3000) '
```

可选：只读查看站点配置，不修改：

```bash
sudo nginx -T 2>/dev/null | grep -A40 -B5 -E 'server_name .*mshcode|proxy_pass http://127\.0\.0\.1:3000|listen 443|listen 80'
```

回填要求：

- `nginx` 应为 `active`。
- 端口 `80`、`443` 应由 Nginx 监听。
- 端口 `3000` 应只监听本机地址，例如 `127.0.0.1:3000`，不应公开监听 `0.0.0.0:3000`。
- Nginx 反代应指向 `http://127.0.0.1:3000`。

## 4. 本机与域名 HTTP 检查

```bash
curl -I http://127.0.0.1:3000/
curl -I https://www.mshcode.com/
curl -I http://www.mshcode.com/
curl -I https://www.mshcode.com/sitemap.xml
curl -I https://www.mshcode.com/robots.txt
```

回填要求：

- `http://127.0.0.1:3000/` 应返回 `200` 或合理的 `30x`。
- `https://www.mshcode.com/` 应返回 `200`。
- `http://www.mshcode.com/` 应返回 `301` 到 `https://www.mshcode.com/`。
- `sitemap.xml` 与 `robots.txt` 应返回 `200`。

## 5. 脱敏环境变量核查

在生产应用目录执行：

```bash
cd /var/www/mshcode/app
```

先确认 PM2 进程环境中的关键变量。此命令只输出存在性、生产指向和密钥长度/前后缀，不输出完整 secret：

```bash
pm2 jlist | node - <<'NODE'
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const apps = JSON.parse(input || "[]");
  const app = apps.find((item) => item.name === "mshcode") || apps[0];
  if (!app) {
    console.log("PM2_APP=<missing>");
    process.exit(0);
  }

  const env = app.pm2_env || {};
  const keys = [
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "PAYMENT_PROVIDER",
    "ORDER_FILE_MAX_BYTES",
  ];

  function mask(key, value) {
    if (!value) return "<missing>";
    if (key.includes("KEY")) {
      return `${value.slice(0, 8)}...${value.slice(-6)} len=${value.length}`;
    }
    return value;
  }

  console.log(`PM2_APP=${app.name}`);
  for (const key of keys) {
    console.log(`${key}=${mask(key, env[key])}`);
  }

  console.log("CHECK_NEXT_PUBLIC_APP_URL=", env.NEXT_PUBLIC_APP_URL === "https://www.mshcode.com" ? "ok" : "mismatch");
  console.log("CHECK_SUPABASE_URL=", env.NEXT_PUBLIC_SUPABASE_URL === "https://lvinajipyscukaemiwys.supabase.co" ? "ok" : "mismatch");
  console.log("CHECK_PAYMENT_PROVIDER=", env.PAYMENT_PROVIDER === "mock" ? "ok" : "mismatch");
});
NODE
```

如果 PM2 没有保存这些变量，继续用当前 shell 环境做同样的脱敏核查：

```bash
node - <<'NODE'
const keys = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PAYMENT_PROVIDER",
  "ORDER_FILE_MAX_BYTES",
];

function mask(key, value) {
  if (!value) return "<missing>";
  if (key.includes("KEY")) {
    return `${value.slice(0, 8)}...${value.slice(-6)} len=${value.length}`;
  }
  return value;
}

for (const key of keys) {
  console.log(`${key}=${mask(key, process.env[key])}`);
}

console.log("CHECK_NEXT_PUBLIC_APP_URL=", process.env.NEXT_PUBLIC_APP_URL === "https://www.mshcode.com" ? "ok" : "mismatch");
console.log("CHECK_SUPABASE_URL=", process.env.NEXT_PUBLIC_SUPABASE_URL === "https://lvinajipyscukaemiwys.supabase.co" ? "ok" : "mismatch");
console.log("CHECK_PAYMENT_PROVIDER=", process.env.PAYMENT_PROVIDER === "mock" ? "ok" : "mismatch");
NODE
```

如果环境变量来自 `.env.production` 文件，使用以下只读脚本检查文件内容。该命令同样不会输出完整 key：

```bash
node - <<'NODE'
const fs = require("fs");
const path = ".env.production";
const keys = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PAYMENT_PROVIDER",
  "ORDER_FILE_MAX_BYTES",
];

function parseEnv(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 0) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    value = value.replace(/^['"]|['"]$/g, "");
    env[key] = value;
  }
  return env;
}

function mask(key, value) {
  if (!value) return "<missing>";
  if (key.includes("KEY")) {
    return `${value.slice(0, 8)}...${value.slice(-6)} len=${value.length}`;
  }
  return value;
}

if (!fs.existsSync(path)) {
  console.log(".env.production=<missing>");
  process.exit(0);
}

const env = parseEnv(fs.readFileSync(path, "utf8"));
console.log(".env.production=<present>");
for (const key of keys) {
  console.log(`${key}=${mask(key, env[key])}`);
}

console.log("CHECK_NEXT_PUBLIC_APP_URL=", env.NEXT_PUBLIC_APP_URL === "https://www.mshcode.com" ? "ok" : "mismatch");
console.log("CHECK_SUPABASE_URL=", env.NEXT_PUBLIC_SUPABASE_URL === "https://lvinajipyscukaemiwys.supabase.co" ? "ok" : "mismatch");
console.log("CHECK_PAYMENT_PROVIDER=", env.PAYMENT_PROVIDER === "mock" ? "ok" : "mismatch");
NODE
```

预期结果：

- `NEXT_PUBLIC_APP_URL=https://www.mshcode.com`
- `NEXT_PUBLIC_SUPABASE_URL=https://lvinajipyscukaemiwys.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` 存在，且只回填脱敏值。
- `SUPABASE_SERVICE_ROLE_KEY` 存在，且只回填脱敏值。
- `PAYMENT_PROVIDER=mock`
- `ORDER_FILE_MAX_BYTES` 存在，建议为 `52428800`。

## 6. 回填模板

```md
## 腾讯云只读核查回填

执行时间：
执行人：
服务器用户：
项目目录：

### 基础系统状态
- hostname：
- date -Is：
- df -h /：
- free -h：
- uptime：

### 进程
- PM2 是否存在：
- mshcode 是否 online：
- 实际启动命令：
- 如非 PM2，实际进程管理方式：

### Nginx / 端口
- nginx active：
- 80/443 监听：
- 3000 监听地址：
- proxy_pass：

### HTTP
- 127.0.0.1:3000：
- https://www.mshcode.com/：
- http://www.mshcode.com/：
- sitemap：
- robots：

### Env 脱敏结果
- NEXT_PUBLIC_APP_URL：
- NEXT_PUBLIC_SUPABASE_URL：
- NEXT_PUBLIC_SUPABASE_ANON_KEY：
- SUPABASE_SERVICE_ROLE_KEY：
- PAYMENT_PROVIDER：
- ORDER_FILE_MAX_BYTES：

### 异常
1.
2.
```
