import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req } from '../tool-utils.js'

/** 商品与库存模块（对应 ERP /api/products、/api/adjustments、/api/stock/moves） */
export function registerProductTools(server: McpServer) {
  // 商品列表
  server.registerTool(
    'erp_list_products',
    {
      title: '商品列表',
      description:
        '获取全部商品列表（含实时库存 stock、移动加权平均成本 avg_cost、期初库存 initial_stock、售价 sale_price、低库存阈值 low_stock、是否服务类商品 no_stock、是否停用 archived，以及是否有采购/销售/盘点流水标记 has_purchase/has_sale/has_adjust——有流水的商品不可删除）。该接口本身无分页，商品数量多时返回可能被截断。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/products' })),
  )

  // 新建商品
  server.registerTool(
    'erp_create_product',
    {
      title: '新建商品',
      description:
        '新建商品（POST /api/products）。【必填】name 商品名称。【可选】sku 编号（留空自动按最大数字编号+1 顺排）、barcode 条码、category 分类、unit 单位（默认"件"）、initial_stock 期初库存（数字≥0）、initial_cost 期初库存单价（成本基准，≥0）、sale_price 售价（≥0）、low_stock 低库存预警阈值（≥0）、no_stock（true=服务类商品：不跟踪库存，期初库存与预警自动置 0）。⚠ 名称不可重复：同名商品会返回 422，如需区分规格请在名称后加后缀。返回新商品 id。',
      inputSchema: {
        name: z.string().describe('【必填】商品名称，不能为空'),
        sku: z.string().optional().describe('商品编号；留空自动顺排（当前最大数字编号+1）'),
        barcode: z.string().optional().describe('条码（支持扫码枪/摄像头识别）'),
        category: z.string().optional().describe('分类'),
        unit: z.string().optional().describe('单位，默认"件"'),
        initial_stock: z.number().min(0).optional().describe('期初库存数量（服务类商品请勿传，强制为 0）'),
        initial_cost: z.number().min(0).optional().describe('期初库存单价（期初成本基准）'),
        sale_price: z.number().min(0).optional().describe('销售单价'),
        low_stock: z.number().min(0).optional().describe('低库存预警阈值（库存 ≤ 此值时看板预警）'),
        no_stock: z.boolean().optional().describe('true=服务类商品（维修服务费等），不跟踪库存、不参与采购/库存流水'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/products', body: args })),
  )

  // 编辑商品
  server.registerTool(
    'erp_update_product',
    {
      title: '编辑商品',
      description:
        '编辑商品（PUT /api/products/:id，【全量替换语义】）。【必填】id 商品 id、name 名称。⚠ 名称不可重复：改成其他商品已用的名称会返回 422。⚠ 重要：未传字段会被重置为默认值（如不传 sku/barcode/category 会被清空、sale_price 归 0）——修改前应先用 erp_list_products 查当前值，把需要保留的字段一并传回。【可选】sku、barcode、category、unit、sale_price、low_stock、archived（true=停用商品，有流水不能删除时可停用）、no_stock、avg_cost（传 ≥0 的值 = 手动锁定成本，此后不随采购自动重算）、cost_manual（传 false = 解除锁定恢复自动重算）。',
      inputSchema: {
        id: z.number().int().positive().describe('【必填】商品 id'),
        name: z.string().describe('【必填】商品名称，不能为空'),
        sku: z.string().optional().describe('商品编号（全量替换：不传会被清空，请先查当前值）'),
        barcode: z.string().optional().describe('条码（全量替换：不传会被清空）'),
        category: z.string().optional().describe('分类（全量替换：不传会被清空）'),
        unit: z.string().optional().describe('单位，不传默认"件"'),
        sale_price: z.number().min(0).optional().describe('售价（不传归 0）'),
        low_stock: z.number().min(0).optional().describe('低库存预警阈值'),
        archived: z.boolean().optional().describe('true=停用（归档）商品；停用商品不再出现在选择列表'),
        no_stock: z.boolean().optional().describe('true=服务类商品'),
        avg_cost: z.number().min(0).optional().describe('手动指定成本均价（≥0）：传入即锁定为手动成本，不随采购重算'),
        cost_manual: z.boolean().optional().describe('传 false 时解除成本锁定，恢复按流水自动重算均价'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/products/${id}`, body }))
    },
  )

  // 删除商品
  server.registerTool(
    'erp_delete_product',
    {
      title: '删除商品',
      description:
        '删除商品（DELETE /api/products/:id）。【必填】id。⚠ 有采购/销售/维修/盘点流水的商品会被拒绝（422）；此类商品请改用编辑接口传 archived=true 停用。仅无任何流水的商品可物理删除。',
      inputSchema: { id: z.number().int().positive().describe('【必填】商品 id') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/products/${id}` }))
    },
  )

  // 清理重复商品
  server.registerTool(
    'erp_cleanup_duplicate_products',
    {
      title: '清理重复零库存商品',
      description:
        '一键清理同名且库存为 0 的多余商品（同名未停用商品中保留 id 最小的一个）：无任何流水的直接删除，有流水引用的改为停用归档。【可选】dry=true 仅预览不执行（推荐先 dry 预览确认，再实际执行）。',
      inputSchema: {
        dry: z.boolean().optional().describe('true=仅预览将删除/停用的清单，不执行任何变更'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({ method: 'POST', path: '/api/products/cleanup-duplicates', body: { dry: (args as any)?.dry ?? false } }),
      ),
  )

  // 库存调整
  server.registerTool(
    'erp_adjust_stock',
    {
      title: '库存调整（盘盈/盘亏）',
      description:
        '库存盘点调整（POST /api/products/:id/adjustments）。【必填】id 商品 id、qty 调整数量（正数=盘盈、负数=盘亏，不能为 0；盘亏不能超过现有库存）。【可选】reason 原因备注。注意：服务类商品（no_stock=true）不能调整。',
      inputSchema: {
        id: z.number().int().positive().describe('【必填】商品 id'),
        qty: z
          .number()
          .refine((v) => v !== 0, '调整数量不能为 0')
          .describe('【必填】调整数量：正数=盘盈入库，负数=盘亏出库'),
        reason: z.string().optional().describe('调整原因（如"盘点盈余"/"损坏报损"）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'POST', path: `/api/products/${id}/adjustments`, body }))
    },
  )

  // 负库存修正
  server.registerTool(
    'erp_fix_negative_stock',
    {
      title: '负库存一键修正',
      description:
        '把所有负库存商品一键修正为 0：为每个负库存商品补一条盘盈调整记录（不影响资金流水与成本均价）。无参数。',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'POST', path: '/api/products/fix-negative-stock', body: {} })),
  )

  // 盘点记录列表
  server.registerTool(
    'erp_list_adjustments',
    {
      title: '库存调整记录列表',
      description: '查询库存盘盈/盘亏调整记录（含商品名称）。【可选】limit 条数（默认 100，最大 500）。',
      inputSchema: {
        limit: z.number().int().min(1).max(500).optional().describe('返回条数，默认 100，最大 500'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/adjustments', query: { limit: (args as any)?.limit } })),
  )

  // 库存流水
  server.registerTool(
    'erp_list_stock_moves',
    {
      title: '商品库存流水（全生命周期）',
      description:
        '查询商品全生命周期库存流水（采购入库/采购退货/销售出库/销售退货/维修领用/盘点调整，含数量与单价）。【可选】product_id 按商品过滤；limit 条数（默认 200，最大 1000）。服务类商品不产生库存流水。',
      inputSchema: {
        product_id: z.number().int().positive().optional().describe('按商品 id 过滤（不传=全部商品）'),
        limit: z.number().int().min(1).max(1000).optional().describe('返回条数，默认 200，最大 1000'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({
          method: 'GET',
          path: '/api/stock/moves',
          query: { limit: (args as any)?.limit, product_id: (args as any)?.product_id },
        }),
      ),
  )
}
