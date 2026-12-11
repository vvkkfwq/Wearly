import { createHash, randomUUID } from 'node:crypto'
import { createArkProvider } from './ark.ts'
import { AiError, type AiConfig } from './config.ts'
import type {
  AiProfile,
  AiProvider,
  Category,
  RecognizeGarmentResult,
  TagSummary,
} from './types.ts'

export const MAX_CONCURRENT_STUDIO = 2
export const MAX_CONCURRENT_VISION = 4
export const STUDIO_TIMEOUT_MS = 60_000
export const VISION_TIMEOUT_MS = 20_000
export const MAX_STUDIO_PREVIEWS = 16
export const STUDIO_PREVIEW_TTL_MS = 20 * 60_000
export const MAX_PROFILE_CACHE = 16
export const PROFILE_CACHE_TTL_MS = 20 * 60_000

interface StudioPreviewEntry {
  webp: Buffer
  wardrobeId: string
  photoHash: string
  expiresAt: number
  inUse: boolean
}

interface ProfileCacheEntry {
  profile: AiProfile
  expiresAt: number
}

export interface StudioPreviewLease {
  webp: Buffer
  commit: () => void
  release: () => void
}

export type AcquirePreviewOutcome =
  | { kind: 'ok'; lease: StudioPreviewLease }
  | { kind: 'expired' }
  | { kind: 'in_use' }

export interface AiServiceOptions {
  config: AiConfig | null
  provider?: AiProvider
  now?: () => number
  studioTimeoutMs?: number
  visionTimeoutMs?: number
  previewTtlMs?: number
  profileTtlMs?: number
}

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

export function createAiService(options: AiServiceOptions) {
  const { config } = options
  const provider = options.provider ?? (config ? createArkProvider(config) : null)
  const getNow = options.now ?? (() => Date.now())
  const studioTimeoutMs = options.studioTimeoutMs ?? STUDIO_TIMEOUT_MS
  const visionTimeoutMs = options.visionTimeoutMs ?? VISION_TIMEOUT_MS
  const previewTtlMs = options.previewTtlMs ?? STUDIO_PREVIEW_TTL_MS
  const profileTtlMs = options.profileTtlMs ?? PROFILE_CACHE_TTL_MS

  let activeStudio = 0
  let activeVision = 0
  let shuttingDown = false
  const activeControllers = new Set<AbortController>()
  const studioPreviews = new Map<string, StudioPreviewEntry>()
  const profileCache = new Map<string, ProfileCacheEntry>()

  function pruneExpiredPreviews(now: number) {
    for (const [token, entry] of studioPreviews) {
      if (!entry.inUse && entry.expiresAt <= now) {
        studioPreviews.delete(token)
      }
    }
  }

  function pruneExpiredProfiles(now: number) {
    for (const [key, entry] of profileCache) {
      if (entry.expiresAt <= now) {
        profileCache.delete(key)
      }
    }
  }

  function storeStudioPreview(wardrobeId: string, photoHash: string, webp: Buffer): string {
    const now = getNow()
    pruneExpiredPreviews(now)
    if (studioPreviews.size >= MAX_STUDIO_PREVIEWS) {
      let evicted = false
      for (const [existingToken, entry] of studioPreviews) {
        if (!entry.inUse) {
          studioPreviews.delete(existingToken)
          evicted = true
          break
        }
      }
      if (!evicted) {
        throw new AiError('ai_busy', 503, 'Studio preview cache is full with in-use entries', 2)
      }
    }
    const token = randomUUID()
    studioPreviews.set(token, {
      webp,
      wardrobeId,
      photoHash,
      expiresAt: now + previewTtlMs,
      inUse: false,
    })
    return token
  }

  function cacheProfile(wardrobeId: string, photoHash: string, profile: AiProfile) {
    const now = getNow()
    pruneExpiredProfiles(now)
    const key = `${wardrobeId}:${photoHash}`
    profileCache.delete(key)
    if (profileCache.size >= MAX_PROFILE_CACHE) {
      const oldest = profileCache.keys().next()
      if (!oldest.done) profileCache.delete(oldest.value)
    }
    profileCache.set(key, { profile, expiresAt: now + profileTtlMs })
  }

  async function runWithUpstreamGuard<T>(
    kind: 'studio' | 'vision',
    clientSignal: AbortSignal,
    task: (upstreamSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (shuttingDown) {
      throw new AiError('ai_unavailable', 503, 'Server shutting down')
    }
    if (!config || !provider) {
      throw new AiError('ai_unavailable', 503, 'AI service is not configured')
    }
    if (clientSignal.aborted) {
      throw new AiError('ai_aborted', 499, 'Client disconnected')
    }

    if (kind === 'studio') {
      if (activeStudio >= MAX_CONCURRENT_STUDIO) {
        throw new AiError('ai_busy', 503, 'Studio Shot concurrency limit reached', 2)
      }
      activeStudio += 1
    } else {
      if (activeVision >= MAX_CONCURRENT_VISION) {
        throw new AiError('ai_busy', 503, 'Vision concurrency limit reached', 1)
      }
      activeVision += 1
    }

    const shutdownController = new AbortController()
    activeControllers.add(shutdownController)
    const timeoutMs = kind === 'studio' ? studioTimeoutMs : visionTimeoutMs
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const combinedSignal = AbortSignal.any([
      clientSignal,
      shutdownController.signal,
      timeoutSignal,
    ])

    try {
      const result = await task(combinedSignal)
      if (clientSignal.aborted) {
        throw new AiError('ai_aborted', 499, 'Client disconnected')
      }
      if (shuttingDown || shutdownController.signal.aborted) {
        throw new AiError('ai_unavailable', 503, 'Server shutting down')
      }
      if (timeoutSignal.aborted) {
        throw new AiError('ai_timeout', 504, `AI ${kind} timed out`)
      }
      return result
    } catch (error) {
      if (clientSignal.aborted) {
        throw new AiError('ai_aborted', 499, 'Client disconnected')
      }
      if (shuttingDown || shutdownController.signal.aborted) {
        throw new AiError('ai_unavailable', 503, 'Server shutting down')
      }
      if (timeoutSignal.aborted) {
        throw new AiError('ai_timeout', 504, `AI ${kind} timed out`)
      }
      if (error instanceof AiError) throw error
      throw new AiError('ai_failed', 502, `AI ${kind} failed`)
    } finally {
      activeControllers.delete(shutdownController)
      if (kind === 'studio') activeStudio -= 1
      else activeVision -= 1
    }
  }

  return {
    get enabled(): boolean {
      return Boolean(config && provider)
    },
    get providerName() {
      return config?.provider ?? null
    },

    async generateStudioPreview(
      wardrobeId: string,
      jpeg: Buffer,
      category: Category | undefined,
      clientSignal: AbortSignal,
    ): Promise<{ webp: Buffer; token: string }> {
      const webp = await runWithUpstreamGuard('studio', clientSignal, (signal) =>
        provider!.generateStudioShot({ jpeg, category, signal }),
      )
      const token = storeStudioPreview(wardrobeId, sha256Hex(jpeg), webp)
      return { webp, token }
    },

    acquireStudioPreview(wardrobeId: string, token: string, jpeg: Buffer): AcquirePreviewOutcome {
      const now = getNow()
      const entry = studioPreviews.get(token)
      if (!entry) return { kind: 'expired' }
      if (entry.wardrobeId !== wardrobeId || entry.photoHash !== sha256Hex(jpeg)) {
        return { kind: 'expired' }
      }
      if (entry.inUse) {
        return { kind: 'in_use' }
      }
      if (entry.expiresAt <= now) {
        studioPreviews.delete(token)
        return { kind: 'expired' }
      }
      // 刷新 Map 插入顺序以实现真 LRU，避免刚访问/失败解锁重试的令牌最先被淘汰。
      studioPreviews.delete(token)
      studioPreviews.set(token, entry)
      entry.inUse = true
      let settled = false
      return {
        kind: 'ok',
        lease: {
          webp: entry.webp,
          commit() {
            if (settled) return
            settled = true
            studioPreviews.delete(token)
          },
          release() {
            if (settled) return
            settled = true
            entry.inUse = false
          },
        },
      }
    },

    async generateStudioForItem(
      _wardrobeId: string,
      jpeg: Buffer,
      category: Category | undefined,
      clientSignal: AbortSignal,
    ): Promise<Buffer> {
      return runWithUpstreamGuard('studio', clientSignal, (signal) =>
        provider!.generateStudioShot({ jpeg, category, signal }),
      )
    },

    async recognize(
      wardrobeId: string,
      jpeg: Buffer,
      existingTags: readonly TagSummary[],
      clientSignal: AbortSignal,
    ): Promise<Omit<RecognizeGarmentResult, 'aiProfile'>> {
      const result = await runWithUpstreamGuard('vision', clientSignal, (signal) =>
        provider!.recognizeGarment({ jpeg, existingTags, signal }),
      )
      if (result.aiProfile) {
        cacheProfile(wardrobeId, sha256Hex(jpeg), result.aiProfile)
      }
      return {
        category: result.category,
        matchedTagIds: result.matchedTagIds,
        suggestedNewTags: result.suggestedNewTags,
      }
    },

    peekCachedProfile(wardrobeId: string, jpeg: Buffer): string | null {
      const now = getNow()
      const key = `${wardrobeId}:${sha256Hex(jpeg)}`
      const entry = profileCache.get(key)
      if (!entry) return null
      if (entry.expiresAt <= now) {
        profileCache.delete(key)
        return null
      }
      return JSON.stringify(entry.profile)
    },

    deleteCachedProfile(wardrobeId: string, jpeg: Buffer): void {
      profileCache.delete(`${wardrobeId}:${sha256Hex(jpeg)}`)
    },

    abortAll() {
      shuttingDown = true
      for (const controller of activeControllers) {
        controller.abort()
      }
      activeControllers.clear()
    },
  }
}

export type AiService = ReturnType<typeof createAiService>
