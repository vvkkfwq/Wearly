export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(status: number, code?: string) {
    super(`请求失败：${status}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export function requireOk(response: Response) {
  if (!response.ok) throw new ApiError(response.status)
}

export async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let code: string | undefined
    try {
      const body = await response.json() as { error?: unknown }
      if (typeof body?.error === 'string') code = body.error
    } catch {
      // 非 JSON 错误响应保留状态码即可
    }
    throw new ApiError(response.status, code)
  }
  return response.json()
}

export function jsonBody(method: 'POST' | 'PATCH', body: object): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}
