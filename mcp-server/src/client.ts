/**
 * ERP HTTP API 客户端
 * - 通过 ERP_BASE_URL / ERP_USERNAME / ERP_PASSWORD 环境变量配置连接目标
 * - 自动调用 POST /api/login 换取 Cookie 会话（erp_session，7 天有效）
 * - 会话过期（401）时自动重新登录一次并重试原请求
 */

export const ERP_BASE_URL = (process.env.ERP_BASE_URL || '').trim().replace(/\/+$/, '')
export const ERP_USERNAME = (process.env.ERP_USERNAME || 'admin').trim() || 'admin'
export const ERP_PASSWORD = process.env.ERP_PASSWORD || ''

export const MAX_TEXT_CHARS = 24000 // 工具返回文本上限，超出截断并提示缩小范围

export class ErpError extends Error {
  status: number
  body: unknown
  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'ErpError'
    this.status = status
    this.body = body
  }
}

let sessionCookie: string | null = null

/** 从 Set-Cookie 响应头中提取 erp_session 值 */
function extractSession(headers: Headers): string | null {
  const raw =
    (typeof (headers as any).getSetCookie === 'function'
      ? (headers as any).getSetCookie().join('\n')
      : headers.get('set-cookie')) || ''
  const m = raw.match(/erp_session=([^;\s]+)/)
  return m ? `erp_session=${m[1]}` : null
}

/** 登录并缓存会话 Cookie；登录失败抛出可操作错误 */
async function login(): Promise<void> {
  if (!ERP_BASE_URL) {
    throw new ErpError(
      '未配置 ERP_BASE_URL 环境变量。请在 MCP 配置的 env 中填写 ERP 服务地址（如 https://your-erp.workers.dev 或 http://127.0.0.1:8787）。',
      500,
      null,
    )
  }
  let res: Response
  try {
    res = await fetch(`${ERP_BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ERP_USERNAME, password: ERP_PASSWORD }),
    })
  } catch (e: any) {
    throw new ErpError(
      `连接 ERP 失败（${ERP_BASE_URL}）：${e?.message || String(e)}。请确认 ERP 服务正在运行、地址正确，且本机网络可访问。`,
      502,
      null,
    )
  }
  const cookie = extractSession(res.headers)
  const data = await res.json().catch(() => null)
  if (res.status === 401) {
    throw new ErpError(
      `ERP 登录被拒绝（HTTP 401）：用户名或密码错误，或账号被禁用。请检查 MCP 配置 env 中的 ERP_USERNAME / ERP_PASSWORD（当前用户名：${ERP_USERNAME}）。`,
      401,
      data,
    )
  }
  if (!res.ok || !cookie) {
    throw new ErpError(`ERP 登录失败（HTTP ${res.status}）：${safeErrorText(data)}`, res.status, data)
  }
  sessionCookie = cookie
}

function safeErrorText(data: unknown): string {
  if (data && typeof data === 'object' && typeof (data as any).error === 'string') return (data as any).error
  return JSON.stringify(data) ?? '未知错误'
}

export type ReqOptions = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string // 形如 /api/products 或 /api/products/123（以 / 开头）
  body?: unknown
  query?: Record<string, string | number | undefined | null>
}

/** 发起带会话的请求；401 自动重登一次后重试 */
export async function erpRequest<T = unknown>(opts: ReqOptions): Promise<T> {
  const { method, path, body, query } = opts
  const qs = query
    ? '?' +
      Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : ''
  const url = `${ERP_BASE_URL}${path}${qs}`

  const doFetch = async (): Promise<Response> => {
    if (!sessionCookie) await login()
    return fetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        Cookie: sessionCookie || '',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  let res: Response
  try {
    res = await doFetch()
  } catch (e: any) {
    throw new ErpError(
      `请求 ERP 失败（${url}）：${e?.message || String(e)}。请确认 ERP 服务可访问。`,
      502,
      null,
    )
  }

  // 会话过期 → 重登一次再试
  if (res.status === 401 && path !== '/api/login') {
    sessionCookie = null
    await login()
    res = await doFetch()
  }

  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }

  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && typeof (data as any).error === 'string'
        ? (data as any).error
        : typeof data === 'string' && data
          ? data.slice(0, 300)
          : `HTTP ${res.status}`
    const hint =
      res.status === 403
        ? '（权限不足：该 ERP 接口仅限管理员角色，请用 admin 账号登录，或在 ERP 中为当前账号开通相应模块权限）'
        : res.status === 404
          ? '（目标记录不存在，请先核对 id 是否正确）'
          : ''
    throw new ErpError(`ERP 返回错误（HTTP ${res.status}）：${msg}${hint}`, res.status, data)
  }
  return data as T
}

/** 统一压缩输出：JSON 序列化 + 超长截断保护 */
export function toToolText(data: unknown, extraHint = ''): string {
  let text: string
  try {
    text = JSON.stringify(data, null, 1)
  } catch {
    text = String(data)
  }
  if (text.length > MAX_TEXT_CHARS) {
    text =
      text.slice(0, MAX_TEXT_CHARS) +
      `\n…[响应过大已截断，原始约 ${text.length} 字符。请用 limit / 日期范围 / 类型等过滤参数缩小查询范围]${
        extraHint ? '；' + extraHint : ''
      }`
  } else if (extraHint) {
    text += `\n${extraHint}`
  }
  return text
}
