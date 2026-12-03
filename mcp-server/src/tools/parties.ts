import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId } from '../tool-utils.js'

/** 往来单位（供应商/客户，对应 ERP /api/parties） */
export function registerPartyTools(server: McpServer) {
  server.registerTool(
    'erp_list_parties',
    {
      title: '往来单位列表（供应商/客户）',
      description:
        '查询往来单位列表（含 type 类型、opening_debt 期初欠款、debt 实时欠款余额：客户为我方应收、供应商为我方应付）。【可选】type（supplier=供应商 / customer=客户，不传=全部）。',
      inputSchema: {
        type: z.enum(['supplier', 'customer']).optional().describe('supplier=供应商 / customer=客户；不传=全部'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/parties', query: { type: (args as any)?.type } })),
  )

  server.registerTool(
    'erp_create_party',
    {
      title: '新建往来单位（供应商/客户）',
      description:
        '新建往来单位（POST /api/parties）。【必填】type（supplier 或 customer，缺一不可）、name 名称。【可选】phone 电话、address 地址、contact_man 联系人、note 备注、opening_debt 期初欠款（≥0：客户=客户欠我、供应商=我欠供应商；会直接计入当前欠款）。⚠ 同类型下名称不可重复：已有同名客户/同名供应商会返回 422，请先用 erp_list_parties 确认（同一名称可以既是客户又是供应商）。',
      inputSchema: {
        type: z.enum(['supplier', 'customer']).describe('【必填】类型：supplier=供应商 / customer=客户'),
        name: z.string().describe('【必填】单位名称，不能为空'),
        phone: z.string().optional().describe('电话'),
        address: z.string().optional().describe('地址'),
        contact_man: z.string().optional().describe('联系人'),
        note: z.string().optional().describe('备注'),
        opening_debt: z.number().min(0).optional().describe('期初欠款（≥0）：客户=客户欠我金额 / 供应商=我欠供应商金额'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/parties', body: args })),
  )

  server.registerTool(
    'erp_update_party',
    {
      title: '修改往来单位',
      description:
        '修改往来单位（PUT /api/parties/:id，全量替换）。【必填】id、name。⚠ 同类型下名称不可重复：改成已存在的客户/供应商名称会返回 422。⚠ 未传字段（phone/address/contact_man/note）会被清空、opening_debt 归 0，修改前请先用 erp_list_parties 查当前值并整体回传。修改期初欠款后系统自动重算欠款余额。type 不可修改（需新建）。',
      inputSchema: {
        id: zId,
        name: z.string().describe('【必填】名称，不能为空'),
        phone: z.string().optional().describe('电话（全量替换：不传会被清空）'),
        address: z.string().optional().describe('地址（不传会被清空）'),
        contact_man: z.string().optional().describe('联系人（不传会被清空）'),
        note: z.string().optional().describe('备注（不传会被清空）'),
        opening_debt: z.number().min(0).optional().describe('期初欠款（不传归 0，修改后自动重算欠款）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/parties/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_party',
    {
      title: '删除往来单位',
      description:
        '删除往来单位（DELETE /api/parties/:id）。【必填】id。⚠ ERP 不校验该单位是否被单据引用：删除后历史单据中仅保留名称文本，关联 id 失效，且欠款不再计入报表；建议删除前先核对是否有未结清欠款或历史单据。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/parties/${id}` }))
    },
  )
}
