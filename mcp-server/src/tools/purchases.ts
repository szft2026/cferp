import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId, zDocDate, zFrom, zTo } from '../tool-utils.js'

const purchaseItemSchema = z.object({
  product_id: z.number().int().positive().describe('【必填】库存商品 id（服务类商品不可采购）'),
  qty: z.number().positive().describe('【必填】采购数量（>0）'),
  unit_cost: z.number().min(0).describe('【必填】采购单价（≥0）'),
})

const purchaseHeadFields = {
  supplier_id: z.number().int().positive().optional().describe('供应商 id（可先用 erp_list_parties type=supplier 查询）'),
  supplier_name: z.string().optional().describe('供应商名称（可独立于档案手填）'),
  discount: z.number().min(0).optional().describe('整单优惠金额（0≤优惠≤合计）'),
  paid: z.number().min(0).optional().describe('本次已付款金额。⚠ 条件必填：paid>0 时必须同时传 account_id'),
  account_id: z.number().int().positive().optional().describe('结算账户 id。条件必填：采购入库已付款(paid>0)或退货退款到账户(refund_way=account)时必传'),
  refund_way: z.enum(['debt', 'account']).optional().describe('仅退货单有效：debt=冲减供应商欠款（默认）/ account=退款到结算账户（需 account_id）'),
  note: z.string().optional().describe('备注'),
  doc_date: zDocDate,
}

/** 采购入库与退货（对应 ERP /api/purchases） */
export function registerPurchaseTools(server: McpServer) {
  server.registerTool(
    'erp_list_purchases',
    {
      title: '采购单列表',
      description:
        '分页查询采购单列表（含 kind 类型、total 合计、discount 优惠、paid 已付、item_count 明细数）。【可选】kind（normal=采购入库 / return=采购退货）、from/to 时间范围（ISO UTC）、party_id 按供应商筛选、q 关键字（供应商名/备注/明细商品名模糊匹配）、limit（默认 100 最大 500）、offset 偏移（分页用）。',
      inputSchema: {
        kind: z.enum(['normal', 'return']).optional().describe('单据类型：normal=采购入库 / return=采购退货'),
        party_id: z.number().int().positive().optional().describe('按供应商筛选，传供应商 id（先用 erp_list_parties 查 type=supplier 获取）'),
        q: z.string().optional().describe('关键字模糊搜索：供应商名 / 备注 / 明细商品名'),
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
          path: '/api/purchases',
          query: args as Record<string, string | number | undefined>,
        }),
      ),
  )

  server.registerTool(
    'erp_get_purchase',
    {
      title: '采购单详情',
      description: '查询单个采购单完整信息（表头 + 全部明细行，含商品名称、数量、单价；关联供应商时含其电话/地址/联系人）。【必填】id。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'GET', path: `/api/purchases/${id}` }))
    },
  )

  server.registerTool(
    'erp_create_purchase',
    {
      title: '新建采购单（入库/退货）',
      description:
        '新建采购单（POST /api/purchases）。【必填】items 明细数组且至少一条，每条必填 product_id（库存商品 id）、qty（>0）、unit_cost（≥0）。【可选】kind（normal=采购入库（默认）/ return=采购退货）、supplier_id/supplier_name、discount、paid、account_id、refund_way、note、doc_date。⚠ 条件必填：①采购入库 paid>0 时必须传 account_id（结算账户）；②退货单 refund_way=account 时必须传 account_id。业务规则：入库自动按移动加权平均重算均价（手动锁定成本的商品除外）；已付款从账户扣款；未付部分自动挂供应商欠款；退货需库存充足否则 422。',
      inputSchema: {
        kind: z.enum(['normal', 'return']).optional().describe('normal=采购入库（默认）/ return=采购退货'),
        items: z.array(purchaseItemSchema).min(1).describe('【必填】采购明细，至少一条；qty≤0 的行会被忽略，全部无效时报错'),
        ...purchaseHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/purchases', body: args })),
  )

  server.registerTool(
    'erp_update_purchase',
    {
      title: '修改采购单',
      description:
        '修改采购单（PUT /api/purchases/:id，表头+明细整体替换）。【必填】id、items（同新建：至少一条，每条 product_id/qty/unit_cost）。⚠ 退货单（kind=return）不支持修改（422），只能删除后重开。⚠ 表头未传的可选字段（supplier_id/supplier_name/discount/paid/account_id/note）会被重置为默认值，修改前请先用 erp_get_purchase 查详情并回传需要保留的字段。修改后系统自动按全部流水重算库存/均价/欠款/余额。',
      inputSchema: {
        id: zId,
        items: z.array(purchaseItemSchema).min(1).describe('【必填】新的完整明细列表（整体替换）'),
        ...purchaseHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/purchases/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_purchase',
    {
      title: '删除采购单',
      description:
        '删除采购单（含明细）。【必填】id。删除后系统自动按全部剩余流水重算库存/均价/欠款/账户余额，历史账目保持自洽。该操作不可恢复，删除前建议先用备份工具导出。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/purchases/${id}` }))
    },
  )
}
