# erp-mcp-server

把 **cf-erp 进销存**的 HTTP 接口封装成 [MCP（Model Context Protocol）](https://modelcontextprotocol.io) 工具，让 AI 客户端（Claude Desktop、TeleAgent、Cursor 等）直接查询和操作 ERP。

- **60 个工具**，覆盖商品、库存、采购、销售、维修、往来单位、资金账户、报表、用户、系统设置、备份与 WebDAV
- **stdio 传输**，由 MCP 客户端作为子进程拉起，不需要额外端口
- **自动登录**：用配置的账号调用 `/api/login` 换取 `erp_session` Cookie，会话过期（401）自动重登一次并重试
- **零依赖部署**：仓库自带编译好的 `dist/`，`npm install` 后即可运行

---

## 1. 环境要求

| 项目 | 要求 |
|---|---|
| Node.js | ≥ 18（推荐 22） |
| 网络 | 能访问你的 ERP 地址（Workers 域名或本地 `wrangler dev`） |
| ERP 账号 | 管理员角色（部分工具如用户管理、备份、清库仅 admin 可用） |

---

## 2. 安装

```bash
cd mcp-server
npm install
```

仓库里已经带了编译产物 `dist/`，装完依赖就能直接跑。

改了 `src/` 里的代码才需要重新编译：

```bash
npm run build      # tsc → dist/
npm run typecheck  # 只做类型检查
```

---

## 3. 环境变量

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `ERP_BASE_URL` | ✅ | — | ERP 地址，如 `https://cf-erp.xxx.workers.dev` 或 `http://127.0.0.1:8787`（结尾不要带 `/`） |
| `ERP_USERNAME` | ⬜ | `admin` | 登录用户名 |
| `ERP_PASSWORD` | ✅ | — | 登录密码 |

> 密码改了之后，MCP 进程里缓存的会话会失效，重启客户端即可。

---

## 4. MCP 客户端配置

### 4.1 通用格式（stdio）

```json
{
  "mcpServers": {
    "erp-mcp-server": {
      "command": "node",
      "args": ["/绝对路径/cf-erp/mcp-server/dist/index.js"],
      "env": {
        "ERP_BASE_URL": "https://cf-erp.xxx.workers.dev",
        "ERP_USERNAME": "admin",
        "ERP_PASSWORD": "你的密码"
      }
    }
  }
}
```

> `args` 必须写**绝对路径**，客户端启动子进程时的当前目录不可控。

### 4.2 TeleAgent

仓库里的 `teleagent-config.json` 就是模板，把两个占位符换掉后导入即可。

### 4.3 Claude Desktop

配置文件位置：

| 系统 | 路径 |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

把 4.1 的 JSON 合并进去（`mcpServers` 里加一项），重启 Claude Desktop。

---

## 5. 工具清单（60 个）

### 商品与库存（9）

| 工具 | 说明 |
|---|---|
| `erp_list_products` | 商品列表（含实时库存、均价、流水标记） |
| `erp_create_product` | 新建商品 |
| `erp_update_product` | 修改商品（⚠️ 全量替换） |
| `erp_delete_product` | 删除商品（有流水会拒绝） |
| `erp_cleanup_duplicate_products` | 清理重复零库存商品（支持 dry-run） |
| `erp_adjust_stock` | 库存调整（盘盈/盘亏） |
| `erp_fix_negative_stock` | 负库存一键归零 |
| `erp_list_adjustments` | 盘点记录 |
| `erp_list_stock_moves` | 库存流水 |

### 采购（5）

`erp_list_purchases` · `erp_get_purchase` · `erp_create_purchase` · `erp_update_purchase` · `erp_delete_purchase`

### 销售（5）

`erp_list_sales` · `erp_get_sale` · `erp_create_sale` · `erp_update_sale` · `erp_delete_sale`

### 维修（6）

`erp_list_repairs` · `erp_get_repair` · `erp_create_repair` · `erp_update_repair` · `erp_update_repair_status` · `erp_delete_repair`

### 往来单位（4）

`erp_list_parties` · `erp_create_party` · `erp_update_party` · `erp_delete_party`

### 资金（8）

`erp_list_accounts` · `erp_create_account` · `erp_update_account` · `erp_delete_account` · `erp_list_funds` · `erp_create_fund` · `erp_update_fund` · `erp_delete_fund`

### 报表（5）

`erp_get_dashboard` · `erp_report_profit` · `erp_report_summary` · `erp_report_repairs` · `erp_report_other_funds`

### 用户（5）

`erp_list_users` · `erp_create_user` · `erp_update_user` · `erp_delete_user` · `erp_update_own_profile`

### 系统（5）

`erp_get_me` · `erp_get_company_settings` · `erp_update_company_settings` · `erp_recompute` · `erp_check_health`

### 备份与 WebDAV（8）

`erp_export_backup` · `erp_import_backup` · `erp_clear_all_data` · `erp_get_webdav_settings` · `erp_save_webdav_settings` · `erp_test_webdav_backup` · `erp_list_webdav_backups` · `erp_restore_webdav_backup`

---

## 6. 工作方式

```
MCP 客户端 ──stdio(JSON-RPC)──► erp-mcp-server ──HTTP──► Cloudflare Worker ──► D1
```

1. 首次调用工具时，自动 `POST /api/login`，从 `Set-Cookie` 提取 `erp_session`
2. 后续请求带 Cookie
3. 遇到 401 时清空会话、重登一次、重试原请求
4. 工具返回值 JSON 序列化后输出；超过 **24000 字符**会截断并提示用 `limit` / 日期范围缩小范围
5. `stdout` 只输出 JSON-RPC 协议内容，诊断日志一律走 `stderr`（否则会污染协议流）

---

## 7. 使用注意（重要）

| 注意点 | 说明 |
|---|---|
| **PUT 是全量替换** | `erp_update_product` / `erp_update_party` / `erp_update_account` / `erp_update_user` 未传的字段会被清空。改之前先调对应的 `get`/`list`，整体回传 |
| **`paid > 0` 必须给 `account_id`** | 销售、采购、维修单都适用，否则接口返回 422「已收款需选择结算账户」 |
| **收付款必须选对往来单位** | `receipt`（收款）必须是客户，`payment`（付款）必须是供应商 |
| **退货单不能改** | 只能删除后重开 |
| **删除单据会全量重算** | 库存、均价、欠款、账户余额都会按流水重放，不可撤销 |
| **`doc_date` 只认 `YYYY-MM-DD`** | 传 ISO 时间戳会被静默忽略（变成当前时间） |
| **模块权限是前端的** | 服务端只区分 admin / 非 admin，`staff` 账号能调用所有业务接口 |
| **危险工具** | `erp_clear_all_data`、`erp_import_backup`、`erp_restore_webdav_backup`、各类 `delete_*` 建议在客户端侧做二次确认 |

更完整的接口语义见 [../docs/API.md](../docs/API.md)。

---

## 8. 故障排查

| 现象 | 原因 | 解决 |
|---|---|---|
| `未配置 ERP_BASE_URL` | 环境变量没传 | 在客户端配置的 `env` 里补上 |
| `ERP 登录被拒绝（HTTP 401）` | 用户名/密码错，或账号被禁用 | 核对 `ERP_USERNAME` / `ERP_PASSWORD`；在网页上确认账号状态 |
| `连接 ERP 失败` / 502 | 地址错、服务没起、网络不通 | 先用浏览器或 `curl 地址/api/health` 验证可达 |
| `权限不足`（403） | 用了非 admin 账号调管理员接口 | 换 admin 账号，或避开用户管理/备份类工具 |
| 工具返回被截断 | 结果超过 24000 字符 | 加 `limit`、日期范围、`product_id` 等过滤条件 |
| 客户端看不到工具 | 路径写成了相对路径 | `args` 改成 `dist/index.js` 的绝对路径 |
| 改了密码后全部报 401 | 旧会话失效 | 重启 MCP 客户端（重新登录） |

---

## 9. 目录结构

```
mcp-server/
├── src/
│   ├── index.ts          # 入口：创建 McpServer、注册全部工具、stdio 连接
│   ├── client.ts         # HTTP 客户端：登录、Cookie 缓存、401 重登、错误包装
│   ├── tool-utils.ts     # 统一返回格式与截断
│   └── tools/
│       ├── products.ts   # 商品与库存
│       ├── purchases.ts  # 采购
│       ├── sales.ts      # 销售
│       ├── repairs.ts    # 维修
│       ├── parties.ts    # 往来单位
│       ├── accounts.ts   # 账户与资金流水
│       ├── reports.ts    # 看板与报表
│       ├── users.ts      # 用户
│       ├── system.ts     # 系统设置与健康检查
│       └── backup.ts     # 备份与 WebDAV
├── dist/                 # 编译产物（已提交，可直接运行）
├── teleagent-config.json # TeleAgent 配置模板
├── package.json
├── tsconfig.json
└── README.md
```
