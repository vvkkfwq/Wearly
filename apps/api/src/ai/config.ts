import type { AiProviderName } from './types.ts'

export const DEFAULT_AI_PROVIDER: AiProviderName = 'ark'
export const DEFAULT_ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3/'
export const DEFAULT_ARK_IMAGE_MODEL = 'doubao-seedream-5-5-261028'
export const DEFAULT_ARK_VISION_MODEL = 'doubao-seed-2-1-lite-260915'

export interface AiConfig {
  apiKey: string
  provider: AiProviderName
  baseUrl: string
  imageModel: string
  visionModel: string
}

export type AiErrorCode =
  | 'ai_unavailable'
  | 'ai_busy'
  | 'ai_timeout'
  | 'ai_failed'
  | 'ai_aborted'

export class AiError extends Error {
  readonly code: AiErrorCode
  readonly status: number
  readonly retryAfter?: number

  constructor(code: AiErrorCode, status: number, message: string, retryAfter?: number) {
    super(message)
    this.name = 'AiError'
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function parseAiConfig(env: Record<string, string | undefined>): AiConfig | null {
  const apiKey = env.WEARLY_AI_API_KEY?.trim() ?? ''
  if (!apiKey) return null

  const providerRaw = env.WEARLY_AI_PROVIDER?.trim() || DEFAULT_AI_PROVIDER
  if (providerRaw !== 'ark') {
    throw new Error(`Unsupported WEARLY_AI_PROVIDER: ${providerRaw}. Expected "ark"`)
  }

  const baseUrlRaw = env.WEARLY_AI_BASE_URL?.trim() || DEFAULT_ARK_BASE_URL
  const parsed = URL.parse(baseUrlRaw)
  if (
    !parsed ||
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    throw new Error('WEARLY_AI_BASE_URL must be an HTTP(S) URL without credentials or fragment')
  }
  const normalizedUrl = new URL(parsed.href)
  if (!normalizedUrl.pathname.endsWith('/')) {
    normalizedUrl.pathname = `${normalizedUrl.pathname}/`
  }

  const imageModel = env.WEARLY_AI_IMAGE_MODEL?.trim() || DEFAULT_ARK_IMAGE_MODEL
  const visionModel = env.WEARLY_AI_VISION_MODEL?.trim() || DEFAULT_ARK_VISION_MODEL

  return {
    apiKey,
    provider: providerRaw,
    baseUrl: normalizedUrl.href,
    imageModel,
    visionModel,
  }
}
