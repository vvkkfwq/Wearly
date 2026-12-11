import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LOCAL_WARDROBE_ID } from './db.ts'
import { isValidWebp, saveCutout } from './photos.ts'

const MAX_CUTOUT_BYTES = 1024 * 1024
const MAX_PREVIEWS = 8
const PREVIEW_TTL_MS = 5 * 60_000
type PendingItem = { id: string; original_key: string }

function photoHash(jpeg: Buffer) {
  return createHash('sha256').update(jpeg).digest('hex')
}

async function generate(endpoint: URL, jpeg: Buffer, signal?: AbortSignal) {
  const timeoutSignal = AbortSignal.timeout(30_000)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: new Uint8Array(jpeg),
    signal: combinedSignal,
    redirect: 'error',
  })
  if (!response.ok || response.headers.get('content-type') !== 'image/webp' || !response.body) {
    await response.body?.cancel()
    throw new Error(`Unexpected cutout response: ${response.status}`)
  }

  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_CUTOUT_BYTES) {
      await reader.cancel()
      throw new Error('Cutout exceeds 1 MiB')
    }
    parts.push(value)
  }
  const webp = Buffer.concat(parts, size)
  if (!isValidWebp(webp)) {
    throw new Error('Invalid WebP response')
  }
  return webp
}

interface PreviewEntry {
  result: Promise<Buffer>
  expiresAt: number
  controller: AbortController
  waiters: number
  settled: boolean
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export function createCutoutWorker(db: DatabaseSync, directory: string, endpoint: URL | null) {
  const nextItem = db.prepare(`
    SELECT id, original_key FROM items WHERE wardrobe_id = ? AND cutout_status = 'pending'
    ORDER BY created_at, id LIMIT 1
  `)
  const publish = db.prepare(`
    UPDATE items
    SET cutout_status = ?,
        cutout_key = coalesce(?, cutout_key),
        image_source = CASE WHEN ? IS NOT NULL THEN 'cutout' ELSE image_source END
    WHERE wardrobe_id = ? AND id = ? AND original_key = ? AND cutout_status = 'pending'
  `)
  let running = false
  let queue = Promise.resolve()
  let outstanding = 0
  const previews = new Map<string, PreviewEntry>()
  const retries = new Set<string>()
  const retryGenerations = new Map<string, number>()

  function schedule(service: URL, jpeg: Buffer, signal?: AbortSignal) {
    outstanding++
    // 预览和后台任务共用推理顺序，避免争用抠图服务的单个处理名额。
    const result = queue
      .then(() => {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        return generate(service, jpeg, signal)
      })
      .finally(() => { outstanding-- })
    queue = result.then(() => {}, () => {})
    return result
  }

  function cachedPreview(hash: string) {
    const entry = previews.get(hash)
    if (entry && entry.expiresAt > Date.now()) return entry
    previews.delete(hash)
  }

  function attachWaiter(hash: string, entry: PreviewEntry, signal?: AbortSignal): Promise<Buffer> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'))
    }
    entry.waiters += 1
    let detached = false
    const detach = (aborted: boolean) => {
      if (detached) return
      detached = true
      entry.waiters -= 1
      if (aborted && !entry.settled && entry.waiters <= 0) {
        entry.controller.abort()
        if (previews.get(hash) === entry) previews.delete(hash)
      }
    }
    if (signal) {
      signal.addEventListener('abort', () => detach(true), { once: true })
    }
    return awaitWithSignal(entry.result, signal).finally(() => detach(false))
  }

  function preview(jpeg: Buffer, signal?: AbortSignal) {
    if (!endpoint) return null
    const hash = photoHash(jpeg)
    const cached = cachedPreview(hash)
    if (cached) return attachWaiter(hash, cached, signal)
    if (outstanding >= MAX_PREVIEWS) return null

    const controller = new AbortController()
    const result = schedule(endpoint, jpeg, controller.signal)
    const entry: PreviewEntry = {
      result,
      expiresAt: Date.now() + PREVIEW_TTL_MS,
      controller,
      waiters: 0,
      settled: false,
    }
    if (previews.size >= MAX_PREVIEWS) {
      const oldest = previews.keys().next()
      if (!oldest.done) previews.delete(oldest.value)
    }
    previews.set(hash, entry)
    void result.then(
      () => { entry.settled = true },
      () => {
        entry.settled = true
        if (previews.get(hash) === entry) previews.delete(hash)
      },
    )
    return attachWaiter(hash, entry, signal)
  }

  async function drain(service: URL) {
    running = true
    try {
      for (;;) {
        const item = nextItem.get(LOCAL_WARDROBE_ID) as PendingItem | undefined
        if (!item) return
        const keys = [LOCAL_WARDROBE_ID, item.id, item.original_key] as const
        const generation = retryGenerations.get(item.id) ?? 0
        const isCurrentGeneration = () => (retryGenerations.get(item.id) ?? 0) === generation
        const retry = retries.delete(item.id)
        try {
          const jpeg = await readFile(join(directory, item.original_key))
          const earlyEntry = retry ? undefined : cachedPreview(photoHash(jpeg))
          const webp = await (earlyEntry ? earlyEntry.result : schedule(service, jpeg))
          if (!isCurrentGeneration()) continue
          // 换照或新一轮明确重试都会推进键/代次，旧任务只能更新它开始处理时对应的那一代任务。
          const unused = await saveCutout(directory, webp, (key) => {
            if (!isCurrentGeneration()) return key
            return publish.run('done', key, key, ...keys).changes ? null : key
          })
          if (unused) await rm(join(directory, unused), { force: true }).catch(console.error)
          if (isCurrentGeneration()) retryGenerations.delete(item.id)
        } catch (error) {
          if (isCurrentGeneration()) {
            publish.run('failed', null, null, ...keys)
            retryGenerations.delete(item.id)
            console.error(`Cutout failed for item ${item.id}:`, error)
          }
        }
      }
    } finally {
      running = false
    }
  }

  return {
    preview,
    wake() {
      if (endpoint && !running) void drain(endpoint).catch(console.error)
    },
    forceRetry(id: string) {
      retryGenerations.set(id, (retryGenerations.get(id) ?? 0) + 1)
      retries.add(id)
    },
  }
}
