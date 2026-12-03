import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { toolCall, req, zId } from '../tool-utils.js'
import { toToolText } from '../client.js'

/** 备份与 WebDAV 远程备份（对应 ERP /api/backup/*、/api/settings/webdav*，均需管理员） */
export function registerBackupTools(server: McpServer) {
  // 导出备份：默认只回概要，可选返回全量
  server.registerTool(
    'erp_export_backup',
    {
      title: '导出全库备份（仅管理员）',
      description:
        '导出全量 JSON 备份（GET /api/backup/export，含 users/accounts/parties/products/purchases/sales/repairs/funds/adjustments/sys_config 全部业务表）。【可选】include_tables=false（默认）仅返回导出概要（表清单+行数+导出时间）；true 时返回完整备份数据（数据量大时会截断，完整文件建议通过 ERP 网页下载）。',
      inputSchema: {
        include_tables: z.boolean().optional().describe('true=返回完整备份数据；false（默认）=仅返回概要（表清单与行数）'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      toolCall(async () => {
        const data = await req<{ counts?: Record<string, number>; tables?: Record<string, unknown[]>; exported_at?: string; generator?: string; version?: number }>(
          { method: 'GET', path: '/api/backup/export' },
        )
        if (!(args as any)?.include_tables && data && typeof data === 'object') {
          // 默认只回概要，避免超大响应
          const { tables, ...meta } = data
          return { ...meta, tables_rows: Object.fromEntries(Object.entries(tables ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])), hint: '已返回概要；需要完整数据时传 include_tables=true（大库会截断）' }
        }
        return data
      }),
  )

  server.registerTool(
    'erp_import_backup',
    {
      title: '导入还原备份（仅管理员·破坏性）',
      description:
        '上传并还原全库备份（POST /api/backup/import）。⚠ 破坏性操作：会先清空当前全部业务数据（含用户），再按备份文件整体还原，随后自动按流水重放重算。【必填】backup 完整备份对象（即 erp_export_backup include_tables=true 返回的结构：{version, generator, exported_at, counts, tables:{表名:行数组}}）。返回各表导入行数。',
      inputSchema: {
        backup: z
          .object({
            version: z.number().optional(),
            generator: z.string().optional(),
            exported_at: z.string().optional(),
            counts: z.record(z.number()).optional(),
            tables: z.record(z.array(z.record(z.unknown()))),
          })
          .describe('【必填】完整备份 JSON 对象（含 tables 字段；请原样传回导出得到的结构）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/backup/import', body: (args as any)?.backup })),
  )

  server.registerTool(
    'erp_clear_all_data',
    {
      title: '清空全部业务数据（仅管理员·极危险）',
      description:
        '清空全部业务数据（POST /api/backup/clear-all，保留用户与表结构）。⚠ 极危险且不可恢复，执行前建议先导出备份。【必填】confirmation 必须精确传字符串"确认清空全部数据"，否则 422 拒绝执行。',
      inputSchema: {
        confirmation: z.literal('确认清空全部数据').describe('【必填】安全口令，必须精确等于"确认清空全部数据"'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/backup/clear-all', body: args })),
  )

  // ===== WebDAV 远程备份 =====
  server.registerTool(
    'erp_get_webdav_settings',
    {
      title: '读取 WebDAV 备份配置（仅管理员）',
      description: '读取两个网盘插槽（slot1/slot2）的 WebDAV 远程备份配置与最近执行状态（密码已脱敏为 ******）。',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => toolCall(() => req({ method: 'GET', path: '/api/settings/webdav' })),
  )

  server.registerTool(
    'erp_save_webdav_settings',
    {
      title: '保存 WebDAV 备份配置（仅管理员）',
      description:
        '保存指定插槽的 WebDAV 远程备份配置（POST /api/settings/webdav）。【必填】slot（1 或 2）。【可选】enabled（true 启用）、url（WebDAV 服务地址）、username、password（传"******"或不传=保留原密码）、remote_dir（远程目录，默认 /erp-backups）、keep_days（保留天数 1-365，默认 10）。未传字段沿用当前配置。',
      inputSchema: {
        slot: z.union([z.literal(1), z.literal(2)]).describe('【必填】网盘插槽：1=主网盘 / 2=第二网盘'),
        enabled: z.boolean().optional().describe('true=启用自动定时备份'),
        url: z.string().optional().describe('WebDAV 服务地址（坚果云/群晖/AList 等）'),
        username: z.string().optional().describe('WebDAV 用户名'),
        password: z.string().optional().describe('WebDAV 密码/应用授权码（传 ****** = 保留原值）'),
        remote_dir: z.string().optional().describe('远程备份目录，默认 /erp-backups'),
        keep_days: z.number().int().min(1).max(365).optional().describe('备份保留天数，默认 10，过期自动清理'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/settings/webdav', body: args })),
  )

  server.registerTool(
    'erp_test_webdav_backup',
    {
      title: '手动触发 WebDAV 备份（仅管理员）',
      description:
        '立即执行一次全量备份并上传到指定插槽的 WebDAV 网盘（POST /api/settings/webdav/test）。【必填】slot（1 或 2）。返回生成的备份文件名；失败时返回具体错误（未启用/未配置地址/认证失败等）。',
      inputSchema: {
        slot: z.union([z.literal(1), z.literal(2)]).describe('【必填】网盘插槽：1=主网盘 / 2=第二网盘'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/settings/webdav/test', body: args })),
  )

  server.registerTool(
    'erp_list_webdav_backups',
    {
      title: '列出远程备份文件（仅管理员）',
      description:
        '列出指定插槽 WebDAV 远程目录中的备份文件（含名称/大小/修改时间，按时间倒序）。【必填】slot（1 或 2）。需要已配置 WebDAV 地址。',
      inputSchema: {
        slot: z.union([z.literal(1), z.literal(2)]).describe('【必填】网盘插槽：1=主网盘 / 2=第二网盘'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/settings/webdav/list', body: args })),
  )

  server.registerTool(
    'erp_restore_webdav_backup',
    {
      title: '从 WebDAV 恢复备份（仅管理员·破坏性）',
      description:
        '从 WebDAV 远程目录下载指定备份并全量还原（POST /api/settings/webdav/restore）。⚠ 破坏性操作：还原会清空当前全部业务数据后按备份重建，并自动重放重算。【必填】slot（1 或 2）、filename 备份文件名（纯文件名，从 erp_list_webdav_backups 获取，如 ERP备份_20260101_120000.json）。',
      inputSchema: {
        slot: z.union([z.literal(1), z.literal(2)]).describe('【必填】网盘插槽：1=主网盘 / 2=第二网盘'),
        filename: z.string().describe('【必填】远程备份文件名（从 erp_list_webdav_backups 获取）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (args) => toolCall(() => req({ method: 'POST', path: '/api/settings/webdav/restore', body: args })),
  )

  void zId
  void toToolText
}
