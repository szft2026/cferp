# Cloud ERP 进销存系统

> 基于 Cloudflare Workers + D1 + Hono + Vue 3 的轻量级进销存 ERP，零服务器成本、全球 CDN 加速、自带定时备份。

## 核心特性

- **零成本部署**：Cloudflare Workers 免费套餐即可运行，D1 数据库自带冗余
- **移动加权平均成本**：每次采购自动重算均价，销售时快照固化历史毛利
- **维修管理**：维修单登记、配件领用扣库存、手填件（不入库商品/拆机件）、诊断维修说明、状态流转（维修中→已完成→已取机）、打印维修单
- **手机扫码**：摄像头实时识别条码，自动匹配商品录入（采购/销售/维修/商品登记）
- **多用户权限**：管理员 / 普通员工 / 销售收银员三级角色，按模块授权
- **安全**：SHA-256 密码哈希、HMAC 签名 Session Cookie
- **数据**：本地全量 JSON 备份与还原、WebDAV 远程定时自动备份（坚果云 / 群晖 / AList 等）、保留天数自动清理

## 功能模块

| 模块 | 功能说明 |
| --- | --- |
| 📊 数据看板 | 经营利润汇总（商品毛利+维修毛利+其他收支）、按日趋势、采购支出、应收应付账款、低库存预警、最近业务动态 |
| 📦 商品管理 | 商品 CRUD、分类、条码（支持扫码录入）、期初库存、售价、低库存阈值、服务类商品、成本手动锁定、商品停用、重复零库存商品一键清理 |
| 📥 采购入库 | 多明细采购单、商品搜索选择器、整单优惠、结算账户关联、供应商欠款自动记账、采购退货、单据修改与自选日期 |
| 📤 销售出库 | 多明细销售单、手填项（不入库商品/服务，含成本）、实时毛利（眼睛隐藏）、快速开单（数量默认1/收款自动等于小计/客户默认常规客户/账户默认现金）、销售退货、单据修改 |
| 🔧 维修管理 | 维修单登记（客户/设备/故障/诊断维修说明）、配件领用扣库存+手填件（含成本）、状态流转、维修收款计入资金流水、打印维修单（含配件明细与说明） |
| 🗄️ 库存查询 | 实时库存、库存价值、全部/有库存/零库存分类筛选、盘盈盘亏调整、负库存一键修正、商品全生命周期库存流水、打印库存清单（按分类） |
| 💰 资金账户 | 多结算账户、收款/付款/其他收入/其他支出、资金日记账（含销售收款/采购付款/维修收款）、日期范围与分项类型筛选、打印收支明细 |
| 📈 报表中心 | 经营汇总（按日趋势含销售+维修+其他收支合并）、销售利润（按商品毛利明细）、维修报表（汇总+状态+明细）、进销汇总、往来欠款、其他收支——每个报表可打印 |
| 👥 往来单位 | 供应商与客户档案、期初欠款、实时欠款余额、预收/预付状态 |
| ⚙️ 系统设置 | 系统标题与公司信息、多用户权限管理、WebDAV 自动备份配置（含定时状态独立追踪）、全量备份下载与还原、双重验证安全清库 |

## 成本核算机制

系统采用 **移动加权平均法** 进行成本与毛利核算：
- 每次采购入库时，自动根据 `(原库存×原均价 + 新入库量×新进价) / 总库存` 重算移动加权成本
- 销售出库 / 维修领用时，即时对当时成本均价进行**快照固化**，确保历史毛利不受日后进价波动影响
- 支持手动指定并**锁定成本均价**，锁定后不随采购流水变动
- 任何历史单据修改或删除后，系统自动全量重放重算，确保账实严格相符

## 部署到 Cloudflare（全新干净部署）

部署后默认是一个**全新的空进销存系统**，包含管理员默认账号（`admin` / `admin123`），不包含任何业务数据：

1. 登录 Cloudflare 并创建 D1 数据库：

   ```sh
   npx wrangler login
   npx wrangler d1 create cf-erp
   ```

2. 将上一步输出的 `database_id` 填入 `wrangler.jsonc`。

3. 部署到 Cloudflare Workers：

   ```sh
   npm run deploy
   ```

4. 访问你的 Workers 域名（建议绑定自定义域名），输入默认账号 `admin`，密码 `admin123` 登录。

5. 登录后进入「系统设置」：
   - 修改店铺名称、电话、地址
   - 修改默认密码或添加员工账号
   - 上传历史备份文件一键还原数据
   - 配置 WebDAV 远程自动备份

### 自动部署（GitHub Actions，单账号）

推送到 `main` 即自动部署，`database_id` 由工作流自动查找或创建，**不需要手动填**。

1. 在 GitHub 仓库 Settings → Secrets and variables → Actions 添加：

   | Secret | 必填 | 说明 |
   |---|---|---|
   | `CF_API_TOKEN` | ✅ | Cloudflare API Token（Workers Scripts:Edit + D1:Edit） |
   | `CF_ACCOUNT_ID` | ✅ | Cloudflare 账号 ID（32 位十六进制） |
   | `ADMIN_PASSWORD` | ⬜ | 仅首次部署（users 表为空）时写入的管理员密码 |

2. 首次部署：打开仓库 **Actions** → 左侧 **Deploy to Cloudflare** → 右侧 **Run workflow** → 选 `main` → 点绿色按钮

3. 等约 1 分钟运行变绿，访问 Workers 域名，用 `admin` / `admin123` 登录（若填了 `ADMIN_PASSWORD` 则用该密码）

4. 之后改了代码，推送到 `main` 就会自动部署，不用再点 Run workflow

工作流自动完成：建库 → 写 `database_id` → 建表 → 部署 → 健康检查，静态资源带 `run_id` 版本号自动破缓存。

完整说明见 [DEPLOY.md](./DEPLOY.md) 第 3 章。

## 本地开发

```sh
npm install
npm run dev        # 启动本地服务：http://127.0.0.1:8787
```

运行自动化集成测试：

```sh
node test/api.test.mjs
node test/retail.test.mjs
```

## 目录结构

```
cf-erp/
├── wrangler.jsonc          # Cloudflare Worker 配置（D1 绑定、静态资源、Cron）
├── DEPLOY.md               # 部署、升级、回滚、排错手册
├── deploy-cf.sh            # 本地一键部署脚本（建库→写配置→建表→部署→验证）
├── .github/workflows/
│   └── deploy.yml          # GitHub Actions 单账号自动部署
├── scripts/
│   └── patch-d1-id.mjs     # CI 中把 database_id 写入 wrangler.jsonc
├── src/
│   ├── index.ts            # 入口路由、定时触发器、自动补备份
│   ├── auth.ts             # 多用户认证与权限中间件
│   ├── users.ts            # 用户管理与权限分配
│   ├── db.ts               # 数据库初始化、列迁移、流水重算引擎
│   ├── schema.sql          # 数据表结构定义
│   ├── products.ts         # 商品、库存流水、负库存修正、重复清理
│   ├── purchases.ts        # 采购入库与退货
│   ├── sales.ts            # 销售出库与退货（含手填项）
│   ├── repairs.ts          # 维修单（配件领用、手填件、状态流转）
│   ├── accounts.ts         # 结算账户与资金流水（含资金日记账）
│   ├── parties.ts          # 往来单位（客户/供应商）
│   ├── reports.ts          # 经营汇总、销售利润、维修报表、进销汇总、欠款、收支
│   ├── backup.ts           # 全量 JSON 备份与还原
│   ├── webdav.ts           # WebDAV 远程定时备份与清理
│   └── types.d.ts          # TypeScript 环境类型定义
├── public/                 # 前端单页应用
│   ├── index.html          # UI 模板与打印模板
│   ├── app.js              # Vue 3 业务逻辑与组件
│   ├── style.css           # 现代化主题样式
│   └── vendor/             # 第三方库
│       ├── vue.global.prod.js
│       └── html5-qrcode.min.js
├── mcp-server/             # MCP 服务端（60 个工具，供 AI 客户端调用）
│   ├── src/                # TypeScript 源码（按业务模块拆分）
│   ├── dist/               # 编译产物（已提交，可直接运行）
│   └── README.md           # 安装、配置、工具清单
├── docs/
│   └── API.md              # 62 个 HTTP 接口的完整文档（必填/选填逐项标注）
└── test/                   # 集成测试
    ├── api.test.mjs
    └── retail.test.mjs
```

## MCP 集成（让 AI 直接操作进销存）

`mcp-server/` 是一个独立的 MCP 服务端，把 ERP 的 60 个能力暴露给 AI 客户端（Claude Desktop、TeleAgent、Cursor 等）：

```bash
cd mcp-server
npm install
```

在客户端配置里填三个环境变量即可：

| 变量 | 说明 |
|---|---|
| `ERP_BASE_URL` | ERP 地址，如 `https://cf-erp.xxx.workers.dev` |
| `ERP_USERNAME` | 用户名，默认 `admin` |
| `ERP_PASSWORD` | 登录密码 |

完整说明（工具清单、客户端配置、注意事项、排错）见 **[mcp-server/README.md](./mcp-server/README.md)**。

## 许可证

MIT License
