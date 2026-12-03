import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId } from '../tool-utils.js'

/** 用户管理（对应 ERP /api/users、/api/user/profile，均需相应权限） */
export function registerUserTools(server: McpServer) {
  server.registerTool(
    'erp_list_users',
    {
      title: '用户列表（仅管理员）',
      description:
        '查询全部用户（id/username/name/role/status/permissions/phone/note，不含密码）。需要 admin 角色登录，非管理员返回 403。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/users' })),
  )

  server.registerTool(
    'erp_create_user',
    {
      title: '新增用户（仅管理员）',
      description:
        '新增用户（POST /api/users）。【必填】username（2-20 位，仅限字母/数字/下划线/连字符/中文，且不能与现有用户重名）、password（至少 4 位）。【可选】role（admin=管理员 / staff=普通员工 / sales=销售收银员，默认 staff）、name 姓名（默认同用户名）、phone、note、permissions 模块权限数组（如 ["products","sales","stock"]）。返回新用户 id。',
      inputSchema: {
        username: z.string().min(2).max(20).describe('【必填】登录用户名：2-20 位，字母/数字/_/-/中文'),
        password: z.string().min(4).describe('【必填】初始密码，至少 4 位'),
        role: z.enum(['admin', 'staff', 'sales']).optional().describe('角色：admin=管理员 / staff=普通员工（默认）/ sales=销售收银员'),
        name: z.string().optional().describe('显示姓名，默认同用户名'),
        phone: z.string().optional().describe('电话'),
        note: z.string().optional().describe('备注'),
        permissions: z.array(z.string()).optional().describe('模块权限数组，如 ["products","sales","stock"]'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/users', body: args })),
  )

  server.registerTool(
    'erp_update_user',
    {
      title: '修改用户（仅管理员）',
      description:
        '修改用户角色/状态/权限/姓名/电话/备注/重置密码（PUT /api/users/:id，全量替换）。【必填】id。⚠ 未传字段会被重置：role 归 staff、status 归启用、permissions 清空——修改前请先用 erp_list_users 查当前值并整体回传。【可选】name、role、status（1=启用 / 0=禁用）、permissions、phone、note、newPassword（≥4 位时同时重置密码）。保护规则：不能禁用或降级自己（当前登录账号）。',
      inputSchema: {
        id: zId,
        name: z.string().optional().describe('显示姓名（全量替换：不传会被清空，请先查当前值）'),
        role: z.enum(['admin', 'staff', 'sales']).optional().describe('角色（不传会被重置为 staff！）'),
        status: z.number().int().min(0).max(1).optional().describe('状态：1=启用 / 0=禁用（不能禁用自己）'),
        permissions: z.array(z.string()).optional().describe('模块权限数组（不传会被清空！）'),
        phone: z.string().optional().describe('电话'),
        note: z.string().optional().describe('备注'),
        newPassword: z.string().min(4).optional().describe('新密码（≥4 位，传入即重置密码）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id, ...body } = args as Record<string, unknown>
      return toolCall(() => req({ method: 'PUT', path: `/api/users/${id}`, body }))
    },
  )

  server.registerTool(
    'erp_delete_user',
    {
      title: '删除用户（仅管理员）',
      description:
        '删除用户（DELETE /api/users/:id）。【必填】id。保护规则：不能删除自己；系统必须保留至少一位启用的管理员，否则 422。',
      inputSchema: { id: zId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const { id } = args as { id: number }
      return toolCall(() => req({ method: 'DELETE', path: `/api/users/${id}` }))
    },
  )

  server.registerTool(
    'erp_update_own_profile',
    {
      title: '修改个人资料/密码',
      description:
        '当前登录用户修改自己的姓名、电话与密码（POST /api/user/profile，部分更新：不传的字段不变）。改密码时【必填】oldPassword 当前密码 + newPassword 新密码（≥4 位）；name/phone 可选。',
      inputSchema: {
        name: z.string().optional().describe('新姓名（不传不变）'),
        phone: z.string().optional().describe('新电话（不传不变）'),
        oldPassword: z.string().optional().describe('当前密码（修改密码时必填）'),
        newPassword: z.string().min(4).optional().describe('新密码（≥4 位；传入时 oldPassword 必填）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/user/profile', body: args })),
  )
}
