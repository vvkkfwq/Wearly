import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import express, { type ErrorRequestHandler, type Express, type RequestHandler, type Response } from 'express'
import multer from 'multer'
import {
  AiError,
  createAiService,
  VALID_CATEGORIES,
  type AiConfig,
  type Category,
} from './ai/index.ts'
import { type AuthConfig, type AuthRuntimeOptions, registerAuth } from './auth.ts'
import { createCutoutWorker } from './cutouts.ts'
import { LOCAL_WARDROBE_ID, transaction } from './db.ts'
import { registerOutfits } from './outfits.ts'
import { saveCutout, savePhotoWithCutout, type SavePhotoOptions } from './photos.ts'
import { createSettingsStore, registerSettings } from './settings.ts'
import {
  createTagStore,
  MAX_ENTITY_TAGS,
  normalizeTagName,
  registerTags,
  validTagIds,
} from './tags.ts'

const MAX_PHOTO_BYTES = 2 * 1024 * 1024
const upload = multer({
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 4, fieldSize: 8192 },
}).single('photo')
const parseUpload: RequestHandler = (req, res, next) => {
  upload(req, res, (error: unknown) => {
    if (!error || error instanceof multer.MulterError) {
      next(error)
      return
    }
    res.status(400).json({ error: 'invalid_upload' })
  })
}

export interface AppRuntimeOptions extends AuthRuntimeOptions {
  aiConfig?: AiConfig | null
  studioTimeoutMs?: number
  visionTimeoutMs?: number
  studioPreviewTtlMs?: number
  profileCacheTtlMs?: number
  photoOptions?: SavePhotoOptions
  readOriginalPhoto?: (path: string) => Promise<Buffer>
}

export type WearlyApp = Express & { shutdown: () => void }

interface ItemRow {
  id: string
  wardrobe_id: string
  category: string
  original_key: string
  cutout_key: string | null
  cutout_status: 'pending' | 'done' | 'failed'
  image_source: 'cutout' | 'studio'
  ai_profile: string | null
  archived: number
  created_at: number
}

const validatePhoto: RequestHandler = (req, res, next) => {
  if (!req.file) {
    res.status(400).json({ error: 'photo_required' })
    return
  }
  const { buffer, mimetype } = req.file
  // shortcut: bounded JPEG signature checks for local uploads, decode images before opening uploads to users.
  if (mimetype !== 'image/jpeg' || buffer.length < 5 ||
    buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff ||
    buffer.at(-2) !== 0xff || buffer.at(-1) !== 0xd9) {
    res.status(415).json({ error: 'invalid_jpeg' })
    return
  }
  next()
}

function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && VALID_CATEGORIES.has(value as Category)
}

function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false
  const trimmed = header.trim()
  if (trimmed === '*') return true
  const bare = etag.replace(/^W\//, '')
  return trimmed.split(',').some((candidate) => candidate.trim().replace(/^W\//, '') === bare)
}

function matchesIfMatch(header: string | undefined, etag: string | null): boolean {
  if (header === undefined) return true
  return header.split(',').some((candidate) => {
    const token = candidate.trim()
    if (token === '*') return true
    return Boolean(etag && !token.startsWith('W/') && token === etag)
  })
}

function parseNewTagNames(raw: unknown): Array<{ name: string; norm: string }> | null {
  if (typeof raw !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_ENTITY_TAGS) return null
  const result: Array<{ name: string; norm: string }> = []
  for (const entry of parsed) {
    const normalized = normalizeTagName(entry)
    if (!normalized) return null
    result.push(normalized)
  }
  return result
}

async function withClientDisconnect<T>(
  res: Response,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const onClose = () => {
    if (!res.writableEnded) controller.abort()
  }
  if ((res.destroyed || res.closed) && !res.writableEnded) {
    controller.abort()
  } else {
    res.on('close', onClose)
  }
  try {
    return await run(controller.signal)
  } finally {
    res.off('close', onClose)
  }
}

function respondAiError(error: unknown, res: Response, signal: AbortSignal): boolean {
  if (signal.aborted || res.writableEnded) return true
  if (error instanceof AiError) {
    if (error.code === 'ai_aborted') return true
    if (error.retryAfter !== undefined) res.set('Retry-After', String(error.retryAfter))
    if (error.code === 'ai_unavailable' && error.message === 'Server shutting down') {
      res.set('Connection', 'close')
    }
    res.status(error.status).json({ error: error.code })
    return true
  }
  return false
}

export function createApp(
  db: DatabaseSync,
  imageDirectory: string,
  publicOrigin: URL | null = null,
  cutoutUrl: URL | null = null,
  authConfig: AuthConfig | null = null,
  options: AppRuntimeOptions = {},
): WearlyApp {
  const app = express()
  const cutouts = createCutoutWorker(db, imageDirectory, cutoutUrl)
  const tagStore = createTagStore(db)
  const settingsStore = createSettingsStore(db, options.now)
  const aiService = createAiService({
    config: options.aiConfig ?? null,
    now: options.now,
    studioTimeoutMs: options.studioTimeoutMs,
    visionTimeoutMs: options.visionTimeoutMs,
    previewTtlMs: options.studioPreviewTtlMs,
    profileTtlMs: options.profileCacheTtlMs,
  })
  const photoOptions = options.photoOptions
  const readOriginalPhoto = options.readOriginalPhoto ?? readFile

  async function renderCutout(jpeg: Buffer, res: Response, signal?: AbortSignal) {
    if (!cutoutUrl) {
      if (!signal?.aborted && !res.writableEnded) {
        res.status(503).json({ error: 'cutout_unavailable' })
      }
      return
    }
    const preview = cutouts.preview(jpeg, signal)
    if (!preview) {
      if (!signal?.aborted && !res.writableEnded) {
        res.status(503).set('Retry-After', '1').json({ error: 'cutout_busy' })
      }
      return
    }
    try {
      return await preview
    } catch (error) {
      if (signal?.aborted || res.writableEnded) return
      console.error('Cutout failed:', error)
      res.status(502).json({ error: 'cutout_failed' })
    }
  }

  function canRetryCutout(item: ItemRow) {
    // 演示单品的原始素材已经是透明 WebP，服务只处理上传的 JPEG。
    return Boolean(cutoutUrl && item.original_key.endsWith('.jpg') && !item.archived)
  }

  function canGenerateStudio(item: ItemRow) {
    return Boolean(!item.archived && item.original_key.endsWith('.jpg'))
  }

  function itemResponse(value: unknown) {
    const item = value as ItemRow
    // 换照片或重新去背景后文件键会变，让前端拿到新的图片 URL。
    return {
      id: item.id,
      wardrobeId: item.wardrobe_id,
      category: item.category,
      originalUri: `/api/items/${item.id}/photo?v=${item.original_key}`,
      cutoutUri: item.cutout_key ? `/api/items/${item.id}/cutout?v=${item.cutout_key}` : null,
      cutoutStatus: item.cutout_status,
      imageSource: item.image_source,
      canRetryCutout: canRetryCutout(item),
      canGenerateStudio: canGenerateStudio(item),
      archived: Boolean(item.archived),
      createdAt: item.created_at,
      tagIds: tagStore.getItemTagIds(item.id),
    }
  }

  app.disable('x-powered-by')
  app.disable('etag')
  app.get('/health', (_req, res) => res.json({ status: 'ready' }))
  app.use('/api', (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Cache-Control', 'no-store')
    const host = req.get('Host') ?? ''
    const origin = req.get('Origin')
    if (publicOrigin) {
      const readRequest = req.method === 'GET' || req.method === 'HEAD'
      if (host !== publicOrigin.host || (origin !== publicOrigin.origin && !(readRequest && origin === undefined))) {
        res.status(403).json({ error: 'invalid_origin' })
        return
      }
      next()
      return
    }

    // shortcut: 演示依赖可信局域网，部署时改用配置的 HTTPS 来源和代理鉴权。
    const hostname = host.split(':')[0]
    const privateAddress = isIP(hostname) === 4 && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname)
    const allowedHost = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
      || (privateAddress && /^(\d+\.){3}\d+(:\d+)?$/.test(host))
    if (!allowedHost || (origin && origin !== `http://${host}`)) {
      res.status(403).json({ error: 'local_access_only' })
      return
    }
    next()
  })
  app.use('/api', express.json({ limit: '16kb' }))
  registerAuth(app, db, authConfig, publicOrigin !== null, options)
  registerSettings(app, settingsStore, {
    aiEnabled: aiService.enabled,
    aiProvider: aiService.providerName,
    cutoutEnabled: Boolean(cutoutUrl),
  })

  const listItems = db.prepare(`
    SELECT * FROM items
    WHERE wardrobe_id = ? AND (? IS NULL OR category = ?) AND (? = 1 OR archived = 0)
    ORDER BY created_at DESC, id DESC
  `)
  const findItem = db.prepare('SELECT * FROM items WHERE wardrobe_id = ? AND id = ?')
  const insertItem = db.prepare(`
    INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, created_at, cutout_status, image_source, ai_profile)
    VALUES (?, ?, ?, ?, ?, ?, 'done', ?, ?)
    RETURNING *
  `)
  const patchItem = db.prepare(`
    UPDATE items SET category = coalesce(?, category), archived = coalesce(?, archived)
    WHERE wardrobe_id = ? AND id = ?
    RETURNING *
  `)
  const applyStudioCutout = db.prepare(`
    UPDATE items SET cutout_key = ?, image_source = 'studio', cutout_status = 'done'
    WHERE wardrobe_id = ? AND id = ? AND original_key = ? AND archived = 0
    RETURNING *
  `)
  const replacePhoto = db.prepare(`
    UPDATE items SET original_key = ?, cutout_key = ?, image_source = ?, cutout_status = 'done', ai_profile = NULL
    WHERE wardrobe_id = ? AND id = ? AND original_key = ?
    RETURNING *
  `)
  const retryCutout = db.prepare(`
    UPDATE items SET cutout_status = 'pending' WHERE wardrobe_id = ? AND id = ?
    RETURNING *
  `)

  app.get('/api/items', (req, res) => {
    const { category, includeArchived } = req.query
    if (category !== undefined && !isCategory(category)) {
      return res.status(400).json({ error: 'invalid_category' })
    }
    if (includeArchived !== undefined && includeArchived !== 'true' && includeArchived !== 'false') {
      return res.status(400).json({ error: 'invalid_include_archived' })
    }
    const rows = listItems.all(LOCAL_WARDROBE_ID, category ?? null, category ?? null, Number(includeArchived === 'true'))
    res.json(rows.map(itemResponse))
  })

  app.get('/api/items/:id', (req, res) => {
    const item = findItem.get(LOCAL_WARDROBE_ID, req.params.id)
    if (!item) return res.status(404).json({ error: 'item_not_found' })
    res.json(itemResponse(item))
  })

  app.get('/api/items/:id/:variant', async (req, res, next) => {
    const item = findItem.get(LOCAL_WARDROBE_ID, req.params.id)
    const key = req.params.variant === 'photo' ? item?.original_key
      : req.params.variant === 'cutout' ? item?.cutout_key : null
    if (typeof key !== 'string') return res.status(404).json({ error: 'photo_not_found' })

    try {
      const info = await stat(join(imageDirectory, key))
      if (!info.isFile()) return res.status(404).json({ error: 'photo_not_found' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return res.status(404).json({ error: 'photo_not_found' })
      }
      next(error)
      return
    }

    const versionMatched = req.query.v === key
    const etag = versionMatched ? `"${key}"` : null
    if (!matchesIfMatch(req.get('If-Match'), etag)) {
      res.status(412).json({ error: 'precondition_failed' })
      return
    }

    if (versionMatched && etag) {
      res.set('Cache-Control', 'private, no-cache')
      res.set('ETag', etag)
      if (matchesIfNoneMatch(req.get('If-None-Match'), etag)) {
        res.status(304).end()
        return
      }
    }

    // 清除已由上方鉴权与版本校验逻辑接管的条件请求头，避免底层 send 对无版本请求误回 304，同时保留 Range/HEAD 流式能力。
    delete req.headers['if-match']
    delete req.headers['if-none-match']
    delete req.headers['if-modified-since']
    delete req.headers['if-unmodified-since']

    res.sendFile(key, { root: imageDirectory, cacheControl: false, lastModified: false }, (error) => {
      if (error) next(error)
    })
  })

  app.post('/api/cutout-preview', parseUpload, validatePhoto, async (req, res) => {
    const webp = await renderCutout(req.file!.buffer, res)
    if (webp) res.type('image/webp').send(webp)
  })

  app.post('/api/ai/studio-preview', parseUpload, validatePhoto, async (req, res) => {
    if (!aiService.enabled) {
      return res.status(503).json({ error: 'ai_unavailable' })
    }
    const rawCategory: unknown = req.body?.category
    let category: Category | undefined
    if (rawCategory !== undefined && rawCategory !== '') {
      if (!isCategory(rawCategory)) return res.status(400).json({ error: 'invalid_category' })
      category = rawCategory
    }

    await withClientDisconnect(res, async (signal) => {
      try {
        const { webp, token } = await aiService.generateStudioPreview(
          LOCAL_WARDROBE_ID,
          req.file!.buffer,
          category,
          signal,
        )
        if (signal.aborted || res.writableEnded) return
        res.set('X-Wearly-Studio-Token', token).type('image/webp').send(webp)
      } catch (error) {
        if (!respondAiError(error, res, signal)) throw error
      }
    })
  })

  app.post('/api/ai/recognize', parseUpload, validatePhoto, async (req, res) => {
    if (!aiService.enabled) {
      return res.status(503).json({ error: 'ai_unavailable' })
    }
    const existingTags = tagStore.listTagSummaries(LOCAL_WARDROBE_ID)
    await withClientDisconnect(res, async (signal) => {
      try {
        const result = await aiService.recognize(LOCAL_WARDROBE_ID, req.file!.buffer, existingTags, signal)
        if (signal.aborted || res.writableEnded) return
        res.json(result)
      } catch (error) {
        if (!respondAiError(error, res, signal)) throw error
      }
    })
  })

  app.post('/api/items', parseUpload, validatePhoto, async (req, res) => {
    const category: unknown = req.body?.category
    if (!isCategory(category)) {
      return res.status(400).json({ error: 'invalid_category' })
    }

    let tagIds: string[] | undefined
    if (req.body?.tagIds !== undefined) {
      if (typeof req.body.tagIds !== 'string') return res.status(400).json({ error: 'invalid_tag_ids' })
      try {
        const parsed: unknown = JSON.parse(req.body.tagIds)
        if (!validTagIds(parsed)) return res.status(400).json({ error: 'invalid_tag_ids' })
        tagIds = parsed
      } catch {
        return res.status(400).json({ error: 'invalid_tag_ids' })
      }
    }

    let newTags: Array<{ name: string; norm: string }> = []
    if (req.body?.newTagNames !== undefined) {
      const parsedNew = parseNewTagNames(req.body.newTagNames)
      if (!parsedNew) return res.status(400).json({ error: 'invalid_new_tag_names' })
      newTags = parsedNew
    }

    const rawStudioToken: unknown = req.body?.studioPreviewToken
    let studioPreviewToken: string | undefined
    if (rawStudioToken !== undefined && rawStudioToken !== '') {
      if (typeof rawStudioToken !== 'string') {
        return res.status(400).json({ error: 'invalid_studio_preview_token' })
      }
      studioPreviewToken = rawStudioToken
    }

    if (tagIds && !tagStore.tagsExist(tagIds)) {
      return res.status(409).json({ error: 'tag_unavailable' })
    }

    const id = randomUUID()
    const tagUnavailable = new Error('Tag unavailable')
    const tooManyTags = new Error('Too many tags')
    const abortedError = new Error('Client disconnected before publish')

    await withClientDisconnect(res, async (signal) => {
      if (signal.aborted || res.writableEnded) return

      let webp: Buffer | undefined
      let imageSource: 'cutout' | 'studio' = 'cutout'
      let lease: ReturnType<typeof aiService.acquireStudioPreview> extends infer O
        ? O extends { kind: 'ok'; lease: infer L } ? L | undefined : never
        : never

      try {
        if (studioPreviewToken) {
          const acquired = aiService.acquireStudioPreview(LOCAL_WARDROBE_ID, studioPreviewToken, req.file!.buffer)
          if (acquired.kind === 'expired') {
            res.status(409).json({ error: 'studio_preview_expired' })
            return
          }
          if (acquired.kind === 'in_use') {
            res.status(409).json({ error: 'studio_preview_in_use' })
            return
          }
          lease = acquired.lease
          webp = lease.webp
          imageSource = 'studio'
        } else {
          webp = await renderCutout(req.file!.buffer, res, signal)
          if (!webp || signal.aborted || res.writableEnded) return
        }

        if (signal.aborted || res.writableEnded) return
        const cachedProfile = aiService.peekCachedProfile(LOCAL_WARDROBE_ID, req.file!.buffer)
        const item = await savePhotoWithCutout(
          imageDirectory,
          req.file!.buffer,
          webp,
          ({ originalKey, cutoutKey }) => {
            if (signal.aborted) throw abortedError
            return transaction(db, () => {
              if (tagIds && !tagStore.tagsExist(tagIds)) throw tagUnavailable
              const resolvedNewIds = newTags.length > 0
                ? tagStore.resolveOrCreateTags(LOCAL_WARDROBE_ID, newTags)
                : []
              const finalTagIds = [...new Set([...(tagIds ?? []), ...resolvedNewIds])]
              if (finalTagIds.length > MAX_ENTITY_TAGS) throw tooManyTags
              const created = insertItem.get(
                id,
                LOCAL_WARDROBE_ID,
                category,
                originalKey,
                cutoutKey,
                Date.now(),
                imageSource,
                cachedProfile,
              )
              if (finalTagIds.length > 0) tagStore.setItemTags(id, finalTagIds)
              return created
            })
          },
          photoOptions,
        )
        // 数据库事务已提交：无论随后回写响应时连接是否断开，令牌与画像缓存都必须立即收敛。
        lease?.commit()
        aiService.deleteCachedProfile(LOCAL_WARDROBE_ID, req.file!.buffer)
        if (!res.writableEnded) {
          res.status(201).location(`/api/items/${id}`).json(itemResponse(item))
        }
      } catch (error) {
        if (error === abortedError || signal.aborted || res.writableEnded) return
        if (error === tooManyTags) {
          res.status(400).json({ error: 'too_many_tags' })
          return
        }
        if (error === tagUnavailable) {
          res.status(409).json({ error: 'tag_unavailable' })
          return
        }
        throw error
      } finally {
        lease?.release()
      }
    })
  })

  app.patch('/api/items/:id', (req, res) => {
    const { category, archived, tagIds } = req.body ?? {}
    if (category !== undefined && !isCategory(category)) {
      return res.status(400).json({ error: 'invalid_category' })
    }
    if (archived !== undefined && typeof archived !== 'boolean') {
      return res.status(400).json({ error: 'invalid_archived' })
    }
    if (tagIds !== undefined && !validTagIds(tagIds)) {
      return res.status(400).json({ error: 'invalid_tag_ids' })
    }
    if (category === undefined && archived === undefined && tagIds === undefined) {
      return res.status(400).json({ error: 'empty_patch' })
    }

    const id = req.params.id
    const result = transaction(db, () => {
      const existing = findItem.get(LOCAL_WARDROBE_ID, id) as ItemRow | undefined
      if (!existing) return { status: 404, error: 'item_not_found' } as const
      if (tagIds !== undefined && !tagStore.tagsExist(tagIds)) {
        return { status: 409, error: 'tag_unavailable' } as const
      }
      const next = (category === undefined && archived === undefined)
        ? existing
        : patchItem.get(category ?? null, archived === undefined ? null : Number(archived), LOCAL_WARDROBE_ID, id)
      if (tagIds !== undefined) tagStore.setItemTags(id, tagIds)
      return { item: itemResponse(next) } as const
    })
    if ('item' in result) return res.json(result.item)
    res.status(result.status).json({ error: result.error })
  })

  app.post('/api/items/:id/studio', async (req, res) => {
    const id = String(req.params.id)
    const current = findItem.get(LOCAL_WARDROBE_ID, id) as ItemRow | undefined
    if (!current) return res.status(404).json({ error: 'item_not_found' })
    if (!aiService.enabled) return res.status(503).json({ error: 'ai_unavailable' })
    if (!canGenerateStudio(current)) return res.status(409).json({ error: 'studio_unavailable' })

    const photoChanged = new Error('Photo changed during studio generation')
    const abortedError = new Error('Client disconnected before publish')

    await withClientDisconnect(res, async (signal) => {
      try {
        if (signal.aborted || res.writableEnded) return
        const jpeg = await readOriginalPhoto(join(imageDirectory, current.original_key))
        if (signal.aborted || res.writableEnded) return
        const webp = await aiService.generateStudioForItem(
          LOCAL_WARDROBE_ID,
          jpeg,
          current.category as Category,
          signal,
        )
        if (signal.aborted || res.writableEnded) return
        const item = await saveCutout(
          imageDirectory,
          webp,
          (cutoutKey) => {
            if (signal.aborted) throw abortedError
            const updated = applyStudioCutout.get(cutoutKey, LOCAL_WARDROBE_ID, id, current.original_key)
            if (!updated) throw photoChanged
            return updated
          },
          photoOptions,
        )
        if (signal.aborted || res.writableEnded) return
        res.json(itemResponse(item))
      } catch (error) {
        if (error === abortedError || signal.aborted || res.writableEnded) return
        if (error === photoChanged) {
          res.status(409).json({ error: 'photo_changed' })
          return
        }
        if (!respondAiError(error, res, signal)) throw error
      }
    })
  })

  app.put('/api/items/:id/photo', parseUpload, validatePhoto, async (req, res) => {
    const id = String(req.params.id)
    const current = findItem.get(LOCAL_WARDROBE_ID, id) as ItemRow | undefined
    if (!current) return res.status(404).json({ error: 'item_not_found' })

    const useStudio = aiService.enabled
    const photoChanged = new Error('Photo changed during cutout')
    const abortedError = new Error('Client disconnected before publish')

    await withClientDisconnect(res, async (signal) => {
      try {
        let webp: Buffer | undefined
        if (useStudio) {
          webp = await aiService.generateStudioForItem(
            LOCAL_WARDROBE_ID,
            req.file!.buffer,
            current.category as Category,
            signal,
          )
        } else {
          webp = await renderCutout(req.file!.buffer, res, signal)
          if (!webp) return
        }
        if (signal.aborted || res.writableEnded) return
        // Keep the old display photo until the new files are ready and still match this update.
        const item = await savePhotoWithCutout(
          imageDirectory,
          req.file!.buffer,
          webp,
          ({ originalKey, cutoutKey }) => {
            if (signal.aborted) throw abortedError
            const updated = replacePhoto.get(
              originalKey,
              cutoutKey,
              useStudio ? 'studio' : 'cutout',
              LOCAL_WARDROBE_ID,
              id,
              current.original_key,
            )
            if (!updated) throw photoChanged
            return updated
          },
          photoOptions,
        )
        if (signal.aborted || res.writableEnded) return
        res.json(itemResponse(item))
      } catch (error) {
        if (error === abortedError || signal.aborted || res.writableEnded) return
        if (error === photoChanged) {
          res.status(409).json({ error: 'photo_changed' })
          return
        }
        if (!respondAiError(error, res, signal)) throw error
      }
    })
  })

  app.post('/api/items/:id/cutout', (req, res) => {
    const item = findItem.get(LOCAL_WARDROBE_ID, req.params.id) as ItemRow | undefined
    if (!item) return res.status(404).json({ error: 'item_not_found' })
    if (!canRetryCutout(item)) return res.status(409).json({ error: 'cutout_unavailable' })
    if (item.cutout_status !== 'pending') cutouts.forceRetry(item.id)
    res.status(202).json(itemResponse(retryCutout.get(LOCAL_WARDROBE_ID, item.id)))
    cutouts.wake()
  })

  registerTags(app, db)
  registerOutfits(app, db, tagStore)

  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error)
      return
    }
    res.set('Cache-Control', 'no-store')
    res.removeHeader('ETag')
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE'
      res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'photo_too_large' : 'invalid_upload' })
      return
    }
    if (error.status === 404) {
      res.status(404).json({ error: 'photo_not_found' })
      return
    }
    if (error.status === 412) {
      res.status(412).json({ error: 'precondition_failed' })
      return
    }
    if (error.status === 400 || error.status === 413) {
      res.status(error.status).json({ error: 'invalid_request_body' })
      return
    }
    console.error(error)
    res.status(500).json({ error: 'internal_error' })
  }

  // 错误中间件放在路由之后，才能接到上传解析和路由处理抛出的异常。
  app.use(handleError)
  cutouts.wake()
  return Object.assign(app, {
    shutdown() {
      aiService.abortAll()
    },
  })
}
