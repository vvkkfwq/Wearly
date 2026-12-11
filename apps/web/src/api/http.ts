export interface ApiErrorDetails {
  remainingAttempts?: number
  retryAfterSeconds?: number
}

export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: ApiErrorDetails

  constructor(status: number, code?: string, details?: ApiErrorDetails) {
    super(`请求失败：${status}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401 && error.code !== 'invalid_passcode'
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function requireOk(response: Response) {
  if (!response.ok) {
    if (response.status === 401) unauthorizedHandler?.()
    throw new ApiError(response.status)
  }
}

export async function ensureOk(response: Response): Promise<void> {
  if (response.ok) return
  let code: string | undefined
  let details: ApiErrorDetails | undefined
  try {
    const body = await response.json() as {
      error?: unknown
      remainingAttempts?: unknown
      retryAfterSeconds?: unknown
    }
    if (typeof body?.error === 'string') code = body.error
    const parsed: ApiErrorDetails = {}
    if (typeof body?.remainingAttempts === 'number') parsed.remainingAttempts = body.remainingAttempts
    if (typeof body?.retryAfterSeconds === 'number') parsed.retryAfterSeconds = body.retryAfterSeconds
    if (Object.keys(parsed).length > 0) details = parsed
  } catch {
    // 非 JSON 错误响应保留状态码即可
  }
  if (response.status === 401 && code !== 'invalid_passcode') {
    unauthorizedHandler?.()
  }
  throw new ApiError(response.status, code, details)
}

export async function readJson<T>(response: Response): Promise<T> {
  await ensureOk(response)
  return response.json()
}

export function jsonBody(method: 'POST' | 'PATCH', body: object): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}
