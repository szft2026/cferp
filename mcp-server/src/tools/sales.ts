import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId, zDocDate, zFrom, zTo } from '../tool-utils.js'

// 销售明细两种形态：库存商品项 / 手填项（不入库商品或服务）
const saleItemSchema = z.union([
  z.object({
    product_id: z.number().int().positive().describe('库存商品 id（走库存出库，成本自动取移动加权均价快照）'),
    qty: z.number().positive().describe('【必填】数量（>0）'),
    unit_price: z.number().min(0).describe('【必填】销售单价（≥0）'),
  }),
  z.object({
    name: z.string().describe('【必填·手填项】名称（不入库商品/服务，如"装系统服务费"）'),
    qty: z.number().positive().describe('【必填】数量（>0）'),
    unit_price: z.number().min(0).describe('【必填】单价（≥0）'),
    unit_cost: z.number().min(0).optional().describe('手填成本（≥0，用于毛利核算；不传为 0）'),
  }),
])

const saleHeadFields = {
  customer_id: z.number().int().positive().optional().describe('客户 id（可用 erp_list_parties type=customer 查询）'),
  customer_name: z.string().optional().describe('客户名称（可独立手填，如"常规客户"）'),
  discount: z.number().min(0).optional().describe('整单优惠金额（0≤优惠≤合计）'),
  paid: z.number().min(0).optional().describe('本次已收款金额。⚠ 条件必填：paid>0 时必须同时传 account_id'),
  account_id: z.number().int().positive().optional().describe('结算账户 id。条件必填：销售已收款(paid>0)或退货退款到账户(refund_way=account)时必传'),
  refund_way: z.enum(['debt', 'account']).optional().describe('仅退货单有效：debt=冲减客户欠款（默认）/ account=退款到结算账户（需 account_id）'),
  note: z.string().optional().describe('备注'),
  doc_date: zDocDate,
}

/** 销售出库与退货（对应 ERP /api/sales） */
export function registerSalesTools(server: McpServer) {
  server.registerTool(
    'erp_list_sales',
    {
      title: '销售单列表',
      description:
        '分页查询销售单列表（含 kind、total、discount、paid、item_count）。【可选】kind（normal=销售出库 / return=销售退货）、from/to 时间范围（ISO UTC）、party_id 按客户筛选、q 关键字（客户名/备注/明细商品名模糊匹配）、limit（默认 100 最大 500）、offset。',
      inputSchema: {
        kind: z.enum(['normal', 'return']).optional().describe('单据类型：normal=销售出库 / return=销售退货'),
        party_id: z.number().int().positive().optional().describe('按客户筛选，传客户 id（先用 erp_list_parties 查 type=customer 获取）'),
        q: z.string().optional().describe('关键字模糊搜索：客户名 / 备注 / 明细商品名'),
        limit: z.number().int().min(1).max(500).optional().describe('返回条数，默认 100，最大 500'),
        offset: z.number().int().min(0).optional().describe('分页偏移，默认 0'),
        from: zFrom,
        to: zTo,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({
          method: 'GET',
          path: '/api/sales',
          query: args as Record<string, string | number | undefined>,
        }),
      ),
  )

  server.registerTool(
    'erp_get_sale',
    {
      title: '销售单详情',
      description: '查询单个销售单完整信息（表头 + 明细，含商品名、数量、单价、成本快照；关联客户时含电话/地址/联系人）。【必填】id。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'GET', path: `/api/sales/${id}` }))
    },
  )

  server.registerTool(
    'erp_create_sale',
    {
      title: '新建销售单（出库/退货）',
      description:
        '新建销售单（POST /api/sales）。【必填】items 明细数组且至少一条，两种明细：①库存商品：product_id+qty+unit_price（成本自动取当前移动加权均价快照）；②手填项：name（必填）+qty+unit_price，不传 product_id（不入库商品/服务，可带 unit_cost 成本）。【可选】kind（normal=销售出库（默认）/ return=销售退货）、customer_id/customer_name、discount、paid、account_id、refund_way、note、doc_date。⚠ 条件必填：①销售 paid>0 时必须传 account_id；②退货 refund_way=account 时必须传 account_id。业务规则：出库需库存充足（服务类商品 no_stock 不校验库存）；收款入账户；未收部分自动挂客户欠款。',
      inputSchema: {
        kind: z.enum(['normal', 'return']).optional().describe('normal=销售出库（默认）/ return=销售退货'),
        items: z.array(saleItemSchema).min(1).describe('【必填】销售明细，至少一条；两种形态二选一（库存项/手填项）'),
        ...saleHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/sales', body: args })),
  )

  server.registerTool(
    'erp_update_sale',
    {
      title: '修改销售单',
      description:
        '修改销售单（PUT /api/sales/:id，表头+明细整体替换）。【必填】id、items（同新建）。⚠ 退货单（kind=return）不支持修改（422），只能删除后重开。⚠ 表头未传字段（customer_id/customer_name/discount/paid/account_id/note）会被重置，修改前请先用 erp_get_sale 查详情并回传要保留的字段。库存校验会先把本单原出库量还回再判断，修改后自动全量重算。',
      inputSchema: {
        id: zId,
        items: z.array(saleItemSchema).min(1).describe('【必填】新的完整明细列表（整体替换）'),
        ...saleHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/sales/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_sale',
    {
      title: '删除销售单',
      description:
        '删除销售单（含明细）。【必填】id。删除后系统自动按全部剩余流水重算库存/欠款/余额。该操作不可恢复。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/sales/${id}` }))
    },
  )
}
