import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req } from '../tool-utils.js'
import { ERP_BASE_URL } from '../client.js'

/** 系统信息与设置（对应 ERP /api/me、/api/settings/company、/api/admin/recompute、/api/health） */
export function registerSystemTools(server: McpServer) {
  server.registerTool(
    'erp_get_me',
    {
      title: '当前登录用户信息',
      description: '获取当前 MCP 登录 ERP 的用户信息（id/username/name/role/status/permissions）。可用于确认权限范围。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/me' })),
  )

  server.registerTool(
    'erp_get_company_settings',
    {
      title: '读取公司信息设置',
      description: '读取系统标题与公司基础信息（app_title/company_name/company_phone/company_address/company_contact/print_footer_note）。无需登录。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/settings/company' })),
  )

  server.registerTool(
    'erp_update_company_settings',
    {
      title: '保存公司信息设置（仅管理员）',
      description:
        '保存公司基础信息（POST /api/settings/company，部分更新：只更新传入的字段）。【全部可选】app_title 系统标题、company_name 公司/店铺名、company_phone 电话、company_address 地址、company_contact 联系人、print_footer_note 打印页脚。需要 admin 角色。',
      inputSchema: {
        app_title: z.string().optional().describe('系统标题（不传不变）'),
        company_name: z.string().optional().describe('公司/店铺名称'),
        company_phone: z.string().optional().describe('电话'),
        company_address: z.string().optional().describe('地址'),
        company_contact: z.string().optional().describe('联系人'),
        print_footer_note: z.string().optional().describe('打印单据页脚提示语'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/settings/company', body: args })),
  )

  server.registerTool(
    'erp_recompute',
    {
      title: '全量重算（仅管理员）',
      description:
        '按全部历史流水重算所有商品的库存与移动加权平均成本、往来欠款、账户余额（POST /api/admin/recompute）。适用于怀疑数据漂移或手动改库后的校准；日常单据增删改会自动重算，通常无需手动调用。需要 admin 角色。',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'POST', path: '/api/admin/recompute', body: {} })),
  )

  server.registerTool(
    'erp_check_health',
    {
      title: 'ERP 健康检查',
      description: `检查 ERP 服务连通性（GET /api/health，无需登录），返回 {ok, ts}。当前连接地址：${ERP_BASE_URL || '未配置 ERP_BASE_URL'}`,
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/health' })),
  )
}
