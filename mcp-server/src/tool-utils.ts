import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ErpError, erpRequest, toToolText, type ReqOptions } from './client.js'

/** 包装 ERP 调用：成功返回 JSON 文本，失败返回可操作的 isError 结果 */
export async function toolCall(fn: () => Promise<unknown>): Promise<{
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}> {
  try {
    const data = await fn()
    return { content: [{ type: 'text', text: toToolText(data) }] }
  } catch (e) {
    const msg = e instanceof ErpError ? e.message : e instanceof Error ? e.message : String(e)
    return {
      content: [{ type: 'text', text: `调用失败：${msg}` }],
      isError: true,
    }
  }
}

/** 便捷：执行 ERP 请求并直接返回结果 */
export async function req<T = unknown>(opts: ReqOptions): Promise<T> {
  return erpRequest<T>(opts)
}

// ===== 通用字段 schema 片段 =====

export const zId = z
  .number()
  .int()
  .positive()
  .describe('记录 id（数字，可先用列表工具查询获取）')

export const zDocDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式必须为 YYYY-MM-DD')
  .optional()
  .describe('单据日期 YYYY-MM-DD（可选，不传则用当前时间）')

export const zFrom = z
  .string()
  .optional()
  .describe('起始时间（ISO UTC 字符串，如 2026-01-01T00:00:00.000Z；包含）')

export const zTo = z
  .string()
  .optional()
  .describe('结束时间（ISO UTC 字符串，如 2026-12-31T23:59:59.999Z；不包含）')

export type Reg = Pick<
  Parameters<McpServer['registerTool']>[1],
  'title' | 'description' | 'inputSchema' | 'annotations'
>
