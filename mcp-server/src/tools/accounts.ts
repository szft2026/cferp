import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId, zDocDate, zFrom, zTo } from '../tool-utils.js'

const accountFields = {
  name: z.string().describe('【必填】账户名称，不能为空'),
  opening_balance: z.number().min(0).optional().describe('期初余额（≥0，默认 0）'),
  note: z.string().optional().describe('备注（不传会被清空）'),
}

const fundFields = {
  type: z
    .enum(['receipt', 'payment', 'income', 'expense'])
    .describe('【必填】资金类型：receipt=收客户款 / payment=付供应商款 / income=其他收入 / expense=其他支出'),
  party_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('往来单位 id。⚠ 条件必填：receipt/payment 时必传（receipt 必须选 customer、payment 必须选 supplier）；income/expense 可选仅作记录'),
  party_name: z.string().optional().describe('往来单位名称（income/expense 手填记录用；receipt/payment 时以所选单位名称为准）'),
  account_id: z.number().int().positive().describe('【必填】结算账户 id'),
  amount: z.number().positive().describe('【必填】金额（>0）'),
  note: z.string().optional().describe('备注'),
  doc_date: zDocDate,
}

/** 结算账户与资金流水（对应 ERP /api/accounts、/api/funds） */
export function registerAccountTools(server: McpServer) {
  // ===== 结算账户 =====
  server.registerTool(
    'erp_list_accounts',
    {
      title: '结算账户列表',
      description: '查询全部结算账户（现金/微信/支付宝/银行卡等，含期初余额 opening_balance 与当前余额 balance）。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/accounts' })),
  )

  server.registerTool(
    'erp_create_account',
    {
      title: '新建结算账户',
      description:
        '新建结算账户（POST /api/accounts）。【必填】name 账户名称（如"现金"/"微信"/"支付宝"）。【可选】opening_balance 期初余额（≥0，默认 0）、note 备注。⚠ 名称不可重复：与已有账户同名会返回 422「账户名称已存在」，请先用 erp_list_accounts 确认。返回新账户 id。',
      inputSchema: {
        ...accountFields,
        name: z.string().describe('【必填】账户名称，不能为空'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/accounts', body: args })),
  )

  server.registerTool(
    'erp_update_account',
    {
      title: '修改结算账户',
      description:
        '修改结算账户（PUT /api/accounts/:id，全量替换）。【必填】id、name。⚠ 名称不可重复：改成其他账户已用的名字会返回 422，请先用 erp_list_accounts 确认。⚠ 未传字段会被重置（note 清空、opening_balance 归 0），修改前请先查当前值。修改期初余额后自动重算账户余额。',
      inputSchema: {
        id: zId,
        ...accountFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/accounts/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_account',
    {
      title: '删除结算账户',
      description:
        '删除结算账户（DELETE /api/accounts/:id）。【必填】id。⚠ 已有资金流水（收付款/销售收款/采购付款）的账户会被拒绝（422），不可删除。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/accounts/${id}` }))
    },
  )

  // ===== 资金流水 / 日记账 =====
  server.registerTool(
    'erp_list_funds',
    {
      title: '资金日记账',
      description:
        '查询资金日记账（含手工收付款流水 + 销售收款 + 采购付款 + 维修收款，便于对账）。【可选】type（receipt/payment/income/expense/sale_paid/purchase_paid/repair_paid）、from/to 时间范围（ISO UTC）、limit（默认 200 最大 500）。',
      inputSchema: {
        type: z
          .enum(['receipt', 'payment', 'income', 'expense', 'sale_paid', 'purchase_paid', 'repair_paid'])
          .optional()
          .describe('分项类型筛选：receipt=收客户款 / payment=付供应商款 / income=其他收入 / expense=其他支出 / sale_paid=销售收款 / purchase_paid=采购付款 / repair_paid=维修收款'),
        limit: z.number().int().min(1).max(500).optional().describe('返回条数，默认 200，最大 500'),
        from: zFrom,
        to: zTo,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({
          method: 'GET',
          path: '/api/funds',
          query: args as Record<string, string | number | undefined>,
        }),
      ),
  )

  server.registerTool(
    'erp_create_fund',
    {
      title: '新建资金流水（收付款/其他收支）',
      description:
        '新建资金流水（POST /api/funds）。【必填】type、account_id 结算账户、amount（>0）。⚠ 条件必填：type=receipt（收客户款）时 party_id 必须传且必须是客户；type=payment（付供应商款）时 party_id 必须传且必须是供应商（类型不符会 422）。【可选】party_name（income/expense 时的手填记录）、note、doc_date。业务规则：receipt/income 增加账户余额，payment/expense 减少账户余额；receipt/payment 同时冲减对应往来单位欠款；income/expense 不影响欠款。',
      inputSchema: fundFields,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/funds', body: args })),
  )

  server.registerTool(
    'erp_update_fund',
    {
      title: '修改资金流水',
      description:
        '修改手工资金流水（PUT /api/funds/:id）。【必填】id、account_id、amount（>0）。【可选】type（不传沿用原类型）、party_id（receipt/payment 时必传且类型匹配）、party_name、note、doc_date。⚠ 单据内产生的流水（销售收款等）不可单独修改（422，请调整对应单据）。修改后自动重算余额与欠款。',
      inputSchema: {
        id: zId,
        ...fundFields,
        type: fundFields.type.describe('资金类型（不传沿用原值）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/funds/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_fund',
    {
      title: '删除资金流水',
      description: '删除手工资金流水（DELETE /api/funds/:id）。【必填】id。删除后自动重算账户余额与往来欠款。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/funds/${id}` }))
    },
  )
}
