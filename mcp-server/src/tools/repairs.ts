import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId, zDocDate, zFrom, zTo } from '../tool-utils.js'

// 维修配件两种形态：库存配件（领用扣库存，成本快照）/ 手填件（拆机件等，不动库存）
const repairItemSchema = z.union([
  z.object({
    product_id: z.number().int().positive().describe('库存配件商品 id（领用时扣库存，成本自动取均价快照）'),
    qty: z.number().positive().describe('【必填】领用数量（>0，需库存充足）'),
    unit_price: z.number().min(0).describe('【必填】向客户收取的配件单价（≥0）'),
  }),
  z.object({
    name: z.string().describe('【必填·手填件】名称（未入库商品/拆机件，如"拆机屏幕"）'),
    qty: z.number().positive().describe('【必填】数量（>0）'),
    unit_price: z.number().min(0).describe('【必填】单价（≥0）'),
    unit_cost: z.number().min(0).optional().describe('手填成本（≥0，用于毛利核算；不传为 0）'),
  }),
])

const repairHeadFields = {
  customer_id: z.number().int().positive().optional().describe('客户 id（可用 erp_list_parties type=customer 查询）'),
  customer_name: z.string().optional().describe('送修客户姓名'),
  phone: z.string().optional().describe('客户联系电话'),
  device: z.string().optional().describe('设备/型号（如"iPhone 13"）'),
  fault: z.string().optional().describe('故障描述'),
  solution: z.string().optional().describe('诊断维修说明（更换/装系统/调试内容，打印维修单可见）'),
  fee: z.number().min(0).optional().describe('维修费（人工费，≥0，默认 0）'),
  discount: z.number().min(0).optional().describe('整单优惠金额（0≤优惠≤应收合计）'),
  paid: z.number().min(0).optional().describe('已收款金额。⚠ 条件必填：paid>0 时必须同时传 account_id'),
  account_id: z.number().int().positive().optional().describe('结算账户 id。条件必填：已收款(paid>0)时必传，收款将计入该账户资金流水'),
  note: z.string().optional().describe('备注'),
  doc_date: zDocDate,
}

/** 维修管理（对应 ERP /api/repairs） */
export function registerRepairTools(server: McpServer) {
  server.registerTool(
    'erp_list_repairs',
    {
      title: '维修单列表',
      description:
        '查询维修单列表（最多 500 条，含 status 状态、fee 维修费、parts_total 配件费、paid 已收、item_count 配件数）。【可选】status（repairing=维修中 / done=已完成 / closed=已取机）、from/to 时间范围（ISO UTC）、party_id 按客户筛选、q 关键字（客户名/电话/设备/故障/说明/备注模糊匹配）。',
      inputSchema: {
        status: z.enum(['repairing', 'done', 'closed']).optional().describe('按状态筛选：repairing=维修中 / done=已完成 / closed=已取机'),
        party_id: z.number().int().positive().optional().describe('按客户筛选，传客户 id（先用 erp_list_parties 查 type=customer 获取）'),
        q: z.string().optional().describe('关键字模糊搜索：客户名 / 电话 / 设备 / 故障 / 维修说明 / 备注'),
        from: zFrom,
        to: zTo,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({
          method: 'GET',
          path: '/api/repairs',
          query: args as Record<string, string | number | undefined>,
        }),
      ),
  )

  server.registerTool(
    'erp_get_repair',
    {
      title: '维修单详情',
      description: '查询单个维修单完整信息（表头 + 配件明细，含配件名称/数量/单价/成本快照）。【必填】id。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'GET', path: `/api/repairs/${id}` }))
    },
  )

  server.registerTool(
    'erp_create_repair',
    {
      title: '新建维修单',
      description:
        '新建维修单（POST /api/repairs，初始状态固定"维修中"）。表头字段全部可选但建议填写：customer_name、phone、device、fault、solution、fee（维修费）、discount、note、doc_date。【items 配件明细可选】两种配件：①库存配件 product_id+qty+unit_price（领用扣库存，需库存充足，成本自动快照）；②手填件 name（必填）+qty+unit_price，不传 product_id（拆机件等，不动库存，可带 unit_cost）。⚠ 条件必填：paid>0 时必须传 account_id（收款入账户）。业务规则：应收=维修费+配件费-优惠；未收部分自动挂客户欠款。',
      inputSchema: {
        items: z.array(repairItemSchema).optional().describe('配件明细（可空=纯人工维修）'),
        ...repairHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/repairs', body: args })),
  )

  server.registerTool(
    'erp_update_repair',
    {
      title: '修改维修单',
      description:
        '修改维修单（PUT /api/repairs/:id，表头+配件明细整体替换）。【必填】id。⚠ 未传字段会被重置（如 solution 不传会被清空、fee 归 0），修改前请先用 erp_get_repair 查详情并回传全部需要保留的字段（含 items、solution）。⚠ 条件必填：paid>0 时必须传 account_id。修改后自动全量重算库存/欠款/余额。',
      inputSchema: {
        id: zId,
        items: z.array(repairItemSchema).optional().describe('新的完整配件明细（整体替换；空数组或不传=清除全部配件）'),
        ...repairHeadFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/repairs/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_update_repair_status',
    {
      title: '维修单状态流转',
      description:
        '流转维修单状态（POST /api/repairs/:id/status，不影响金额与库存）。【必填】id、status，取值：repairing（维修中）→ done（已完成）→ closed（已取机）。建议按顺序流转：维修完登记诊断说明→完成后等客户取机→取机时置 closed。',
      inputSchema: {
        id: zId,
        status: z.enum(['repairing', 'done', 'closed']).describe('【必填】目标状态：repairing=维修中 / done=已完成 / closed=已取机'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'POST', path: `/api/repairs/${id}/status`, body }))
    },
  )

  server.registerTool(
    'erp_delete_repair',
    {
      title: '删除维修单',
      description:
        '删除维修单（含配件明细）。【必填】id。删除后系统自动全量重算（被领用配件的库存会还回）。该操作不可恢复。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/repairs/${id}` }))
    },
  )
}
