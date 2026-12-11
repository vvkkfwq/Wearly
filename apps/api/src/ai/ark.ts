import { normalizeTagName } from '../tags.ts'
import { AiError, type AiConfig } from './config.ts'
import { postprocessStudioPng } from './postprocess.ts'
import { buildRecognizePrompt, buildStudioShotPrompt, RECOGNIZE_JSON_SCHEMA } from './prompts.ts'
import {
  VALID_CATEGORIES,
  type AiProfile,
  type AiProvider,
  type Category,
  type GenerateStudioShotInput,
  type RecognizeGarmentInput,
  type RecognizeGarmentResult,
  type Season,
  type TagSummary,
} from './types.ts'

const MAX_STUDIO_RESPONSE_BYTES = 28 * 1024 * 1024
const MAX_VISION_RESPONSE_BYTES = 1 * 1024 * 1024
const MAX_SUGGESTED_NEW_TAGS = 3
const VALID_SEASONS: ReadonlySet<Season> = new Set(['spring', 'summer', 'autumn', 'winter'])

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    throw new AiError('ai_failed', 502, 'Empty upstream AI response')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.length
      if (total > maxBytes) {
        await reader.cancel()
        throw new AiError('ai_failed', 502, `Upstream AI response exceeds ${maxBytes} bytes`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

function clampString(value: unknown, maxChars: number): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().replace(/\s+/g, ' ')
  const chars = [...trimmed]
  return chars.length <= maxChars ? trimmed : chars.slice(0, maxChars).join('')
}

function sanitizeStringList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const cleaned = clampString(entry, maxChars)
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
    if (out.length >= maxItems) break
  }
  return out
}

export function sanitizeAiProfile(raw: unknown): AiProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const colors = sanitizeStringList(record.colors, 6, 30)
  const style = sanitizeStringList(record.style, 6, 30)
  const material = clampString(record.material, 40)
  const fit = clampString(record.fit, 40)
  const summary = clampString(record.summary, 120)
  const seasonSet = new Set<Season>()
  if (Array.isArray(record.season)) {
    for (const entry of record.season) {
      if (typeof entry === 'string' && VALID_SEASONS.has(entry as Season)) {
        seasonSet.add(entry as Season)
      }
    }
  }
  const season = [...seasonSet]
  if (!summary && colors.length === 0 && !material && !fit && season.length === 0 && style.length === 0) {
    return null
  }
  return { colors, material, fit, season, style, summary }
}

export function sanitizeRecognizePayload(
  raw: unknown,
  existingTags: readonly TagSummary[],
): RecognizeGarmentResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiError('ai_failed', 502, 'Invalid vision recognition payload')
  }
  const record = raw as Record<string, unknown>
  const category: Category | null =
    typeof record.category === 'string' && VALID_CATEGORIES.has(record.category as Category)
      ? (record.category as Category)
      : null

  const byNorm = new Map<string, string>()
  for (const tag of existingTags) {
    if (!byNorm.has(tag.norm)) byNorm.set(tag.norm, tag.id)
  }

  const matchedTagIds: string[] = []
  const matchedSet = new Set<string>()
  const addMatched = (tagId: string) => {
    if (!matchedSet.has(tagId)) {
      matchedSet.add(tagId)
      matchedTagIds.push(tagId)
    }
  }

  if (Array.isArray(record.matchedExistingTags)) {
    for (const candidate of record.matchedExistingTags) {
      const normalized = normalizeTagName(candidate)
      if (!normalized) continue
      const existingId = byNorm.get(normalized.norm)
      if (existingId) addMatched(existingId)
    }
  }

  const suggestedNewTags: string[] = []
  const suggestedNorms = new Set<string>()
  if (Array.isArray(record.suggestedNewTags)) {
    for (const candidate of record.suggestedNewTags) {
      const normalized = normalizeTagName(candidate)
      if (!normalized) continue
      const existingId = byNorm.get(normalized.norm)
      if (existingId) {
        // 候选新标签命中衣橱已有标签时，始终提升至 matchedTagIds（即使新词已满 3 个）。
        addMatched(existingId)
        continue
      }
      if (suggestedNewTags.length >= MAX_SUGGESTED_NEW_TAGS) continue
      if (suggestedNorms.has(normalized.norm)) continue
      suggestedNorms.add(normalized.norm)
      suggestedNewTags.push(normalized.name)
    }
  }

  const aiProfile = sanitizeAiProfile(record.profile)
  return { category, matchedTagIds, suggestedNewTags, aiProfile }
}

function logUpstreamError(operation: string, status: number | null, detail: string) {
  const statusText = status === null ? 'network' : String(status)
  console.error(`[wearly-ai] ${operation} failed (status=${statusText}): ${detail}`)
}

export function createArkProvider(config: AiConfig): AiProvider {
  const studioEndpoint = new URL('images/generations', config.baseUrl)
  const visionEndpoint = new URL('chat/completions', config.baseUrl)

  async function postJson(
    endpoint: URL,
    operation: string,
    payload: object,
    signal: AbortSignal,
    maxBytes: number,
  ): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal,
        redirect: 'error',
      })
    } catch (error) {
      if (signal.aborted) throw error
      logUpstreamError(operation, null, error instanceof Error ? error.name : 'fetch_error')
      throw new AiError('ai_failed', 502, `Upstream ${operation} request failed`)
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      logUpstreamError(operation, response.status, 'upstream_http_error')
      throw new AiError('ai_failed', 502, `Upstream ${operation} returned ${response.status}`)
    }

    let text: string
    try {
      text = await readBoundedText(response, maxBytes)
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof AiError) {
        logUpstreamError(operation, response.status, error.message)
        throw error
      }
      logUpstreamError(operation, response.status, 'stream_read_error')
      throw new AiError('ai_failed', 502, `Failed to read ${operation} response`)
    }

    try {
      return JSON.parse(text) as unknown
    } catch {
      logUpstreamError(operation, response.status, 'invalid_json')
      throw new AiError('ai_failed', 502, `Invalid JSON from ${operation}`)
    }
  }

  return {
    async generateStudioShot({ jpeg, category, signal }: GenerateStudioShotInput): Promise<Buffer> {
      const dataUri = `data:image/jpeg;base64,${jpeg.toString('base64')}`
      const parsed = await postJson(
        studioEndpoint,
        'studio_shot',
        {
          model: config.imageModel,
          prompt: buildStudioShotPrompt(category),
          image: dataUri,
          size: '2K',
          background: 'transparent',
          output_format: 'png',
          watermark: false,
          response_format: 'b64_json',
        },
        signal,
        MAX_STUDIO_RESPONSE_BYTES,
      )

      const first = (parsed as { data?: Array<{ b64_json?: unknown }> })?.data?.[0]
      if (!first || typeof first.b64_json !== 'string' || first.b64_json.length === 0) {
        logUpstreamError('studio_shot', 200, 'missing_b64_json')
        throw new AiError('ai_failed', 502, 'Missing b64_json in Studio Shot response')
      }

      const png = Buffer.from(first.b64_json, 'base64')
      if (png.length === 0) {
        throw new AiError('ai_failed', 502, 'Empty Studio Shot PNG payload')
      }
      return postprocessStudioPng(png, { signal })
    },

    async recognizeGarment({ jpeg, existingTags, signal }: RecognizeGarmentInput): Promise<RecognizeGarmentResult> {
      const dataUri = `data:image/jpeg;base64,${jpeg.toString('base64')}`
      const parsed = await postJson(
        visionEndpoint,
        'recognize',
        {
          model: config.visionModel,
          thinking: { type: 'disabled' },
          response_format: {
            type: 'json_schema',
            json_schema: RECOGNIZE_JSON_SCHEMA,
          },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: buildRecognizePrompt(existingTags) },
                { type: 'image_url', image_url: { url: dataUri } },
              ],
            },
          ],
        },
        signal,
        MAX_VISION_RESPONSE_BYTES,
      )

      const content = (parsed as { choices?: Array<{ message?: { content?: unknown } }> })
        ?.choices?.[0]?.message?.content
      let contentText: string | null = null
      if (typeof content === 'string') {
        contentText = content
      } else if (Array.isArray(content)) {
        const parts = content
          .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
            ? (part as { text: string }).text
            : ''))
          .join('')
        if (parts) contentText = parts
      }
      if (!contentText) {
        logUpstreamError('recognize', 200, 'missing_message_content')
        throw new AiError('ai_failed', 502, 'Missing content in vision recognition response')
      }

      let extracted: unknown
      try {
        extracted = JSON.parse(contentText)
      } catch {
        logUpstreamError('recognize', 200, 'invalid_content_json')
        throw new AiError('ai_failed', 502, 'Vision recognition content is not valid JSON')
      }
      return sanitizeRecognizePayload(extracted, existingTags)
    },
  }
}
