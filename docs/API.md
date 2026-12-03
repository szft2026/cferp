# Cloud ERP 接口文档

> 基于 `cf-erp` 源码逐行整理（`src/*.ts`），标注每个参数的**必填 / 选填**，供后续封装 MCP Server 或 Skill 使用。
> 版本对应线上 `8407b3d3`，路由与校验逻辑以源码为准。

---

## 0. 通用约定

### 0.1 Base URL

```
https://cf-erp.ftyw.workers.dev/api
```

自建时替换为你的 Workers 域名。所有接口都在 `/api` 前缀下。

### 0.2 认证方式

**只有 Cookie 会话，没有 Bearer Token、没有 API Key。**

| 项目 | 值 |
|---|---|
| Cookie 名 | `erp_session` |
| 获取方式 | `POST /api/login` 的响应头 `Set-Cookie` |
| 有效期 | 7 天（`Max-Age=604800`） |
| 属性 | `HttpOnly; SameSite=Lax; Path=/` |
| 令牌格式 | `<userId>.<过期时间戳>.<HMAC签名>`，签名密钥为密码哈希 |

> **对 MCP 的影响**：MCP Server 必须自己维护 cookie jar（登录一次 → 保存 cookie → 后续请求带上）。密码改掉后所有旧会话立即失效（签名密钥变了）。

**无需登录的接口**（源码 `src/auth.ts:124-131` 白名单）：

- `POST /api/login`
- `GET /api/health`
- `GET /api/settings/company`

其余全部需要登录，否则 `401 {"error":"未登录或登录已过期"}`。

### 0.3 权限模型

| 层级 | 判定 | 说明 |
|---|---|---|
| 登录 | Cookie 有效 | 所有非白名单接口 |
| 管理员 | `user.role === 'admin'` | 标注 `[管理员]` 的接口，非管理员返回 `403 {"error":"权限不足：该操作仅限管理员执行"}` |
| 模块权限 | `user.permissions: string[]` | **仅前端菜单控制，服务端不校验** |

模块权限可选值：`products` / `sales` / `repairs` / `stock` / `funds` / `reports`。

> ⚠️ 这是源码现状，不是建议：`staff` 角色即使 `permissions` 为空，也能调用所有非管理员接口。做 MCP 时如果需要严格权限，得自己在网关层拦。

### 0.4 响应约定

| 场景 | HTTP | Body |
|---|---|---|
| 查询成功 | 200 | 对象或数组 |
| 创建成功 | 201 | `{id}` 或完整单据对象 |
| 更新/删除成功 | 200 | `{ok:true}` |
| 参数或业务校验失败 | 422 | `{error:"中文原因"}` |
| 未登录 / 密码错 | 401 | `{error:"..."}` |
| 非管理员 | 403 | `{error:"..."}` |
| 资源不存在 | 404 | `{error:"..."}` |
| 服务端异常 | 500 | `{error:"..."}` |

**错误信息是中文，可以直接展示给用户，但不要用它做程序判断**（文案会变），判断请用 HTTP 状态码。

### 0.5 数据格式

| 类型 | 规则 |
|---|---|
| 金额 | `number`，单位元，服务端 `round2` 保留两位 |
| 业务日期 `doc_date` | `"YYYY-MM-DD"`，服务端转成当天 `12:00:00Z` 存储；格式不合法则**静默忽略**（用当前时间） |
| 时间过滤 `from` / `to` | ISO 8601 字符串，与 `created_at` 做**字符串比较**（定宽 ISO 文本），所以 `to` 是**开区间**：`created_at < to` |
| 列表分页 | 只有部分接口支持 `limit` / `offset`，无总数返回 |
| 空值 | 字符串字段传 `""` 与不传等价（服务端 `?? ''`） |

### 0.6 ⚠️ PUT 是全量替换

`PUT /api/products/:id`、`/api/parties/:id`、`/api/accounts/:id`、`/api/users/:id` 都是**整行覆盖**：

- 没传的字段会被写成空串或 0，**不是"保持不变"**
- 改一个字段也要把其余字段一起传回

`PUT /api/sales/:id`、`/api/purchases/:id`、`/api/repairs/:id`、`/api/funds/:id` 是**整单重建**（明细全删重插），同理。

### 0.7 写操作的一致性

- 新建单据：`db.batch()` 原子写入，同时**增量**更新库存 / 欠款 / 账户余额
- 修改或删除单据：写入后调用 `recomputeAll()` 或 `recomputeMoney()`，按**全部流水重放**重算
- 没有乐观锁、没有幂等键：**重试可能产生重复单据**

---

## 1. 接口总览

| # | 方法 | 路径 | 权限 | 用途 |
|---|---|---|---|---|
| 1 | POST | `/api/login` | 公开 | 登录 |
| 2 | POST | `/api/logout` | 登录 | 退出 |
| 3 | GET | `/api/me` | 登录 | 当前用户 |
| 4 | GET | `/api/health` | 公开 | 健康检查 |
| 5 | GET | `/api/products` | 登录 | 商品列表 |
| 6 | POST | `/api/products` | 登录 | 新建商品 |
| 7 | PUT | `/api/products/:id` | 登录 | 修改商品（全量） |
| 8 | DELETE | `/api/products/:id` | 登录 | 删除商品 |
| 9 | POST | `/api/products/cleanup-duplicates` | 登录 | 清理重复零库存商品 |
| 10 | POST | `/api/products/:id/adjustments` | 登录 | 库存调整（盘盈盘亏） |
| 11 | POST | `/api/products/fix-negative-stock` | 登录 | 负库存一键归零 |
| 12 | GET | `/api/adjustments` | 登录 | 调整记录 |
| 13 | GET | `/api/stock/moves` | 登录 | 库存流水 |
| 14 | GET | `/api/purchases` | 登录 | 采购单列表 |
| 15 | GET | `/api/purchases/:id` | 登录 | 采购单详情 |
| 16 | POST | `/api/purchases` | 登录 | 新建采购 / 退货 |
| 17 | PUT | `/api/purchases/:id` | 登录 | 修改采购单 |
| 18 | DELETE | `/api/purchases/:id` | 登录 | 删除采购单 |
| 19 | GET | `/api/sales` | 登录 | 销售单列表 |
| 20 | GET | `/api/sales/:id` | 登录 | 销售单详情 |
| 21 | POST | `/api/sales` | 登录 | 新建销售 / 退货 |
| 22 | PUT | `/api/sales/:id` | 登录 | 修改销售单 |
| 23 | DELETE | `/api/sales/:id` | 登录 | 删除销售单 |
| 24 | GET | `/api/repairs` | 登录 | 维修单列表 |
| 25 | GET | `/api/repairs/:id` | 登录 | 维修单详情 |
| 26 | POST | `/api/repairs` | 登录 | 新建维修单 |
| 27 | PUT | `/api/repairs/:id` | 登录 | 修改维修单 |
| 28 | POST | `/api/repairs/:id/status` | 登录 | 流转状态 |
| 29 | DELETE | `/api/repairs/:id` | 登录 | 删除维修单 |
| 30 | GET | `/api/parties` | 登录 | 往来单位列表 |
| 31 | POST | `/api/parties` | 登录 | 新建往来单位 |
| 32 | PUT | `/api/parties/:id` | 登录 | 修改往来单位 |
| 33 | DELETE | `/api/parties/:id` | 登录 | 删除往来单位 |
| 34 | GET | `/api/accounts` | 登录 | 结算账户列表 |
| 35 | POST | `/api/accounts` | 登录 | 新建账户 |
| 36 | PUT | `/api/accounts/:id` | 登录 | 修改账户 |
| 37 | DELETE | `/api/accounts/:id` | 登录 | 删除账户 |
| 38 | GET | `/api/funds` | 登录 | 资金日记账 |
| 39 | POST | `/api/funds` | 登录 | 收付款 / 其他收支 |
| 40 | PUT | `/api/funds/:id` | 登录 | 修改流水 |
| 41 | DELETE | `/api/funds/:id` | 登录 | 删除流水 |
| 42 | GET | `/api/dashboard` | 登录 | 数据看板 |
| 43 | GET | `/api/reports/profit` | 登录 | 毛利报表 |
| 44 | GET | `/api/reports/summary` | 登录 | 进销存汇总 |
| 45 | GET | `/api/reports/repairs` | 登录 | 维修报表 |
| 46 | GET | `/api/reports/otherfunds` | 登录 | 其他收支报表 |
| 47 | GET | `/api/users` | 管理员 | 用户列表 |
| 48 | POST | `/api/users` | 管理员 | 新建用户 |
| 49 | PUT | `/api/users/:id` | 管理员 | 修改用户 |
| 50 | DELETE | `/api/users/:id` | 管理员 | 删除用户 |
| 51 | POST | `/api/user/profile` | 登录 | 改自己资料/密码 |
| 52 | GET | `/api/settings/company` | 公开 | 公司信息 |
| 53 | POST | `/api/settings/company` | 管理员 | 保存公司信息 |
| 54 | POST | `/api/admin/recompute` | 管理员 | 全量重算 |
| 55 | GET | `/api/backup/export` | 管理员 | 导出全库 |
| 56 | POST | `/api/backup/import` | 管理员 | 导入还原 |
| 57 | POST | `/api/backup/clear-all` | 管理员 | 清空数据 |
| 58 | GET | `/api/settings/webdav` | 管理员 | 读 WebDAV 配置 |
| 59 | POST | `/api/settings/webdav` | 管理员 | 存 WebDAV 配置 |
| 60 | POST | `/api/settings/webdav/test` | 管理员 | 立即备份一次 |
| 61 | POST | `/api/settings/webdav/list` | 管理员 | 列远程备份 |
| 62 | POST | `/api/settings/webdav/restore` | 管理员 | 从远程还原 |

---

## 2. 认证

### 2.1 POST /api/login

登录并下发会话 Cookie。

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `username` | string | 选填 | `"admin"` | 传空串也按 `admin` 处理 |
| `password` | string | **必填** | — | 明文，服务端 SHA-256(base64url) 比对 |

```json
{"username":"admin","password":"admin123"}
```

**200**

```json
{"ok":true,"user":{"id":1,"username":"admin","name":"超级管理员","role":"admin","status":1,"permissions":[]}}
```

响应头：`Set-Cookie: erp_session=1.1796...; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax`

**401** `{"error":"用户名或密码错误，或账号已被禁用"}`

> 首次登录会触发 `ensureDefaultAdmin`：仅当 `users` 表为空时插入默认管理员（用户名取 `sys_config.admin_username`，密码取 `sys_config.admin_password` → 环境变量 `ADMIN_PASSWORD` → 兜底 `admin123`）。

### 2.2 POST /api/logout

无参数。清除 Cookie，返回 `{ok:true}`。

### 2.3 GET /api/me

无参数。返回当前用户对象，未登录 401。

---

## 3. 商品与库存

### 3.1 GET /api/products

无参数。返回**全部商品**（含已停用 `archived=1`），按 `id` 倒序。

每行在 `products` 表字段之外附加三个布尔标记（SQLite 返回 0/1）：

| 字段 | 含义 |
|---|---|
| `has_purchase` | 是否有采购流水（有则禁止删除） |
| `has_sale` | 是否有销售流水 |
| `has_adjust` | 是否有盘点记录 |

主要字段：`id, name, sku, barcode, category, unit, stock, avg_cost, initial_stock, initial_cost, sale_price, low_stock, no_stock, cost_manual, archived`

### 3.2 POST /api/products

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `name` | string | **必填** | — | 空则 422「商品名称不能为空」 |
| `sku` | string | 选填 | 自动编号 | 留空时取现有纯数字编号最大值 +1 |
| `barcode` | string | 选填 | `""` | 条码 |
| `category` | string | 选填 | `""` | 分类 |
| `unit` | string | 选填 | `"件"` | 单位 |
| `initial_stock` | number | 选填 | `0` | 期初库存；`no_stock=true` 时强制 0 |
| `initial_cost` | number | 选填 | `0` | 期初成本，同时作为初始 `avg_cost` |
| `sale_price` | number | 选填 | `0` | 售价 |
| `low_stock` | number | 选填 | `0` | 低库存阈值；`no_stock=true` 时强制 0 |
| `no_stock` | boolean | 选填 | `false` | 服务类商品，不跟踪库存 |

**201** `{"id":12}`

**422 名称重复**：`{"error":"商品「A」已存在，如需区分规格请在名称后加后缀"}`

### 3.3 PUT /api/products/:id

**全量替换**。未传的字符串字段会变 `""`，数值字段变 `0`，布尔变 `false`。

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `name` | string | **必填** | — | |
| `sku` | string | 选填 | `""` | |
| `barcode` | string | 选填 | `""` | |
| `category` | string | 选填 | `""` | |
| `unit` | string | 选填 | `"件"` | |
| `sale_price` | number | 选填 | `0` | |
| `low_stock` | number | 选填 | `0` | |
| `archived` | boolean | 选填 | `false` | 停用 |
| `no_stock` | boolean | 选填 | `false` | |
| `avg_cost` | number | 选填 | — | 传了就**锁定**成本（`cost_manual=1`） |
| `cost_manual` | boolean | 选填 | — | 显式传 `false` 才解除锁定并按流水重算 |

**库存和期初不能通过这个接口改**，要用 3.5 库存调整。

**200** `{"ok":true}` / **404** `{"error":"商品不存在"}`

**422 名称重复**：改成其他商品已用的名称会返回同样错误。

### 3.4 DELETE /api/products/:id

有任意进出流水（采购/销售/维修/盘点）时拒绝：**422** `{"error":"该商品已有进出流水，不能删除；可在编辑中停用"}`

### 3.5 POST /api/products/:id/adjustments

库存调整（盘盈正数 / 盘亏负数）。

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `qty` | number | **必填** | — | 调整量，不能为 0；负数为盘亏 |
| `reason` | string | 选填 | `""` | 原因 |

**201** `{"ok":true}`

**422** 场景：`no_stock` 商品、调整后库存为负、商品不存在（404）。

### 3.6 POST /api/products/fix-negative-stock

无参数。给每个负库存商品补一条盘盈调整并归零，返回 `{ok:true, fixed:[{id,name,before}], total}`。

### 3.7 POST /api/products/cleanup-duplicates

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `dry` | boolean | 选填 | `false` | `true` 只预览不执行 |

规则：同名且库存为 0 的非首个商品 → 无流水则删除，有流水则归档。
返回 `{ok, deleted:[], archived:[], total, dry}`。

### 3.8 GET /api/adjustments

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `limit` | number | 选填 | `100` | 上限 500 |

返回 `[{id, product_id, qty, reason, created_at, product_name, unit}]`。

### 3.9 GET /api/stock/moves

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `limit` | number | 选填 | `200` | 上限 1000 |
| `product_id` | number | 选填 | `0` | 0 或省略 = 全部商品 |

返回合并流水：`{product_id, type: 'purchase'|'sale'|'adjust', kind, qty, price, created_at, ref_id, note}`。
服务类商品（`no_stock=1`）不产生库存流水。

---

## 4. 采购

### 4.1 GET /api/purchases

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `limit` | number | 选填 | `100` | 上限 500 |
| `offset` | number | 选填 | `0` | |
| `kind` | string | 选填 | 全部 | `normal` 采购单 / `return` 退货单 |
| `from` | string | 选填 | — | ISO 时间，`created_at >= from` |
| `to` | string | 选填 | — | ISO 时间，`created_at < to`（开区间） |
| `party_id` | number | 选填 | — | 按供应商筛选（对应 `supplier_id`） |
| `q` | string | 选填 | — | 关键字，模糊匹配供应商名 / 备注 / 明细商品名 |

返回 `[{...purchases, item_count}]`，按 id 倒序。

### 4.2 GET /api/purchases/:id

返回单头 + `items[]` + 供应商联系方式（`supplier_phone / supplier_address / supplier_contact_man`）。
明细含 `product_name, sku, unit`。

### 4.3 POST /api/purchases

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `kind` | string | 选填 | `normal` | `normal` 入库 / `return` 退货 |
| `supplier_id` | number\|null | 选填 | `null` | 传了才挂供应商欠款 |
| `supplier_name` | string | 选填 | `""` | 快照名称 |
| `note` | string | 选填 | `""` | |
| `discount` | number | 选填 | `0` | 整单优惠，自动夹在 `[0, total]` |
| `paid` | number | 选填 | `0` | 已付款，自动夹在 `[0, net]`；>0 时**必须**给 `account_id` |
| `account_id` | number\|null | 选填 | `null` | 结算账户 |
| `refund_way` | string | 选填 | `debt` | 仅 `kind=return`：`debt` 冲欠款 / `account` 退账户 |
| `doc_date` | string | 选填 | 当前时间 | `YYYY-MM-DD` |
| `items` | array | **必填** | — | 至少一条 `qty>0` 的明细 |

`items[]` 元素：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `product_id` | number | **必填** | 必须存在且 `no_stock=0` |
| `qty` | number | **必填** | `>0`，否则该行被静默丢弃 |
| `unit_cost` | number | **必填** | `>=0`，否则 422 |

服务端行为：
- `total = Σ(qty × unit_cost)`，`net = total - discount`
- 入库时重算移动加权均价（`cost_manual=1` 的商品只加库存）
- `supplier_id` 存在时：入库挂 `net - paid` 欠款；退货按 `refund_way` 冲欠款或退账户

**201** 返回完整单据对象。

### 4.4 PUT /api/purchases/:id

参数同 4.3（`kind` 被忽略）。**退货单不可改**：422 `{"error":"退货单不支持修改，可删除后重新开具"}`。
明细整体替换后 `recomputeAll()`。

### 4.5 DELETE /api/purchases/:id

删单 + 全量重算。404 若不存在。

---

## 5. 销售

### 5.1 GET /api/sales

参数同 4.1（`limit/offset/kind/from/to`），另外：

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `party_id` | number | 选填 | — | 按客户筛选（对应 `customer_id`） |
| `q` | string | 选填 | — | 关键字，模糊匹配客户名 / 备注 / 明细商品名 |

### 5.2 GET /api/sales/:id

单头 + `items[]` + 客户联系方式。

### 5.3 POST /api/sales

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `kind` | string | 选填 | `normal` | `normal` 出库 / `return` 退货 |
| `customer_id` | number\|null | 选填 | `null` | 传了才挂客户欠款 |
| `customer_name` | string | 选填 | `""` | |
| `note` | string | 选填 | `""` | |
| `discount` | number | 选填 | `0` | 夹在 `[0, total]` |
| `paid` | number | 选填 | `0` | 夹在 `[0, net]`；>0 时必须给 `account_id` |
| `account_id` | number\|null | 选填 | `null` | |
| `refund_way` | string | 选填 | `debt` | 仅 `kind=return` |
| `doc_date` | string | 选填 | 当前时间 | |
| `items` | array | **必填** | — | 至少一条 `qty>0` |

`items[]` 元素（支持**手填项**）：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `product_id` | number | 选填 | 不传/0 = 手填项（不入库商品、服务） |
| `name` | string | 手填项**必填** | 有 `product_id` 时忽略 |
| `qty` | number | **必填** | `>0` |
| `unit_price` | number | **必填** | `>=0` |
| `unit_cost` | number | 选填 | 仅手填项使用，默认 0；有 `product_id` 时自动快照 `avg_cost` |

校验：
- 出库（`normal`）时库存不足直接 422，报错含商品名与现有库存
- 手填项不给 `name` → 422
- `unit_price < 0` → 422

**201** 返回完整单据对象。

### 5.4 PUT /api/sales/:id

参数同 5.3。退货单不可改。
库存校验会把本单原有出库量"还回"再比较，所以改数量不会误判不足。

### 5.5 DELETE /api/sales/:id

删单 + 全量重算。

---

## 6. 维修

### 6.1 GET /api/repairs

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `from` | string | 选填 | — | `created_at >= from` |
| `to` | string | 选填 | — | `created_at < to` |
| `status` | string | 选填 | 全部 | `repairing` / `done` / `closed` |
| `party_id` | number | 选填 | — | 按客户筛选（对应 `customer_id`） |
| `q` | string | 选填 | — | 关键字，模糊匹配客户名 / 电话 / 设备 / 故障 / 说明 / 备注 |

固定 `LIMIT 500`，无分页。返回 `[{...repairs, item_count}]`。

### 6.2 GET /api/repairs/:id

单头 + `items[]`（含 `product_name`）。

### 6.3 POST /api/repairs

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `customer_id` | number\|null | 选填 | `null` | 传了才挂欠款 |
| `customer_name` | string | 选填 | `""` | |
| `phone` | string | 选填 | `""` | |
| `device` | string | 选填 | `""` | 设备/型号 |
| `fault` | string | 选填 | `""` | 故障描述 |
| `solution` | string | 选填 | `""` | 诊断维修说明（打印可见） |
| `fee` | number | 选填 | `0` | 维修费（人工） |
| `discount` | number | 选填 | `0` | 夹在 `[0, net]` |
| `paid` | number | 选填 | `0` | 夹在 `[0, net-discount]`；>0 必须给 `account_id` |
| `account_id` | number\|null | 选填 | `null` | |
| `note` | string | 选填 | `""` | |
| `doc_date` | string | 选填 | 当前时间 | |
| `items` | array | 选填 | `[]` | 配件明细，可为空（纯人工维修） |

`items[]`：同 5.3 的手填项规则。

计算：`parts_total = Σ(qty × unit_price)`，`net = fee + parts_total`，欠款 = `net - discount - paid`。
新建后状态固定 `repairing`。

### 6.4 PUT /api/repairs/:id

参数同 6.3，整单重建后重算。**`status` 不在这里改**，用 6.5。

### 6.5 POST /api/repairs/:id/status

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `status` | string | **必填** | 只能是 `repairing` / `done` / `closed` |

**422** `{"error":"无效的状态"}`

### 6.6 DELETE /api/repairs/:id

删单 + 重算。

---

## 7. 往来单位

### 7.1 GET /api/parties

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `type` | string | 选填 | 全部 | `supplier` / `customer`，其他值忽略 |

返回 `[{id, type, name, phone, address, contact_man, note, opening_debt, debt, created_at}]`，`debt` 为实时欠款余额（正数=对方欠我 / 我欠对方）。

### 7.2 POST /api/parties

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `type` | string | **必填** | — | `supplier` 或 `customer`，否则 422 |
| `name` | string | **必填** | — | |
| `phone` | string | 选填 | `""` | |
| `address` | string | 选填 | `""` | |
| `contact_man` | string | 选填 | `""` | 联系人 |
| `note` | string | 选填 | `""` | |
| `opening_debt` | number | 选填 | `0` | 期初欠款，同时初始化 `debt` |

**201** `{"id":3}`

**422 名称重复**：同类型下同名会返回 `{"error":"客户「张三」已存在"}`（或「供应商」）。同一名称可以既是客户又是供应商。

### 7.3 PUT /api/parties/:id

**全量替换**，`name` 必填，其余同 7.2（`type` 不可改）。

**422 名称重复**：改成同类型下已存在的名称会被拒绝。

### 7.4 DELETE /api/parties/:id

**没有任何保护**：直接删，即使有关联单据（历史单据靠 `customer_name` 快照保留名称）。

---

## 8. 资金

### 8.1 GET /api/accounts

无参数。返回 `[{id, name, opening_balance, balance, note}]`。

### 8.2 POST /api/accounts

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `name` | string | **必填** | — | 空则 422 |
| `opening_balance` | number | 选填 | `0` | 负数按 0 处理；同时作为初始 `balance` |
| `note` | string | 选填 | `""` | |

**201** `{"id":5}`

**422 名称重复**：`{"error":"账户名称「现金」已存在"}`

### 8.3 PUT /api/accounts/:id

全量替换，`name` 必填。改完自动 `recomputeMoney()` 重算余额。

**422 名称重复**：改成其他账户已用的名称会被拒绝。

### 8.4 DELETE /api/accounts/:id

有资金流水 / 销售收款 / 采购付款关联时拒绝：**422** `{"error":"该账户已有资金流水，不能删除"}`

### 8.5 GET /api/funds

资金日记账，**合并三个来源**：

1. `funds` 表（手工收付款、其他收支）
2. 销售单的 `paid`（`type='sale_paid'`）
3. 采购单的 `paid`（`type='purchase_paid'`）
4. 维修单的 `paid`（`type='repair_paid'`）

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `limit` | number | 选填 | `200` | 上限 500 |
| `type` | string | 选填 | 全部 | `receipt` / `payment` / `income` / `expense` / `sale_paid` / `purchase_paid` / `repair_paid` |
| `from` | string | 选填 | — | `created_at >= from` |
| `to` | string | 选填 | — | `created_at < to` |

返回 `[{id, type, party_id, party_name, account_id, amount, note, created_at, ref_kind, ref_id}]`。
`ref_kind` / `ref_id` 仅单据来源有值（指向 sales/purchases/repairs）。

> 注意：`id` 在不同来源间会重复，不能当唯一键。

### 8.6 POST /api/funds

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `type` | string | **必填** | — | `receipt` 收款 / `payment` 付款 / `income` 其他收入 / `expense` 其他支出 |
| `amount` | number | **必填** | — | `>0` |
| `account_id` | number | **必填** | — | 必须存在 |
| `party_id` | number\|null | 条件必填 | `null` | `receipt`/`payment` **必填**，且类型要匹配（收款→客户，付款→供应商）；`income`/`expense` 可选 |
| `party_name` | string | 选填 | `""` | 传了 `party_id` 时被覆盖为对方名称 |
| `note` | string | 选填 | `""` | |
| `doc_date` | string | 选填 | 当前时间 | |

**201** `{"ok":true}`

服务端效果：`receipt/income` 加余额，`payment/expense` 减余额；`receipt/payment` 同时冲减对方欠款。

### 8.7 PUT /api/funds/:id

参数同 8.6。只能改 `funds` 表来源的流水，单据来源的流水拒绝：
**422** `{"error":"单据内流水不可单独修改，请调整对应单据"}`

### 8.8 DELETE /api/funds/:id

删除后 `recomputeMoney()`。只对 `funds` 表记录有效。

---

## 9. 报表

所有报表共用时间参数：

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `from` | string | 选填 | `2000-01-01T00:00:00.000Z` | ISO 时间 |
| `to` | string | 选填 | `9999-12-31T23:59:59.999Z` | ISO 时间，开区间 |

### 9.1 GET /api/dashboard

返回：

```json
{
  "sales": {"orders":0,"revenue":0,"discount":0,"cost":0,"profit":0},
  "purchases": {"orders":0,"total":0},
  "money": {"accountTotal":0,"customerDebt":0,"supplierDebt":0,"otherNet":0},
  "repair": {"orders":0,"profit":0},
  "lowStock": [],
  "counts": {"products":0,"parties":0,"accounts":0},
  "recentSales": [],
  "recentPurchases": []
}
```

> ⚠️ `repair.orders` **恒为 0**（源码 `src/reports.ts` 里写死 `orders: 0`，只统计了 profit）。要维修单数请用 `/api/reports/repairs` 的 `total.n`。
> `lowStock` 只返回 `low_stock > 0 且 stock <= low_stock 且未停用` 的前 20 条。
> `counts.products` 只统计 `archived = 0` 的商品。

### 9.2 GET /api/reports/profit

```json
{
  "from":"...","to":"...",
  "rows":[{"product_id":1,"name":"A","unit":"件","qty":10,"revenue":100,"cost":60,"profit":40}],
  "daily":[{"d":"2026-12-01","revenue":100,"cost":60,"discount":0,"orders":1}],
  "overviewDaily":[{"d":"...","orders":1,"saleProfit":40,"repairProfit":0,"otherNet":0,"profit":40}],
  "discount": 0,
  "manualSale": {"revenue":0,"cost":0,"profit":0},
  "total": {"revenue":0,"cost":0,"profit":0},
  "repair": {"n":0,"revenue":0,"cost":0,"profit":0}
}
```

`rows` 只含**有商品 ID** 的销售；手填项汇总在 `manualSale`。

### 9.3 GET /api/reports/summary

进销存汇总，返回 `{from, to, rows:[{product_id,name,unit,avg_cost,opening,purchase_in,purchase_return,sale_out,sale_return,repair_out,adjust_in,adjust_out,closing}]}`。

### 9.4 GET /api/reports/repairs

```json
{"from":"...","to":"...",
 "total":{"n":0,"receivable":0,"paid":0,"cost":0,"profit":0,"unpaid":0},
 "byStatus":[{"status":"repairing","n":1}],
 "list":[...]}
```

### 9.5 GET /api/reports/otherfunds

```json
{"income":0,"expense":0,"n":0,
 "daily":[{"d":"2026-12-01","income":0,"expense":0,"n":0}],
 "list":[{"...funds","account_name":"现金"}]}
```

---

## 10. 用户与权限

### 10.1 GET /api/users `[管理员]`

返回 `[{id, username, name, role, status, permissions, phone, note, created_at}]`（**不含密码哈希**）。

### 10.2 POST /api/users `[管理员]`

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `username` | string | **必填** | — | 2–20 位，允许中文/字母/数字/`_`/`-`；重名 422 |
| `password` | string | **必填** | — | ≥4 位 |
| `name` | string | 选填 | 同 `username` | 显示名 |
| `role` | string | 选填 | `staff` | `admin` / `staff` / `sales`，其他值按 `staff` |
| `permissions` | string[] | 选填 | `[]` | `products`/`sales`/`repairs`/`stock`/`funds`/`reports` |
| `phone` | string | 选填 | `""` | |
| `note` | string | 选填 | `""` | |

`status` 固定为 1。**201** `{"id":2,"ok":true}`

### 10.3 PUT /api/users/:id `[管理员]`

全量替换，参数同上但无 `username`（不可改），另有：

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `status` | number | 选填 | `0` 禁用 / 其他 `1` 启用 |
| `newPassword` | string | 选填 | ≥4 位才生效，重置密码 |

保护：不能禁用自己、不能把自己降级、不能降级自己的管理员角色（422）。

### 10.4 DELETE /api/users/:id `[管理员]`

保护：不能删自己；不能删掉最后一个激活管理员。

### 10.5 POST /api/user/profile

改自己的资料/密码。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `name` | string | 选填 | 不传则不变 |
| `phone` | string | 选填 | 不传则不变 |
| `oldPassword` | string | 改密码时**必填** | 校验失败 422「当前密码不正确」 |
| `newPassword` | string | 选填 | ≥4 位 |

---

## 11. 系统设置

### 11.1 GET /api/settings/company （公开）

```json
{"app_title":"Cloud ERP 进销存","company_name":"我的企业/店铺","company_phone":"","company_address":"","company_contact":"","print_footer_note":"诚信服务 · 品质保证"}
```

### 11.2 POST /api/settings/company `[管理员]`

所有字段**选填**，只更新传了的（与 PUT 全量替换不同）：

`app_title` / `company_name` / `company_phone` / `company_address` / `company_contact` / `print_footer_note`

`app_title` 传空串会被重置为 `"Cloud ERP 进销存"`。

### 11.3 POST /api/admin/recompute `[管理员]`

无参数。按全部流水重放重算库存、均价、欠款、账户余额。返回 `{ok:true, ...统计}`。

---

## 12. 备份

### 12.1 GET /api/backup/export `[管理员]`

无参数。返回 JSON，带 `Content-Disposition: attachment`。

```json
{"version":1,"generator":"Cloud ERP","exported_at":"...","counts":{...},
 "tables":{"users":[],"accounts":[],"parties":[],"products":[],"purchases":[],
           "purchase_items":[],"sales":[],"sale_items":[],"repairs":[],
           "repair_items":[],"funds":[],"adjustments":[],"sys_config":[]}}
```

### 12.2 POST /api/backup/import `[管理员]` ⚠️ 危险

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `tables` | object | **必填** | 结构同 12.1；缺失或非对象 → 422 |

**全量覆盖**：先清空 13 张表，再按 100 条一批插入，最后 `recomputeAll()`。
返回 `{ok:true, imported:{表名:行数}}`。

### 12.3 POST /api/backup/clear-all `[管理员]` ⚠️ 不可恢复

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `confirmation` | string | **必填** | 必须精确等于 `确认清空全部数据` |

清空所有业务表，保留表结构与当前用户。口令不符 422。

---

## 13. WebDAV 远程备份

### 13.1 GET /api/settings/webdav `[管理员]`

返回 `{slot1:{...}, slot2:{...}}`，密码字段固定返回 `"******"`，另有 `has_password` 布尔。

### 13.2 POST /api/settings/webdav `[管理员]`

| 参数 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `slot` | number | 选填 | `1` | `1` 或 `2`，其他值按 1 |
| `enabled` | boolean | 选填 | `false` | |
| `url` | string | 选填 | 原值 | 服务器地址 |
| `username` | string | 选填 | 原值 | |
| `password` | string | 选填 | 原值 | 传 `"******"` 或空 = 保留原密码 |
| `remote_dir` | string | 选填 | `/erp-backups` | |
| `keep_days` | number | 选填 | `10` | 自动清理保留天数，夹在 `[1,365]` |

### 13.3 POST /api/settings/webdav/test `[管理员]`

| 参数 | 类型 | 必填 | 默认 |
|---|---|---|---|
| `slot` | number | 选填 | `1` |

立即执行一次上传，返回 `{ok:true, filename}` 或 422 带原因。

### 13.4 POST /api/settings/webdav/list `[管理员]`

| 参数 | 类型 | 必填 | 默认 |
|---|---|---|---|
| `slot` | number | 选填 | `1` |

返回 `{ok:true, files:[{name, size, modified}]}`。连接失败时 HTTP 200 但带 `error` 字段，**注意判断**。

### 13.5 POST /api/settings/webdav/restore `[管理员]` ⚠️ 危险

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `slot` | number | 选填 | 默认 1 |
| `filename` | string | **必填** | 纯文件名，含 `/` `\` `..` 会被拒 |

下载远程备份并全量覆盖还原。

---

## 14. 封装成 MCP / Skill 的建议

### 14.1 先解决认证

这个项目**没有 Token 认证**，MCP Server 需要：

1. 启动时用 `ADMIN_USER` / `ADMIN_PASS` 调 `/api/login`，把 `Set-Cookie` 存进内存
2. 每个请求带上 `Cookie: erp_session=...`
3. 收到 401 时自动重登一次再重试（密码改了会导致签名失效）
4. 不要在工具参数里暴露用户名密码

### 14.2 建议的工具清单

**读（安全，可自由调用）**

| 工具名 | 映射 | 关键参数 |
|---|---|---|
| `erp_get_dashboard` | GET /dashboard | `from?`, `to?` |
| `erp_list_products` | GET /products | — |
| `erp_list_stock_moves` | GET /stock/moves | `product_id?`, `limit?` |
| `erp_list_parties` | GET /parties | `type?` |
| `erp_list_accounts` | GET /accounts | — |
| `erp_list_funds` | GET /funds | `type?`, `from?`, `to?`, `limit?` |
| `erp_list_sales` | GET /sales | `kind?`, `from?`, `to?`, `limit?`, `offset?` |
| `erp_get_sale` | GET /sales/:id | `id` |
| `erp_list_purchases` | GET /purchases | 同上 |
| `erp_list_repairs` | GET /repairs | `status?`, `from?`, `to?` |
| `erp_report_profit` | GET /reports/profit | `from?`, `to?` |
| `erp_report_stock_summary` | GET /reports/summary | `from?`, `to?` |
| `erp_report_repairs` | GET /reports/repairs | `from?`, `to?` |
| `erp_report_otherfunds` | GET /reports/otherfunds | `from?`, `to?` |

**写（建议要求确认）**

| 工具名 | 映射 | 必填参数 |
|---|---|---|
| `erp_create_product` | POST /products | `name` |
| `erp_update_product` | PUT /products/:id | `id`, `name` + 全量字段 |
| `erp_adjust_stock` | POST /products/:id/adjustments | `id`, `qty`(≠0) |
| `erp_create_party` | POST /parties | `type`, `name` |
| `erp_create_sale` | POST /sales | `items[].qty`, `items[].unit_price` |
| `erp_create_purchase` | POST /purchases | `items[].product_id`, `qty`, `unit_cost` |
| `erp_create_repair` | POST /repairs | 无（全部选填），但 `device`/`fault` 实际必填 |
| `erp_set_repair_status` | POST /repairs/:id/status | `id`, `status` |
| `erp_create_fund` | POST /funds | `type`, `amount`, `account_id`（收付款还需 `party_id`） |

**危险（必须二次确认，默认关闭）**

| 工具名 | 映射 | 风险 |
|---|---|---|
| `erp_delete_sale` / `erp_delete_purchase` / `erp_delete_repair` | DELETE | 连带重算库存与欠款 |
| `erp_delete_product` / `erp_delete_party` / `erp_delete_account` | DELETE | 往来单位删除无保护 |
| `erp_backup_export` | GET /backup/export | 导出全库含密码哈希 |
| `erp_backup_import` | POST /backup/import | 全量覆盖，不可撤销 |
| `erp_clear_all` | POST /backup/clear-all | 清空所有数据 |
| `erp_webdav_restore` | POST /settings/webdav/restore | 远程覆盖还原 |

### 14.3 做工具时容易踩的坑

1. **PUT 是全量替换** —— 工具设计成 `update` 时，必须先 `GET` 再合并，否则会把 `sku`、`barcode`、`sale_price` 全清空。
2. **`paid > 0` 必须带 `account_id`** —— 否则 422「已收款需选择结算账户」，模型容易漏。
3. **采购明细必须有 `product_id`** —— 手填项只支持销售和维修。
4. **服务类商品不能采购** —— `no_stock=1` 的商品走采购会 422，提示改用「其他支出」。
5. **退货单不能 PUT** —— 只能删了重开。
6. **日期格式** —— `doc_date` 只认 `YYYY-MM-DD`，传 ISO 时间戳会被**静默忽略**（变成当前时间），不报错，很容易查不出问题。
7. **时间过滤是开区间** —— 想包含 12 月 31 日，`to` 要传 `2027-01-01T00:00:00.000Z`。
8. **没有幂等键** —— 网络超时后重试会重复开单。建议工具层用「单据备注 + 时间窗」做去重，或只做查询不做自动重试。
9. **库存校验非事务** —— 先查库存再写，高并发下可能超卖。单用户场景无影响。
10. **`GET /api/funds` 的 `id` 会重复** —— 不同来源的流水 id 各自编号，不能作为唯一标识。
11. **CORS 未配置** —— 浏览器跨域直接调会失败，MCP 走服务端 HTTP 客户端没问题。
12. **`GET /api/settings/webdav/list` 失败时仍返回 200** —— 要看 body 里有没有 `error`。

### 14.4 最小可用 Skill 流程示例

```
1. POST /api/login            → 拿 cookie
2. GET  /api/products         → 缓存商品 id ↔ 名称
3. GET  /api/parties          → 缓存客户/供应商 id
4. GET  /api/accounts         → 缓存账户 id（找名字含"现金"的做默认）
5. 用户说"卖给张三 2 个 A，收 100"
   → erp_create_sale {customer_id: 张三id, items:[{product_id:A, qty:2, unit_price:50}],
                      paid:100, account_id:现金id}
6. GET /api/dashboard         → 回报结果
```

---

## 附录 A：数据表清单（13 张）

`users` `accounts` `parties` `products` `purchases` `purchase_items` `sales` `sale_items` `repairs` `repair_items` `funds` `adjustments` `sys_config`

## 附录 B：枚举值速查
| 枚举 | 取值 |
|---|---|
| 用户角色 `role` | `admin` / `staff` / `sales` |
| 用户状态 `status` | `1` 正常 / `0` 禁用 |
| 模块权限 `permissions[]` | `products` `sales` `repairs` `stock` `funds` `reports` |
| 单据类型 `kind` | `normal` / `return` |
| 退款方式 `refund_way` | `debt` 冲欠款 / `account` 退账户 |
| 资金类型 `type` | `receipt` `payment` `income` `expense` |
| 资金流水视图类型 | 上述 + `sale_paid` `purchase_paid` `repair_paid` |
| 维修状态 `status` | `repairing` / `done` / `closed` |
| 往来单位类型 `type` | `supplier` / `customer` |
| 库存流水类型 | `purchase` / `sale` / `adjust` |

---

## 附录 C：实测验证记录

本文档的参数与行为已在本地实例（`wrangler dev --local` + 本地 D1）上实际调用验证：

| 验证项 | 请求 | 实际响应 |
|---|---|---|
| 空明细被拒 | `POST /sales {}` | `422 {"error":"至少需要一条明细"}` |
| 采购缺商品被拒 | `POST /purchases {"items":[{"qty":1,"unit_cost":5}]}` | `422 {"error":"明细中商品不合法"}` |
| 资金缺账户被拒 | `POST /funds {"type":"receipt","amount":10}` | `422 {"error":"请选择结算账户"}` |
| **PUT 全量替换** | 先 `PUT /products/1` 带 `sku/barcode/sale_price/unit`，再 `PUT /products/1 {"name":"x"}` | 第二次后 `sku:""`、`barcode:""`、`sale_price:0`、`unit:"件"` —— **确认字段被清空** |
| 维修单可全空 | `POST /repairs {"device":"测试机","fault":"不开机"}` | `201`，`fee/parts_total/discount/paid` 全 0，`status:"repairing"` |
| 资金流水字段 | `GET /funds?limit=3` | `[{id,type,amount,ref_kind,ref_id,...}]`，手工流水 `ref_kind=""`、`ref_id=0` |

> 0.6 节的「PUT 是全量替换」不是推断，是实测结果：封装 MCP 的 `update_*` 工具必须先 `GET` 再合并，否则会把 `sku`、`barcode`、`sale_price` 静默清零。
