# 部署文档

> 适用于 `cf-erp`（Cloudflare Workers + D1 + Hono + Vue 3）。
> 本文档基于实际部署过程整理，包含**踩过的坑**和验证步骤，不是照抄 README。

---

## 0. 架构与费用

| 组件 | 用途 | 免费额度 |
|---|---|---|
| Cloudflare Workers | 后端 API + 静态资源托管 | 10 万请求/天 |
| Cloudflare D1 | SQLite 数据库（13 张表） | 500 万行读/天、10 万行写/天、5GB 存储 |
| Cron Triggers | 每天定时备份到 WebDAV | 免费 |

单店铺日常使用（每天几十到几百单）远低于免费额度，**零成本**。

```
浏览器 ──► Workers（Hono 路由 + 静态资源）
              └──► D1（SQLite）
              └──► WebDAV（可选，定时备份）
```

---

## 1. 前置条件

| 项目 | 要求 | 检查命令 |
|---|---|---|
| Node.js | ≥ 18（推荐 22） | `node -v` |
| npm | ≥ 9 | `npm -v` |
| Cloudflare 账号 | 免费账号即可 | — |
| 网络 | 能访问 `api.cloudflare.com` | `curl -I https://api.cloudflare.com` |

> ⚠️ 如果机器上设了 `NPM_CONFIG_GLOBAL=true` 或 `NODE_ENV=production`，`npm install` 会装到全局并跳过 devDependencies，导致 `wrangler` 装不上。用下面的命令覆盖：
> ```bash
> env -u NPM_CONFIG_GLOBAL -u NPM_CONFIG_PREFIX NODE_ENV=development npm install
> ```

---

## 2. 方式一：手动部署（首次部署推荐）

### 2.1 获取代码

```bash
git clone <你的仓库地址> cf-erp
cd cf-erp
env -u NPM_CONFIG_GLOBAL -u NPM_CONFIG_PREFIX NODE_ENV=development npm install
```

### 2.2 登录 Cloudflare

```bash
npx wrangler login
```

浏览器会打开授权页，登录后回到终端。

> 服务器/无浏览器环境改用 API Token：
> ```bash
> export CLOUDFLARE_API_TOKEN=你的token
> export CLOUDFLARE_ACCOUNT_ID=你的account_id
> ```
> Token 权限需要：**Account → Workers Scripts:Edit**、**Account → D1:Edit**。

### 2.3 创建 D1 数据库

```bash
npx wrangler d1 create cf-erp
```

输出类似：

```
✅ Successfully created DB 'cf-erp'
database_id = "4216ecc8-a25e-4379-a3ba-db474bf4e2f7"
```

### 2.4 把 database_id 填进配置

编辑 `wrangler.jsonc`：

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "cf-erp",
    "database_id": "4216ecc8-a25e-4379-a3ba-db474bf4e2f7"   // ← 换成你的
  }
]
```

> ⚠️ **这一步不能跳过**。仓库里默认的 `database_id` 是作者账号的库，不换会部署失败或连到别人的库。

### 2.5 建表（可选）

Worker 首次收到 `/api/*` 请求时会自动执行 `ensureSchema()` 建表，所以这一步不是必须的。但建议提前跑一次，出问题能立刻看到：

```bash
npx wrangler d1 execute cf-erp --remote --file=src/schema.sql -y
```

预期输出包含 `"num_tables": 13`。

### 2.6 部署

```bash
npx wrangler deploy
```

成功输出：

```
Uploaded cf-erp (8.04 sec)
Deployed cf-erp triggers (2.71 sec)
  https://cf-erp.<你的子域>.workers.dev
  schedule: 0 18 * * *
Current Version ID: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

### 2.7 首次登录

访问 `https://cf-erp.<你的子域>.workers.dev`，用默认账号登录：

```
账号：admin
密码：admin123
```

首次访问会自动播种管理员（仅当 `users` 表为空时执行）。

### 2.8 立刻改密码

登录后：**系统设置 → 用户账号管理 → 编辑 admin → 修改密码**。

也可以直接调接口（需要旧密码）：

```bash
curl -X POST https://你的域名/api/user/profile \
  -H 'Content-Type: application/json' \
  -b 'erp_session=你的cookie' \
  -d '{"oldPassword":"admin123","newPassword":"你的新密码"}'
```

> 新密码至少 4 位。改完之后所有旧会话立即失效（会话签名密钥是密码哈希）。

---

## 3. 方式二：GitHub Actions 自动部署（单账号，推荐长期使用）

仓库自带 `.github/workflows/deploy.yml`，**推送到 `main` 就自动部署**。你只需要在 GitHub 上填 2 个必填密钥，`database_id` 由工作流自动处理。

### 3.1 创建 Cloudflare API Token

1. 登录 https://dash.cloudflare.com
2. 右上头像 → **My Profile** → 左侧 **API Tokens** → **Create Token**
3. 在模板列表中找到 **Edit Cloudflare Workers** → 点 **Use template**
4. 页面向下，**Permissions** 区块会预置三条：`Workers Scripts:Edit`、`Workers KV Storage:Edit`、`Workers Routes:Edit`
5. **关键一步**：点 **+ Add more** → 第一列选 `Account` → 第二列选 `D1` → 第三列选 `Edit`
6. **Account Resources**：`Include` → 选择你的账号
7. **Zone Resources**：`Include` → `All zones`（或只选要绑域名的那个 zone）
8. 拉到底 → **Continue to summary** → 核对权限列表里确实有 `Account / D1 / Edit` → **Create Token**
9. 复制生成的 token（**只显示这一次**，关闭页面后无法再次查看）

> ⚠️ 模板默认**不含** D1 权限，第 5 步漏掉的话，工作流会在「解析或创建 D1」步骤返回 403。
> ⚠️ 第 6 步选错账号，部署会失败在「部署 Worker」步骤（wrangler 报账号不匹配）。

### 3.2 拿 Account ID

两种方式：

- Dashboard → **Workers & Pages** → 右侧栏 **Account ID**
- 或看地址栏：`dash.cloudflare.com/<这段就是 Account ID>/...`

它是 32 位十六进制字符串，例如 `53bb427a7b1622133d2669fcb3d3237c`。

> Account ID 只是账号标识，不是密钥；真正需要保密的是 `CF_API_TOKEN`。

### 3.3 在 GitHub 添加 Secrets

仓库 → **Settings** → 左侧 **Secrets and variables** → **Actions** → 右侧 **New repository secret**，添加两次：

| Secret 名 | 必填 | 值 |
|---|---|---|
| `CF_API_TOKEN` | ✅ | 3.1 创建的 token |
| `CF_ACCOUNT_ID` | ✅ | 3.2 的 Account ID |
| `ADMIN_PASSWORD` | ⬜ | 首次部署的管理员密码；不填则保持默认 `admin123` |

> `ADMIN_PASSWORD` 只在 **`users` 表为空**时生效。后续在网页里改过密码，再部署**不会**被覆盖回去。

### 3.4 触发部署（第一次）

配好 Secrets 后**不需要改代码**，直接手动跑一次：

1. 打开仓库的 **Actions** 标签页
2. 左侧列表点 **Deploy to Cloudflare**
3. 右侧点 **Run workflow** → 分支选 `main` → 再点绿色的 **Run workflow** 按钮
4. 等待约 1 分钟，运行记录变成绿色 ✅
5. 打开 `https://cf-erp.<你的子域>.workers.dev`
6. 用默认账号登录：**用户名 `admin`，密码 `admin123`**

> 如果 3.3 里填了 `ADMIN_PASSWORD`，登录密码就是你填的那个。
> 登录成功后请立刻去「系统设置 → 用户账号管理」把密码改掉。

工作流自动执行 8 步：

| 步骤 | 作用 |
|---|---|
| 1. 检查 Secrets | 缺 `CF_API_TOKEN` / `CF_ACCOUNT_ID` 时直接报错并提示去哪个页面添加 |
| 2. 安装依赖 | `npm ci`（有 lockfile）或 `npm install` |
| 3. 解析或创建 D1 | `wrangler d1 list --json` 找同名库；没有就 `d1 create`；**自动拿到 database_id** |
| 4. 写入配置 | `node scripts/patch-d1-id.mjs <id>` 改写 `wrangler.jsonc` |
| 5. 远程建表 | `d1 execute --remote --file=src/schema.sql`（`IF NOT EXISTS`，幂等） |
| 6. 首次写密码 | 仅当 `users` 表为空且有 `ADMIN_PASSWORD` 时插入管理员（SHA-256 → base64url） |
| 7. 部署 | `sed` 把 `BUILD_VERSION` 换成 `run_id` 破缓存 → `wrangler deploy` |
| 8. 健康检查 | 轮询 `GET /api/health` 最多 10 次，失败则整个任务标红 |

部署完成后，Actions 页面会有一份运行摘要（提交号、站点地址、database_id）。

### 3.5 之后如何更新

**不用再点 Run workflow**。只要 `main` 分支有了新提交，就会自动部署。

两种常见情况：

**① 同步主仓库的更新（fork 的用户）**

打开自己仓库的首页 → 如果落后于主仓库，页面上方会显示一行提示：

> This branch is N commits behind szft2026:main.

点右边的 **Sync fork** → **Update branch**。同步完成后自动开始部署。

**② 自己改代码**

- **网页改**：打开要改的文件 → 右上角**铅笔图标** → 改完 → 页面底部 **Commit changes** → 直接提交到 `main`
- **本地改**：用 GitHub Desktop 点 **Commit** 再点 **Push**；用 VS Code 在左侧源代码管理里点 ✓ 提交，再点「同步更改」

提交之后打开仓库的 **Actions** 标签，会多出一条新的运行记录，等它变成绿色 ✅ 就是部署完成。

> 只改 `.md` 文档或 `docs/` 目录不会触发部署（省额度）。

### 3.6 常见情况

**第一次跑失败，提示缺少 CF_API_TOKEN**
→ 还没配 Secrets，按 3.3 添加后点 **Re-run all jobs**。

**想换一个 D1 库**
→ 改 `.github/workflows/deploy.yml` 顶部的 `D1_NAME`，工作流会创建新库并自动切换。

**不想每次推 markdown 都触发部署**
→ 已默认忽略 `**.md`、`docs/**`、`.gitignore`，见 `paths-ignore`。

**想部署到两个账号**
→ 本工作流是单账号版本。确实需要双账号时，复制一份 `deploy.yml`，改 `D1_NAME` 和对应的 Secrets 名，再各配一套（不建议，维护成本高）。

---

## 4. 一键部署脚本

仓库根目录有 `deploy-cf.sh`，把 2.3–2.6 合成一条命令：

```bash
CF_API_TOKEN=xxx CF_ACCOUNT_ID=yyy sh deploy-cf.sh
```

脚本做的事：

1. `wrangler whoami` 验证凭据
2. 查 `cf-erp` 库，没有就创建，拿到 `database_id`
3. 写入 `wrangler.jsonc`（原文件自动备份为 `wrangler.jsonc.bak.<时间戳>`）
4. 远程建表
5. `wrangler deploy`
6. 同步管理员密码并验证登录

可选参数：`ERP_ADMIN_PASSWORD=你的密码`（不传则保持 `admin123`）。

> ⚠️ 脚本里的密码哈希用的是 **base64url**（`src/auth.ts` 的 `sha256()` 返回 base64url，不是十六进制）。手动往 `users` 表写哈希时务必用同样的编码，否则登录永远 401。

---

## 5. 部署后必做

### 5.1 改密码

见 2.8。

### 5.2 填公司与系统信息

系统设置 → 公司与系统配置：系统标题、公司名称、电话、地址、打印页脚。这些会出现在打印小票和报表页眉。

### 5.3 配置 WebDAV 自动备份

系统设置 → WebDAV 备份 1：

| 字段 | 说明 |
|---|---|
| 启用 | 勾选 |
| 服务器地址 | 如 `https://dav.jianguoyun.com/dav/` |
| 账号 | 邮箱 |
| 密码 | **应用授权码**，不是登录密码 |
| 远程目录 | 默认 `/erp-backups` |
| 保留天数 | 1–365，默认 10 |

保存后点「测试备份」确认能上传成功。

Cron 表达式默认 `0 18 * * *`（**UTC**，即北京时间每天 02:00）。要改时区自行换算。

### 5.4 验证部署

```bash
# 健康检查
curl https://你的域名/api/health
# 期望：{"ok":true,"ts":...}

# 登录
curl -i -X POST https://你的域名/api/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"你的密码"}'
# 期望：200 + Set-Cookie: erp_session=...
```

浏览器里逐项点一遍：商品 → 采购入库 → 销售出库 → 维修单 → 资金 → 报表，确认数据联动正确。

---

## 6. 常见问题

### 6.1 部署报错 `Binding name 'ADMIN_PASSWORD' already in use`（错误码 10053）

**原因**：`wrangler.jsonc` 的 `vars` 里有明文 `ADMIN_PASSWORD`，同时又用 `wrangler secret put ADMIN_PASSWORD` 写了同名 secret。Cloudflare 不允许明文变量和 secret 同名。

**解决**（二选一）：

- 用明文变量：删掉 secret
  ```bash
  npx wrangler secret delete ADMIN_PASSWORD
  ```
- 用 secret：先删掉 `wrangler.jsonc` 里的 `vars.ADMIN_PASSWORD`，部署后再 `secret put`

> 注意：`ADMIN_PASSWORD` 只在 `users` 表为空时用于播种，改它**不会**影响已有账号的密码。

### 6.2 登录一直 401，密码明明是对的

按可能性排序：

1. **你改过密码** —— 用新密码试，别用 `admin123`
2. **`users` 表里的哈希编码不对** —— 必须是 base64url，不是十六进制
   ```bash
   # 生成正确哈希
   python3 -c "import hashlib,base64;print(base64.urlsafe_b64encode(hashlib.sha256(b'你的密码').digest()).decode().rstrip('='))"
   ```
3. **Cookie 没带上** —— 接口必须带 `Cookie: erp_session=...`
4. **账号被禁用** —— `users.status` 必须为 1

重置密码（忘记密码时）：

```bash
# 1. 算哈希（替换 新密码）
HASH=$(python3 -c "import hashlib,base64;print(base64.urlsafe_b64encode(hashlib.sha256(b'新密码').digest()).decode().rstrip('='))")

# 2. 写库
npx wrangler d1 execute cf-erp --remote -y \
  --command "UPDATE users SET password='$HASH', status=1 WHERE username='admin'"
```

### 6.3 前端改了但页面没变化

`index.html` 引用的是 `/app.js?v=BUILD_VERSION`。手动部署时这个值不会变，浏览器可能命中缓存。

- 手动部署后：**Ctrl+F5** 强制刷新
- 走 GitHub Actions：工作流会把它替换成 `run_id`，自动破缓存

### 6.4 部署失败：`database_id` 相关

检查 `wrangler.jsonc` 里的 `database_id` 是不是你自己账号的。用 `npx wrangler d1 list` 确认。

### 6.5 数据能不能迁到别的账号

可以，全量 JSON 备份自带全部 13 张表：

```bash
# 导出（管理员 Cookie）
curl -b 'erp_session=...' https://旧域名/api/backup/export -o backup.json

# 导入（新部署，管理员 Cookie）
curl -b 'erp_session=...' -X POST https://新域名/api/backup/import \
  -H 'Content-Type: application/json' \
  -d @backup.json
```

导入是**全量覆盖**，会先清空新库再写入，最后自动重算库存/欠款/余额。

### 6.6 清空全部数据

系统设置 → 数据维护 → 安全清库，需要输入确认口令 `确认清空全部数据`。

**不可恢复**，操作前先导出备份。

### 6.7 定时任务没执行

```bash
# 手动触发一次（本地调试）
curl "http://localhost:8787/cdn-cgi/local/scheduled"
```

线上 Cron 由 Cloudflare 调度，`wrangler deploy` 输出里能看到 `schedule: 0 18 * * *` 说明已注册。执行日志在 Dashboard → Workers → cf-erp → Logs。

---

## 7. 升级与回滚

### 7.1 同步更新

操作步骤见 **3.5**，要点两条：

| 你的身份 | 怎么更新 |
|---|---|
| 主仓库作者（`szft2026`） | 改完代码提交到 `main`，自动部署 |
| 从主仓库 fork 的人 | 仓库首页点 **Sync fork** → **Update branch**，自动部署 |

> fork 出来的仓库用自己的 Cloudflare 账号部署一套**独立实例**，数据、密码、域名都和主仓库互不影响。

### 7.2 回滚到上一个版本

```bash
npx wrangler deployments list          # 查看历史版本 ID
npx wrangler rollback <版本ID>          # 回滚
```

> 回滚只回滚 **Worker 代码**，**不回滚 D1 数据**。如果新版本改过表结构，回滚代码后可能不兼容，务必先备份。

### 7.3 数据备份建议

- WebDAV 自动备份：每天一次，保留 10 天（可配）
- 手动全量导出：大改动前必做
- D1 自带时间点恢复（付费功能），免费版建议依赖 JSON 备份

---

## 8. 本地开发

```bash
env -u NPM_CONFIG_GLOBAL -u NPM_CONFIG_PREFIX NODE_ENV=development npm install
npx wrangler dev          # http://127.0.0.1:8787
```

本地首次运行需要初始化本地 D1：

```bash
npx wrangler d1 execute cf-erp --local --file=src/schema.sql
```

集成测试（需要先起 `wrangler dev`）：

```bash
node test/api.test.mjs      # 61 项
node test/retail.test.mjs   # 18 项
```

---

## 9. 目录结构速查

```
cf-erp/
├── src/
│   ├── index.ts        入口、登录、公司配置、Cron
│   ├── auth.ts         会话与权限中间件（sha256 → base64url）
│   ├── db.ts           建表、列迁移、全量重算引擎
│   ├── schema.sql      13 张表结构
│   ├── products.ts     商品、库存调整、库存流水
│   ├── purchases.ts    采购入库 / 退货
│   ├── sales.ts        销售出库 / 退货（含手填项）
│   ├── repairs.ts      维修单、状态流转
│   ├── accounts.ts     结算账户、资金流水
│   ├── parties.ts      往来单位
│   ├── reports.ts      看板与四张报表
│   ├── users.ts        用户与权限
│   ├── backup.ts       全量导出 / 导入 / 清库
│   └── webdav.ts       WebDAV 定时备份
├── public/             前端（Vue 3 CDN 版，无需构建）
├── docs/API.md         62 个接口的完整文档
├── deploy-cf.sh        一键部署脚本
├── wrangler.jsonc      主配置（database_id、cron、vars）
└── test/               集成测试
```

---

## 10. 安全清单

- [ ] 已修改默认密码 `admin123`
- [ ] 没有把 `CLOUDFLARE_API_TOKEN` 提交进仓库
- [ ] GitHub Actions 的 Secret 只在 Settings 里配置
- [ ] WebDAV 用的是应用授权码，不是登录密码
- [ ] 定期检查 `wrangler deployments list`，确认没有异常部署
- [ ] 生产环境建议绑定自定义域名并开启 Cloudflare 的 WAF
