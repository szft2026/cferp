import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zFrom, zTo } from '../tool-utils.js'

const rangeFields = {
  from: zFrom,
  to: zTo,
}

/** 报表与数据看板（对应 ERP /api/dashboard、/api/reports/*） */
export function registerReportTools(server: McpServer) {
  server.registerTool(
    'erp_get_dashboard',
    {
      title: '数据看板（经营总览）',
      description:
        '经营数据看板：销售汇总（单数/收入/优惠/成本/毛利）、采购支出、资金概况（账户总额/客户应收/供应商应付/其他收支净额）、维修毛利、低库存预警（商品/阈值/现有库存）、基础数据量与最近 5 笔销售/采购。【可选】from/to 时间范围（ISO UTC，默认全时段）。',
      inputSchema: rangeFields,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() =>
        req({ method: 'GET', path: '/api/dashboard', query: args as Record<string, string | undefined> }),
      ),
  )

  server.registerTool(
    'erp_report_profit',
    {
      title: '销售利润报表',
      description:
        '销售毛利报表：按商品毛利明细（数量/收入/成本/利润）、按日趋势（含销售+维修+其他收支合并的每日利润）、整单优惠合计、手填项销售毛利、总计与维修汇总（单数/收入/成本/毛利）。【可选】from/to（ISO UTC，默认全时段）。',
      inputSchema: rangeFields,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/reports/profit', query: args as Record<string, string | undefined> })),
  )

  server.registerTool(
    'erp_report_summary',
    {
      title: '进销存汇总报表',
      description:
        '进销存汇总（按商品）：期初库存、采购入库、采购退货、销售出库、销售退货、维修领用、盘盈/盘亏、期末库存（含均价与单位）。【可选】from/to（ISO UTC，默认全时段）。',
      inputSchema: rangeFields,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/reports/summary', query: args as Record<string, string | undefined> })),
  )

  server.registerTool(
    'erp_report_repairs',
    {
      title: '维修报表',
      description:
        '维修报表：汇总（单数/应收/成本/毛利/已收/未收）、状态分布（repairing/done/closed 各几单）、明细列表（最多 500 条）。【可选】from/to（ISO UTC，默认全时段）。',
      inputSchema: rangeFields,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/reports/repairs', query: args as Record<string, string | undefined> })),
  )

  server.registerTool(
    'erp_report_other_funds',
    {
      title: '其他收支报表',
      description:
        '其他收支报表（不含销售/采购/维修收付款）：收入/支出合计与笔数、按日趋势、明细列表（含账户名）。【可选】from/to（ISO UTC，默认全时段）。',
      inputSchema: rangeFields,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(() => req({ method: 'GET', path: '/api/reports/otherfunds', query: args as Record<string, string | undefined> })),
  )
}
