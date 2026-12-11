import assert from 'node:assert/strict'
import { once } from 'node:events'
import { watch } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { createApp, type AppRuntimeOptions } from '../app.ts'
import { DB_FILENAME, LOCAL_WARDROBE_ID, openDatabase } from '../db.ts'
import { restore } from '../snapshots.ts'
import { AiError, parseAiConfig, type AiConfig } from './config.ts'
import { postprocessStudioPng } from './postprocess.ts'

async function makeRgbaPng(
  width: number,
  height: number,
  paint: (data: Uint8Array, width: number, height: number) => void,
): Promise<Buffer> {
  const data = new Uint8Array(width * height * 4)
  paint(data, width, height)
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
}

test('parseAiConfig 支持零门槛仅配 API Key，并在非法 provider 或 baseUrl 时启动快速失败', () => {
  assert.equal(parseAiConfig({}), null)
  assert.equal(parseAiConfig({ WEARLY_AI_API_KEY: '   ' }), null)
  // 未配 Key 时即使填了无关变量也平滑退化
  assert.equal(parseAiConfig({ WEARLY_AI_PROVIDER: 'invalid' }), null)

  const minimal = parseAiConfig({ WEARLY_AI_API_KEY: '  secret-key  ' })
  assert.deepEqual(minimal, {
    apiKey: 'secret-key',
    provider: 'ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    imageModel: 'doubao-seedream-5-5-261028',
    visionModel: 'doubao-seed-2-1-lite-260915',
  })

  const custom = parseAiConfig({
    WEARLY_AI_API_KEY: 'k',
    WEARLY_AI_PROVIDER: 'ark',
    WEARLY_AI_BASE_URL: 'http://127.0.0.1:9999/api/v3',
    WEARLY_AI_IMAGE_MODEL: 'custom-img',
    WEARLY_AI_VISION_MODEL: 'custom-vis',
  })
  assert.equal(custom?.baseUrl, 'http://127.0.0.1:9999/api/v3/')
  assert.equal(custom?.imageModel, 'custom-img')
  assert.equal(custom?.visionModel, 'custom-vis')

  assert.throws(() => parseAiConfig({ WEARLY_AI_API_KEY: 'k', WEARLY_AI_PROVIDER: 'openai' }), /WEARLY_AI_PROVIDER/)
  assert.throws(() => parseAiConfig({ WEARLY_AI_API_KEY: 'k', WEARLY_AI_BASE_URL: 'ftp://example.com' }), /WEARLY_AI_BASE_URL/)
  assert.throws(() => parseAiConfig({ WEARLY_AI_API_KEY: 'k', WEARLY_AI_BASE_URL: 'https://u:p@example.com/v3' }), /WEARLY_AI_BASE_URL/)
  assert.throws(() => parseAiConfig({ WEARLY_AI_API_KEY: 'k', WEARLY_AI_BASE_URL: 'https://example.com/v3#frag' }), /WEARLY_AI_BASE_URL/)
})

test('postprocessStudioPng 按 alpha>=16 紧裁剪、四周扩展 5% 留白、限长边 1280px 并输出合法透明 WebP', async () => {
  // 构造 400x300 画布：主体在 x=[100..299] (w=200), y=[50..149] (h=100)，四周放 alpha=15 噪点应被忽略
  const png = await makeRgbaPng(400, 300, (data, width) => {
    // 低透明度噪点（alpha=15 < 16）
    const noiseIdx = (10 * width + 10) * 4
    data[noiseIdx] = 255
    data[noiseIdx + 1] = 0
    data[noiseIdx + 2] = 0
    data[noiseIdx + 3] = 15

    // 真实不透明衣物矩形 200x100
    for (let y = 50; y < 150; y++) {
      for (let x = 100; x < 300; x++) {
        const idx = (y * width + x) * 4
        data[idx] = 210
        data[idx + 1] = 200
        data[idx + 2] = 185
        data[idx + 3] = 255
      }
    }
  })

  const webp = await postprocessStudioPng(png)
  assert.equal(webp.toString('ascii', 0, 4), 'RIFF')
  assert.equal(webp.toString('ascii', 8, 12), 'WEBP')
  assert.equal(webp.readUInt32LE(4), webp.length - 8)

  // cropW=200, cropH=100 => pad = round(0.05 * 200) = 10 => 输出 220x120（withoutEnlargement 不放大）
  const meta = await sharp(webp).metadata()
  assert.equal(meta.format, 'webp')
  assert.equal(meta.channels, 4)
  assert.equal(meta.width, 220)
  assert.equal(meta.height, 120)

  // 验证长边超过 1280px 时按比例缩放到 1280px 以内
  const largePng = await makeRgbaPng(1600, 800, (data, width) => {
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 1600; x++) {
        const idx = (y * width + x) * 4
        data[idx] = 80
        data[idx + 1] = 90
        data[idx + 2] = 100
        data[idx + 3] = 255
      }
    }
  })
  const largeWebp = await postprocessStudioPng(largePng)
  const largeMeta = await sharp(largeWebp).metadata()
  assert.equal(largeMeta.width, 1280)
  assert.ok((largeMeta.height ?? 0) <= 1280 && (largeMeta.height ?? 0) > 600)
})

test('postprocessStudioPng 拒绝无 Alpha、全透明或超体积输出并返回 ai_failed', async () => {
  // 无 Alpha 的 3 通道 PNG
  const rgbPng = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 200, b: 200 } },
  }).png().toBuffer()
  await assert.rejects(
    () => postprocessStudioPng(rgbPng),
    (error: unknown) => error instanceof AiError && error.code === 'ai_failed',
  )

  // 全透明（alpha=10 < 16）PNG
  const emptyPng = await makeRgbaPng(64, 64, (data) => {
    for (let i = 3; i < data.length; i += 4) data[i] = 10
  })
  await assert.rejects(
    () => postprocessStudioPng(emptyPng),
    (error: unknown) => error instanceof AiError && error.code === 'ai_failed',
  )

  // 超出体积上限
  const validPng = await makeRgbaPng(128, 128, (data) => {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (i * 13) & 255
      data[i + 1] = (i * 29) & 255
      data[i + 2] = (i * 47) & 255
      data[i + 3] = 255
    }
  })
  await assert.rejects(
    () => postprocessStudioPng(validPng, { maxBytes: 100 }),
    (error: unknown) => error instanceof AiError && error.code === 'ai_failed',
  )

  // 非 PNG 的真 4 通道透明 WebP（含半透明像素避免 sharp 裁掉 Alpha）必须被拒（协议严格限定透明 PNG）
  const translucentPng = await makeRgbaPng(64, 64, (data, width) => {
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) {
        const idx = (y * width + x) * 4
        data[idx] = 200
        data[idx + 1] = 180
        data[idx + 2] = 160
        data[idx + 3] = 128
      }
    }
  })
  const rgbaWebp = await sharp(translucentPng).webp({ lossless: true }).toBuffer()
  const webpMeta = await sharp(rgbaWebp).metadata()
  assert.equal(webpMeta.format, 'webp')
  assert.equal(webpMeta.channels, 4)
  assert.equal(webpMeta.hasAlpha, true)
  await assert.rejects(
    () => postprocessStudioPng(rgbaWebp),
    (error: unknown) => error instanceof AiError && error.code === 'ai_failed',
  )

  // 已中止的 AbortSignal 立即中断后处理
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(
    () => postprocessStudioPng(translucentPng, { signal: aborted.signal }),
    (error: unknown) => error instanceof Error && error.name === 'AbortError',
  )
})

const sampleJpeg = await readFile(new URL('../../test/photo.jpg', import.meta.url))
const sampleCutoutWebp = await readFile(new URL('../../seed/photos/o1.webp', import.meta.url))
const sampleStudioPng = await makeRgbaPng(240, 200, (data, width) => {
  for (let y = 30; y < 170; y++) {
    for (let x = 40; x < 200; x++) {
      const idx = (y * width + x) * 4
      data[idx] = 220
      data[idx + 1] = 210
      data[idx + 2] = 195
      data[idx + 3] = 255
    }
  }
})
const sampleStudioPngB64 = sampleStudioPng.toString('base64')

function variantJpeg(byteIndex: number): Buffer {
  const copy = Buffer.from(sampleJpeg)
  copy[byteIndex] ^= 1
  return copy
}

function photoForm(fields: Record<string, string> = {}, photo: Buffer = sampleJpeg): FormData {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  form.set('photo', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'photo.jpg')
  return form
}

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface FakeArkCall {
  path: string
  headers: IncomingMessage['headers']
  body: Record<string, unknown>
  res: ServerResponse
  aborted: Promise<void>
}

async function startFakeArk() {
  const studioQueue: FakeArkCall[] = []
  const visionQueue: FakeArkCall[] = []
  const studioWaiters: Array<(call: FakeArkCall) => void> = []
  const visionWaiters: Array<(call: FakeArkCall) => void> = []
  let autoStudio = false
  let autoVision = false
  let studioCalls = 0
  let visionCalls = 0

  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      const abortedDeferred = deferred()
      res.on('close', () => {
        if (!res.writableEnded) abortedDeferred.resolve()
      })
      const call: FakeArkCall = {
        path: req.url ?? '',
        headers: req.headers,
        body,
        res,
        aborted: abortedDeferred.promise,
      }
      if (call.path.endsWith('/images/generations')) {
        studioCalls += 1
        if (autoStudio) {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            data: [{ b64_json: sampleStudioPngB64 }],
          }))
          return
        }
        const waiter = studioWaiters.shift()
        if (waiter) waiter(call)
        else studioQueue.push(call)
        return
      }
      if (call.path.endsWith('/chat/completions')) {
        visionCalls += 1
        if (autoVision) {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  category: 'outer',
                  matchedExistingTags: [],
                  suggestedNewTags: ['风衣'],
                  profile: {
                    colors: ['卡其'],
                    material: '棉',
                    fit: '宽松',
                    season: ['autumn'],
                    style: ['通勤'],
                    summary: '卡其色风衣',
                  },
                }),
              },
            }],
          }))
          return
        }
        const waiter = visionWaiters.shift()
        if (waiter) waiter(call)
        else visionQueue.push(call)
        return
      }
      res.writeHead(404).end()
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}/api/v3/`

  return {
    baseUrl,
    config(): AiConfig {
      return {
        apiKey: 'test-ark-secret-key',
        provider: 'ark',
        baseUrl,
        imageModel: 'doubao-seedream-5-5-261028',
        visionModel: 'doubao-seed-2-1-lite-260915',
      }
    },
    setAutoStudio(enabled: boolean) {
      autoStudio = enabled
    },
    setAutoVision(enabled: boolean) {
      autoVision = enabled
    },
    nextStudio(timeoutMs = 5_000): Promise<FakeArkCall> {
      const existing = studioQueue.shift()
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve, reject) => {
        const onCall = (call: FakeArkCall) => {
          clearTimeout(timer)
          resolve(call)
        }
        const timer = setTimeout(() => {
          const idx = studioWaiters.indexOf(onCall)
          if (idx >= 0) studioWaiters.splice(idx, 1)
          reject(new Error(`Timed out waiting for FakeArk studio request (${timeoutMs}ms)`))
        }, timeoutMs)
        studioWaiters.push(onCall)
      })
    },
    nextVision(timeoutMs = 5_000): Promise<FakeArkCall> {
      const existing = visionQueue.shift()
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve, reject) => {
        const onCall = (call: FakeArkCall) => {
          clearTimeout(timer)
          resolve(call)
        }
        const timer = setTimeout(() => {
          const idx = visionWaiters.indexOf(onCall)
          if (idx >= 0) visionWaiters.splice(idx, 1)
          reject(new Error(`Timed out waiting for FakeArk vision request (${timeoutMs}ms)`))
        }, timeoutMs)
        visionWaiters.push(onCall)
      })
    },
    pendingStudioCount() {
      return studioQueue.length
    },
    studioCallCount() {
      return studioCalls
    },
    visionCallCount() {
      return visionCalls
    },
    respondStudio(call: FakeArkCall, b64 = sampleStudioPngB64) {
      call.res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        data: [{ b64_json: b64 }],
      }))
    },
    respondVision(call: FakeArkCall, payload: object) {
      call.res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }],
      }))
    },
    async close() {
      server.closeAllConnections()
      await server[Symbol.asyncDispose]()
    },
  }
}

interface FakeCutoutCall {
  body: Buffer
  res: ServerResponse
  aborted: Promise<void>
}

async function startFakeCutout() {
  const queue: FakeCutoutCall[] = []
  const waiters: Array<(call: FakeCutoutCall) => void> = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const abortedDeferred = deferred()
      res.on('close', () => {
        if (!res.writableEnded) abortedDeferred.resolve()
      })
      const call: FakeCutoutCall = {
        body: Buffer.concat(chunks),
        res,
        aborted: abortedDeferred.promise,
      }
      const waiter = waiters.shift()
      if (waiter) waiter(call)
      else queue.push(call)
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    url: new URL(`http://127.0.0.1:${address.port}/cutout`),
    next(timeoutMs = 5_000): Promise<FakeCutoutCall> {
      const existing = queue.shift()
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve, reject) => {
        const onCall = (call: FakeCutoutCall) => {
          clearTimeout(timer)
          resolve(call)
        }
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onCall)
          if (idx >= 0) waiters.splice(idx, 1)
          reject(new Error(`Timed out waiting for FakeCutout request (${timeoutMs}ms)`))
        }, timeoutMs)
        waiters.push(onCall)
      })
    },
    succeed(call: FakeCutoutCall, payload = sampleCutoutWebp) {
      call.res.writeHead(200, { 'Content-Type': 'image/webp' }).end(payload)
    },
    fail(call: FakeCutoutCall, status = 503) {
      call.res.writeHead(status).end()
    },
    async close() {
      server.closeAllConnections()
      await server[Symbol.asyncDispose]()
    },
  }
}

async function waitForDirMatch(
  dir: string,
  expectedSorted: string[],
  timeoutMs = 5_000,
): Promise<void> {
  const matches = async () => {
    const actual = (await readdir(dir)).sort()
    return actual.length === expectedSorted.length && actual.every((name, idx) => name === expectedSorted[idx])
  }
  if (await matches()) return
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (err?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      watcher.close()
      if (err) reject(err)
      else resolve()
    }
    const timer = setTimeout(() => {
      void readdir(dir).then(
        (actual) => finish(new Error(`Timed out waiting for directory match (${timeoutMs}ms): expected=${JSON.stringify(expectedSorted)} actual=${JSON.stringify(actual.sort())}`)),
        () => finish(new Error(`Timed out waiting for directory match (${timeoutMs}ms)`)),
      )
    }, timeoutMs)
    const watcher = watch(dir, () => {
      void matches().then((ok) => {
        if (ok) finish()
      }, finish)
    })
    watcher.on('error', finish)
    void matches().then((ok) => {
      if (ok) finish()
    }, finish)
  })
}

async function waitUntil<T>(
  check: () => Promise<T | undefined>,
  description: string,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value !== undefined) return value
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${description} (${timeoutMs}ms)`)
    }
    await new Promise((r) => setImmediate(r))
  }
}

async function createTestHarness(options: {
  cutoutUrl?: URL | null
  appOptions?: AppRuntimeOptions
  existingDbDir?: string
} = {}) {
  const root = options.existingDbDir ?? await mkdtemp(join(tmpdir(), 'wearly-ai-e2e-'))
  const photos = join(root, 'photos')
  await mkdir(photos, { recursive: true })
  const db = openDatabase(join(root, DB_FILENAME), 'test')
  db.prepare('INSERT OR IGNORE INTO wardrobes (id) VALUES (?)').run(LOCAL_WARDROBE_ID)
  const app = createApp(db, photos, null, options.cutoutUrl ?? null, null, options.appOptions)
  const server = app.listen(0, '127.0.0.1')
  let lastResClosed = deferred()
  server.on('request', (_req, res) => {
    const d = deferred()
    lastResClosed = d
    res.on('close', () => d.resolve())
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  return {
    root,
    photos,
    db,
    app,
    server,
    base,
    waitServerClose() {
      return lastResClosed.promise
    },
    async close(cleanup = !options.existingDbDir) {
      app.shutdown()
      server.closeAllConnections()
      if (server.listening) {
        await server[Symbol.asyncDispose]()
      }
      db.close()
      if (cleanup) await rm(root, { recursive: true, force: true })
    },
  }
}

function sendRawMultipart(
  baseUrl: string,
  path: string,
  method: 'POST' | 'PUT',
  jpeg: Buffer,
  extraFields: Record<string, string> = {},
) {
  const boundary = '----WearlyTestBoundary7MA4YWxkTrZu0gW'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(extraFields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
    ))
  }
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
  ))
  parts.push(jpeg)
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`))
  const payload = Buffer.concat(parts)
  const url = new URL(path, baseUrl)
  const req = httpRequest({
    hostname: url.hostname,
    port: url.port,
    path: url.pathname + url.search,
    method,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(payload.length),
    },
  })
  const closed = deferred()
  req.on('close', () => closed.resolve())
  req.on('error', () => { /* expected on client destroy */ })
  req.end(payload)
  return { req, closed: closed.promise }
}

test('设置接口遵守未配 Key、无行默认（棚拍关/识图开）与无本地 Cutout 独立切换的语义，且跨重启保留', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  const sharedDir = await mkdtemp(join(tmpdir(), 'wearly-settings-e2e-'))
  try {
    // 1. 未配置 AI Key：GET 返回 aiStudioDefault=false, aiRecognizeDefault=true 且不写库，PATCH 校验参数并报 409 ai_unavailable
    const h1 = await createTestHarness({ cutoutUrl: cutout.url, existingDbDir: sharedDir })
    try {
      const get1 = await fetch(`${h1.base}/api/settings`)
      assert.equal(get1.status, 200)
      assert.deepEqual(await get1.json(), {
        aiEnabled: false,
        aiProvider: null,
        aiStudioDefault: false,
        aiRecognizeDefault: true,
        cutoutEnabled: true,
      })
      assert.equal(h1.db.prepare('SELECT count(*) AS count FROM wardrobe_settings').get()?.count, 0)

      for (const badBody of [
        {},
        { aiStudioDefault: 'yes' },
        { aiRecognizeDefault: 1 },
        { aiStudioDefault: true, aiRecognizeDefault: 'no' },
      ]) {
        const badPatch = await fetch(`${h1.base}/api/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(badBody),
        })
        assert.equal(badPatch.status, 400)
        assert.deepEqual(await badPatch.json(), { error: 'invalid_settings' })
      }

      const unavailPatch = await fetch(`${h1.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiRecognizeDefault: false }),
      })
      assert.equal(unavailPatch.status, 409)
      assert.deepEqual(await unavailPatch.json(), { error: 'ai_unavailable' })
      assert.equal((await fetch(`${h1.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm() })).status, 503)
      assert.equal((await fetch(`${h1.base}/api/ai/recognize`, { method: 'POST', body: photoForm() })).status, 503)
    } finally {
      await h1.close(false)
    }

    // 2. 后续补配 AI Key 重启：无行默认 aiStudioDefault=false, aiRecognizeDefault=true，支持独立切换并持久化
    const h2 = await createTestHarness({
      cutoutUrl: cutout.url,
      existingDbDir: sharedDir,
      appOptions: { aiConfig: ark.config() },
    })
    try {
      assert.deepEqual(await (await fetch(`${h2.base}/api/settings`)).json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: false,
        aiRecognizeDefault: true,
        cutoutEnabled: true,
      })
      const studioOnRes = await fetch(`${h2.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiStudioDefault: true }),
      })
      assert.equal(studioOnRes.status, 200)
      assert.deepEqual(await studioOnRes.json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: true,
        aiRecognizeDefault: true,
        cutoutEnabled: true,
      })
      const recOffRes = await fetch(`${h2.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiRecognizeDefault: false }),
      })
      assert.equal(recOffRes.status, 200)
      assert.deepEqual(await recOffRes.json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: true,
        aiRecognizeDefault: false,
        cutoutEnabled: true,
      })
    } finally {
      await h2.close(false)
    }

    // 3. 仅配 AI Key、未配本地 Cutout：移除 409 cutout_unavailable 限制，两项开关自由切换且换照与轨道 B 独立可用
    const h3 = await createTestHarness({
      cutoutUrl: null,
      existingDbDir: sharedDir,
      appOptions: { aiConfig: ark.config() },
    })
    try {
      assert.deepEqual(await (await fetch(`${h3.base}/api/settings`)).json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: true,
        aiRecognizeDefault: false,
        cutoutEnabled: false,
      })
      const unlockRes = await fetch(`${h3.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiStudioDefault: false }),
      })
      assert.equal(unlockRes.status, 200)
      assert.deepEqual(await unlockRes.json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: false,
        aiRecognizeDefault: false,
        cutoutEnabled: false,
      })
      const bothRes = await fetch(`${h3.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiStudioDefault: true, aiRecognizeDefault: true }),
      })
      assert.equal(bothRes.status, 200)
      assert.deepEqual(await bothRes.json(), {
        aiEnabled: true,
        aiProvider: 'ark',
        aiStudioDefault: true,
        aiRecognizeDefault: true,
        cutoutEnabled: false,
      })

      ark.setAutoStudio(true)
      const preview = await fetch(`${h3.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm({ category: 'outer' }) })
      assert.equal(preview.status, 200)
      const token = preview.headers.get('x-wearly-studio-token')
      assert.ok(token)
      const created = await fetch(`${h3.base}/api/items`, {
        method: 'POST',
        body: photoForm({ category: 'outer', studioPreviewToken: token }),
      })
      assert.equal(created.status, 201)
      const item = await created.json() as { id: string; imageSource: string; canGenerateStudio: boolean; canRetryCutout: boolean }
      assert.equal(item.imageSource, 'studio')
      assert.equal(item.canGenerateStudio, true)
      assert.equal(item.canRetryCutout, false)

      const regen = await fetch(`${h3.base}/api/items/${item.id}/studio`, { method: 'POST' })
      assert.equal(regen.status, 200)

      // 即使关闭 aiStudioDefault，详情页 PUT /photo 仍一律按品类生成 Studio Shot
      await fetch(`${h3.base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiStudioDefault: false }),
      })
      const replaced = await fetch(`${h3.base}/api/items/${item.id}/photo`, { method: 'PUT', body: photoForm({}, variantJpeg(30)) })
      assert.equal(replaced.status, 200)
      assert.equal((await replaced.json()).imageSource, 'studio')
    } finally {
      await h3.close(false)
    }
  } finally {
    await ark.close()
    await cutout.close()
    await rm(sharedDir, { recursive: true, force: true })
  }
})

test('studio-preview 令牌复用、哈希校验、TTL 过期、double-submit inUse 锁、失败解锁重试与非 inUse LRU 淘汰', async () => {
  const ark = await startFakeArk()
  let now = 1_000_000
  let pauseNextSync: { hit: Deferred; release: Deferred } | null = null
  const h = await createTestHarness({
    appOptions: {
      aiConfig: ark.config(),
      now: () => now,
      studioPreviewTtlMs: 60_000,
      photoOptions: {
        async syncFile(handle) {
          await handle.sync()
          if (pauseNextSync) {
            const gate = pauseNextSync
            pauseNextSync = null
            gate.hit.resolve()
            await gate.release.promise
          }
        },
      },
    },
  })
  try {
    // 1. 生成预览：校验发送给 Ark 的 HTTP 请求体和 Authorization 头
    const previewReq = fetch(`${h.base}/api/ai/studio-preview`, {
      method: 'POST',
      body: photoForm({ category: 'top' }),
    })
    const arkCall = await ark.nextStudio()
    assert.equal(arkCall.headers.authorization, 'Bearer test-ark-secret-key')
    assert.equal(arkCall.body.background, 'transparent')
    assert.equal(arkCall.body.output_format, 'png')
    assert.equal(arkCall.body.watermark, false)
    assert.equal(arkCall.body.response_format, 'b64_json')
    assert.equal(arkCall.body.model, 'doubao-seedream-5-5-261028')
    assert.match(String(arkCall.body.prompt), /上衣/)
    ark.respondStudio(arkCall)
    const previewRes = await previewReq
    assert.equal(previewRes.status, 200)
    assert.equal(previewRes.headers.get('content-type'), 'image/webp')
    const token = previewRes.headers.get('x-wearly-studio-token')!
    assert.ok(token)
    const previewBytes = Buffer.from(await previewRes.arrayBuffer())
    assert.equal(previewBytes.toString('ascii', 0, 4), 'RIFF')

    // 2. sha256 不匹配 -> 409 studio_preview_expired，且绝不再次调用 Ark
    const wrongPhotoSave = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token }, variantJpeg(20)),
    })
    assert.equal(wrongPhotoSave.status, 409)
    assert.deepEqual(await wrongPhotoSave.json(), { error: 'studio_preview_expired' })
    assert.equal(ark.pendingStudioCount(), 0)

    // 3. 事务提交前失败（在 acquireStudioPreview 锁定 inUse 后、落盘期间删除标签触发事务内 409 tag_unavailable）
    // 必须清理刚写的文件并释放 inUse 锁，允许用同一令牌重试保存而不二次付费
    const tempTagRes = await fetch(`${h.base}/api/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '将删除标签' }),
    })
    const tempTag = await tempTagRes.json() as { id: string }
    const rollbackGate = { hit: deferred(), release: deferred() }
    pauseNextSync = rollbackGate
    const postAcquireFail = fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token, tagIds: JSON.stringify([tempTag.id]) }),
    })
    await rollbackGate.hit.promise
    // 此时 acquireStudioPreview 已将 token 置为 inUse=true
    const duringRollback = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token }),
    })
    assert.equal(duringRollback.status, 409)
    assert.deepEqual(await duringRollback.json(), { error: 'studio_preview_in_use' })
    // 删除标签后放行，事务内触发 tag_unavailable 并释放 inUse 锁
    assert.equal((await fetch(`${h.base}/api/tags/${tempTag.id}`, { method: 'DELETE' })).status, 204)
    rollbackGate.release.resolve()
    const badTagSave = await postAcquireFail
    assert.equal(badTagSave.status, 409)
    assert.deepEqual(await badTagSave.json(), { error: 'tag_unavailable' })
    assert.deepEqual(await readdir(h.photos), [])
    assert.equal(ark.pendingStudioCount(), 0)

    // 4. 并发 double-submit：首次保存停在 fsync 期间，第二次提交同一 token 返回 409 studio_preview_in_use
    // 同时再生成 16 个新预览，验证 inUse 槽位不会被 LRU 淘汰
    const gate = { hit: deferred(), release: deferred() }
    pauseNextSync = gate
    const firstSave = fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token }),
    })
    await gate.hit.promise

    const doubleSubmit = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token }),
    })
    assert.equal(doubleSubmit.status, 409)
    assert.deepEqual(await doubleSubmit.json(), { error: 'studio_preview_in_use' })

    // 填满并溢出 16 个非 inUse 预览槽位
    ark.setAutoStudio(true)
    const evictedTokens: string[] = []
    for (let i = 0; i < 16; i++) {
      const r = await fetch(`${h.base}/api/ai/studio-preview`, {
        method: 'POST',
        body: photoForm({}, variantJpeg(40 + i)),
      })
      assert.equal(r.status, 200)
      evictedTokens.push(r.headers.get('x-wearly-studio-token')!)
    }

    // 放行首次保存，成功提交并消耗 token
    gate.release.resolve()
    const firstRes = await firstSave
    assert.equal(firstRes.status, 201)
    const savedItem = await firstRes.json() as { id: string; cutoutUri: string; imageSource: string }
    assert.equal(savedItem.imageSource, 'studio')
    assert.deepEqual(Buffer.from(await (await fetch(`${h.base}${savedItem.cutoutUri}`)).arrayBuffer()), previewBytes)

    // 令牌已消耗 -> 再次提交 409 studio_preview_expired
    const reused = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: token }),
    })
    assert.equal(reused.status, 409)
    assert.deepEqual(await reused.json(), { error: 'studio_preview_expired' })

    // 最早的非 inUse 槽位已被淘汰 -> 409 studio_preview_expired
    const evictedUse = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: evictedTokens[0] }, variantJpeg(40)),
    })
    assert.equal(evictedUse.status, 409)
    assert.deepEqual(await evictedUse.json(), { error: 'studio_preview_expired' })

    // 5. TTL 过期 -> 409 studio_preview_expired
    now += 61_000
    const expiredUse = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: evictedTokens[15] }, variantJpeg(55)),
    })
    assert.equal(expiredUse.status, 409)
    assert.deepEqual(await expiredUse.json(), { error: 'studio_preview_expired' })
  } finally {
    await h.close()
    await ark.close()
  }
})

test('Studio(2) 与 Vision(4) 独立并发信号量互不饥饿，超限分别返回 503 ai_busy 与 Retry-After', async () => {
  const ark = await startFakeArk()
  const h = await createTestHarness({ appOptions: { aiConfig: ark.config() } })
  try {
    // 占满 2 个 Studio 并发槽
    const s1 = fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm() })
    const s2 = fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm({}, variantJpeg(10)) })
    const sc1 = await ark.nextStudio()
    const sc2 = await ark.nextStudio()

    // 第 3 个 Studio 请求立即被拒 503 ai_busy + Retry-After: 2
    const s3 = await fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm({}, variantJpeg(11)) })
    assert.equal(s3.status, 503)
    assert.equal(s3.headers.get('retry-after'), '2')
    assert.deepEqual(await s3.json(), { error: 'ai_busy' })

    // 同时 4 个 Vision 请求仍能并发进入
    const vReqs = [0, 1, 2, 3].map((i) =>
      fetch(`${h.base}/api/ai/recognize`, { method: 'POST', body: photoForm({}, variantJpeg(20 + i)) }),
    )
    const vCalls = await Promise.all([ark.nextVision(), ark.nextVision(), ark.nextVision(), ark.nextVision()])

    // 第 5 个 Vision 请求立即被拒 503 ai_busy + Retry-After: 1
    const v5 = await fetch(`${h.base}/api/ai/recognize`, { method: 'POST', body: photoForm({}, variantJpeg(30)) })
    assert.equal(v5.status, 503)
    assert.equal(v5.headers.get('retry-after'), '1')
    assert.deepEqual(await v5.json(), { error: 'ai_busy' })

    // 放行全部挂起请求
    ark.respondStudio(sc1)
    ark.respondStudio(sc2)
    for (const vc of vCalls) {
      ark.respondVision(vc, {
        category: 'top',
        matchedExistingTags: [],
        suggestedNewTags: [],
        profile: { colors: ['白'], material: '棉', fit: '合身', season: ['summer'], style: ['日常'], summary: '白T' },
      })
    }
    const results = await Promise.all([s1, s2, ...vReqs])
    for (const r of results) assert.equal(r.status, 200)
  } finally {
    await h.close()
    await ark.close()
  }
})

test('recognize 匹配已有标签、name_norm 提升、3 标签上限、ai_profile 静默入库且不对前端暴露，POST /api/items 原子建标签并执行 30 上限与回滚', async () => {
  const ark = await startFakeArk()
  const h = await createTestHarness({ appOptions: { aiConfig: ark.config() } })
  try {
    const createTag = async (name: string) => {
      const r = await fetch(`${h.base}/api/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      assert.equal(r.status, 201)
      return await r.json() as { id: string; name: string }
    }
    const tagCommute = await createTag('通勤')
    const tagCasual = await createTag('Casual')

    // 1. 识图：幻觉标签被丢弃、suggestedNewTags 中命中 name_norm('casual') 的词被提升进 matchedTagIds，新词去重并截断为 3 个
    const recReq = fetch(`${h.base}/api/ai/recognize`, { method: 'POST', body: photoForm() })
    const vc = await ark.nextVision()
    assert.deepEqual(vc.body.thinking, { type: 'disabled' })
    ark.respondVision(vc, {
      category: 'outer',
      matchedExistingTags: ['通勤', '不存在的标签'],
      suggestedNewTags: ['  CASUAL ', '法式', '法式', '叠穿', '极简', '第四个应截断'],
      profile: {
        colors: ['米白色', '浅卡其'],
        material: '棉麻混纺',
        fit: '宽松收腰',
        season: ['spring', 'autumn', 'invalid-season'],
        style: ['通勤', '极简'],
        summary: '米白色棉麻双排扣收腰风衣',
      },
    })
    const recRes = await recReq
    assert.equal(recRes.status, 200)
    const recJson = await recRes.json() as Record<string, unknown>
    assert.deepEqual(recJson, {
      category: 'outer',
      matchedTagIds: [tagCommute.id, tagCasual.id],
      suggestedNewTags: ['法式', '叠穿', '极简'],
    })
    assert.equal('aiProfile' in recJson, false)
    assert.equal('ai_profile' in recJson, false)

    // 2. 走 Studio 保存并附带 newTagNames（含已有标签去重 + 新标签原子创建）
    ark.setAutoStudio(true)
    const previewRes = await fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm() })
    const token = previewRes.headers.get('x-wearly-studio-token')!
    const createdRes = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({
        category: 'outer',
        studioPreviewToken: token,
        tagIds: JSON.stringify([tagCommute.id]),
        newTagNames: JSON.stringify(['通勤', '  法式 ', '叠穿']),
      }),
    })
    assert.equal(createdRes.status, 201)
    const createdItem = await createdRes.json() as { id: string; tagIds: string[]; [key: string]: unknown }
    assert.equal(createdItem.tagIds.length, 3) // 通勤(合并去重) + 法式 + 叠穿
    assert.equal('aiProfile' in createdItem, false)
    assert.equal('ai_profile' in createdItem, false)

    // GET /api/items 列表也不暴露 ai_profile
    const list = await (await fetch(`${h.base}/api/items`)).json() as Array<Record<string, unknown>>
    assert.equal('aiProfile' in list[0], false)
    assert.equal('ai_profile' in list[0], false)

    // 但数据库里已持久化清洗后的 ai_profile
    const storedProfile = h.db.prepare('SELECT ai_profile FROM items WHERE id = ?').get(createdItem.id) as { ai_profile: string }
    assert.deepEqual(JSON.parse(storedProfile.ai_profile), {
      colors: ['米白色', '浅卡其'],
      material: '棉麻混纺',
      fit: '宽松收腰',
      season: ['spring', 'autumn'],
      style: ['通勤', '极简'],
      summary: '米白色棉麻双排扣收腰风衣',
    })

    // 3. 合并超过 30 个标签 -> 400 too_many_tags，且事务完整回滚不残留新标签和磁盘文件
    const existing29: string[] = []
    for (let i = 0; i < 29; i++) existing29.push((await createTag(`T${i}`)).id)
    const tagsBefore = h.db.prepare('SELECT count(*) AS count FROM tags').get()?.count
    const filesBefore = (await readdir(h.photos)).sort()
    const p2 = await fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm({}, variantJpeg(60)) })
    const token2 = p2.headers.get('x-wearly-studio-token')!
    const overLimit = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({
        category: 'top',
        studioPreviewToken: token2,
        tagIds: JSON.stringify(existing29),
        newTagNames: JSON.stringify(['超限新词A', '超限新词B']),
      }, variantJpeg(60)),
    })
    assert.equal(overLimit.status, 400)
    assert.deepEqual(await overLimit.json(), { error: 'too_many_tags' })
    assert.equal(h.db.prepare('SELECT count(*) AS count FROM tags').get()?.count, tagsBefore)
    assert.deepEqual((await readdir(h.photos)).sort(), filesBefore)
  } finally {
    await h.close()
    await ark.close()
  }
})

test('详情页生成棚拍图失败保旧图、并发换照 409 清理孤儿、与本地 pending 队列互防覆盖、本地重跑仅成功时切回 cutout', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  const h = await createTestHarness({ cutoutUrl: cutout.url, appOptions: { aiConfig: ark.config() } })
  try {
    // 1. 先用本地抠图创建单品
    const createReq = fetch(`${h.base}/api/items`, { method: 'POST', body: photoForm({ category: 'top' }) })
    cutout.succeed(await cutout.next())
    const item = await (await createReq).json() as {
      id: string; originalUri: string; cutoutUri: string; imageSource: string; canGenerateStudio: boolean
    }
    assert.equal(item.imageSource, 'cutout')
    assert.equal(item.canGenerateStudio, true)

    // 2. 详情页生成棚拍图失败 -> 保留旧 cutoutUri 和 imageSource='cutout'，无孤儿文件
    const filesBeforeFail = (await readdir(h.photos)).sort()
    const failStudio = fetch(`${h.base}/api/items/${item.id}/studio`, { method: 'POST' })
    const failCall = await ark.nextStudio()
    failCall.res.writeHead(500).end('boom')
    assert.equal((await failStudio).status, 502)
    const afterFail = await (await fetch(`${h.base}/api/items/${item.id}`)).json() as typeof item
    assert.equal(afterFail.cutoutUri, item.cutoutUri)
    assert.equal(afterFail.imageSource, 'cutout')
    assert.deepEqual((await readdir(h.photos)).sort(), filesBeforeFail)

    // 3. 本地 cutout_status='pending' 期间点击棚拍生成：棚拍先完成并置 done + studio；随后旧本地抠图完成时必须被拒并清理多余 .webp
    const retryRes = await fetch(`${h.base}/api/items/${item.id}/cutout`, { method: 'POST' })
    assert.equal(retryRes.status, 202)
    const staleLocalCall = await cutout.next()

    const studioWinReq = fetch(`${h.base}/api/items/${item.id}/studio`, { method: 'POST' })
    const studioWinCall = await ark.nextStudio()
    assert.match(String(studioWinCall.body.prompt), /上衣/)
    ark.respondStudio(studioWinCall)
    const studioWin = await (await studioWinReq).json() as typeof item
    assert.equal(studioWin.imageSource, 'studio')
    assert.notEqual(studioWin.cutoutUri, item.cutoutUri)

    // 插入哨兵 pending 单品确保旧 local cutout 的清理已完成
    const sentinelJpeg = variantJpeg(70)
    await writeFile(join(h.photos, 'sentinel.jpg'), sentinelJpeg)
    h.db.prepare(`
      INSERT INTO items (id, wardrobe_id, category, original_key, created_at, cutout_status)
      VALUES ('sentinel', ?, 'top', 'sentinel.jpg', 9999999999999, 'pending')
    `).run(LOCAL_WARDROBE_ID)
    const filesAfterStudio = (await readdir(h.photos)).sort()
    cutout.succeed(staleLocalCall)
    const sentinelCall = await cutout.next()
    assert.deepEqual(sentinelCall.body, sentinelJpeg)
    const afterStale = await (await fetch(`${h.base}/api/items/${item.id}`)).json() as typeof item
    assert.equal(afterStale.imageSource, 'studio')
    assert.equal(afterStale.cutoutUri, studioWin.cutoutUri)
    assert.deepEqual((await readdir(h.photos)).sort(), filesAfterStudio)
    cutout.succeed(sentinelCall)

    // 4. 在 studio 单品上重跑本地抠图：失败时 image_source 保持 'studio'；成功时翻回 'cutout'
    const retryFail = await fetch(`${h.base}/api/items/${item.id}/cutout`, { method: 'POST' })
    assert.equal(retryFail.status, 202)
    cutout.fail(await cutout.next(), 503)
    const retryFailDone = await waitUntil(async () => {
      const cur = await (await fetch(`${h.base}/api/items/${item.id}`)).json() as { cutoutStatus: string; imageSource: string }
      return cur.cutoutStatus === 'failed' ? cur : undefined
    }, 'item cutout retry failed')
    assert.equal(retryFailDone.imageSource, 'studio')

    const retryOk = await fetch(`${h.base}/api/items/${item.id}/cutout`, { method: 'POST' })
    assert.equal(retryOk.status, 202)
    cutout.succeed(await cutout.next())
    const retryOkDone = await waitUntil(async () => {
      const cur = await (await fetch(`${h.base}/api/items/${item.id}`)).json() as { cutoutStatus: string; imageSource: string }
      return cur.cutoutStatus === 'done' ? cur : undefined
    }, 'item cutout retry done')
    assert.equal(retryOkDone.imageSource, 'cutout')

    // 5. 并发 409 photo_changed：详情页棚拍进行中，完成换照（走默认棚拍且清空 ai_profile）；随后旧棚拍完成 -> 409 并清理孤儿 .webp
    h.db.prepare("UPDATE items SET ai_profile = '{\"summary\":\"old\"}' WHERE id = ?").run(item.id)
    const slowStudio = fetch(`${h.base}/api/items/${item.id}/studio`, { method: 'POST' })
    const slowStudioCall = await ark.nextStudio()

    const replaceReq = fetch(`${h.base}/api/items/${item.id}/photo`, { method: 'PUT', body: photoForm({}, variantJpeg(80)) })
    const replaceCall = await ark.nextStudio()
    ark.respondStudio(replaceCall)
    const replacedRes = await replaceReq
    assert.equal(replacedRes.status, 200)
    const replaced = await replacedRes.json() as typeof item
    assert.equal(replaced.imageSource, 'studio')
    assert.equal(
      (h.db.prepare('SELECT ai_profile FROM items WHERE id = ?').get(item.id) as { ai_profile: string | null }).ai_profile,
      null,
    )

    const filesBeforeConflict = (await readdir(h.photos)).sort()
    ark.respondStudio(slowStudioCall)
    const conflictRes = await slowStudio
    assert.equal(conflictRes.status, 409)
    assert.deepEqual(await conflictRes.json(), { error: 'photo_changed' })
    assert.deepEqual((await readdir(h.photos)).sort(), filesBeforeConflict)

    // 6. 关闭 aiStudioDefault 后，配置 AI Key 时 PUT /photo 仍一律按单品已有品类生成 Studio Shot
    await fetch(`${h.base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiStudioDefault: false }),
    })
    const studioReplaceReq = fetch(`${h.base}/api/items/${item.id}/photo`, { method: 'PUT', body: photoForm({}, variantJpeg(81)) })
    const studioReplaceCall = await ark.nextStudio()
    assert.match(String(studioReplaceCall.body.prompt), /上衣/)
    ark.respondStudio(studioReplaceCall)
    const studioReplaced = await (await studioReplaceReq).json() as typeof item
    assert.equal(studioReplaced.imageSource, 'studio')

    // 未配置 AI Key 时，PUT /photo 走本地抠图且 imageSource='cutout'
    const noAi = await createTestHarness({ cutoutUrl: cutout.url, existingDbDir: h.root })
    try {
      const localReplaceReq = fetch(`${noAi.base}/api/items/${item.id}/photo`, { method: 'PUT', body: photoForm({}, variantJpeg(82)) })
      cutout.succeed(await cutout.next())
      const localReplaced = await (await localReplaceReq).json() as typeof item
      assert.equal(localReplaced.imageSource, 'cutout')
    } finally {
      await noAi.close(false)
    }

    // 7. 演示 .webp 单品与归档单品 canGenerateStudio=false 且 /studio 返回 409 studio_unavailable
    await writeFile(join(h.photos, 'demo.webp'), sampleCutoutWebp)
    h.db.prepare(`
      INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, created_at, cutout_status)
      VALUES ('demo-item', ?, 'top', 'demo.webp', 'demo.webp', 1, 'done')
    `).run(LOCAL_WARDROBE_ID)
    const demoItem = await (await fetch(`${h.base}/api/items/demo-item`)).json() as { canGenerateStudio: boolean }
    assert.equal(demoItem.canGenerateStudio, false)
    assert.equal((await fetch(`${h.base}/api/items/demo-item/studio`, { method: 'POST' })).status, 409)

    await fetch(`${h.base}/api/items/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    })
    const archivedItem = await (await fetch(`${h.base}/api/items/${item.id}`)).json() as { canGenerateStudio: boolean }
    assert.equal(archivedItem.canGenerateStudio, false)
    assert.equal((await fetch(`${h.base}/api/items/${item.id}/studio`, { method: 'POST' })).status, 409)
  } finally {
    await h.close()
    await ark.close()
    await cutout.close()
  }
})

test('客户端断连立即取消并释放并发槽、区分 504 ai_timeout，并在 fsync 期间断连零幽灵写入与零孤儿文件', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  let pauseNextSync: { hit: Deferred; release: Deferred } | null = null
  try {
    const h = await createTestHarness({
      cutoutUrl: cutout.url,
      appOptions: {
        aiConfig: ark.config(),
        studioTimeoutMs: 120,
        visionTimeoutMs: 120,
        photoOptions: {
          async syncFile(handle) {
            await handle.sync()
            if (pauseNextSync) {
              const gate = pauseNextSync
              pauseNextSync = null
              gate.hit.resolve()
              await gate.release.promise
            }
          },
        },
      },
    })
    try {
      // 1. 超时返回 504 ai_timeout（不与客户端断连混淆）
      const timeoutPreview = fetch(`${h.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm() })
      await ark.nextStudio()
      const timeoutRes = await timeoutPreview
      assert.equal(timeoutRes.status, 504)
      assert.deepEqual(await timeoutRes.json(), { error: 'ai_timeout' })

      const timeoutVision = fetch(`${h.base}/api/ai/recognize`, { method: 'POST', body: photoForm() })
      await ark.nextVision()
      const timeoutVisRes = await timeoutVision
      assert.equal(timeoutVisRes.status, 504)
      assert.deepEqual(await timeoutVisRes.json(), { error: 'ai_timeout' })
    } finally {
      await h.close()
    }

    // 重新拉起一个长超时实例测客户端断连（含上游中段与 fsync 窗口）
    const h2 = await createTestHarness({
      cutoutUrl: cutout.url,
      appOptions: {
        aiConfig: ark.config(),
        studioTimeoutMs: 30_000,
        visionTimeoutMs: 30_000,
        photoOptions: {
          async syncFile(handle) {
            await handle.sync()
            if (pauseNextSync) {
              const gate = pauseNextSync
              pauseNextSync = null
              gate.hit.resolve()
              await gate.release.promise
            }
          },
        },
      },
    })
    try {
      // 2. 占满 2 个 studio-preview 槽位后主动断连其中一个 -> 上游立刻收到 abort 且立刻释放并发槽，第 3 个请求不再 503
      const raw1 = sendRawMultipart(h2.base, '/api/ai/studio-preview', 'POST', sampleJpeg)
      const raw2 = sendRawMultipart(h2.base, '/api/ai/studio-preview', 'POST', variantJpeg(12))
      const call1 = await ark.nextStudio()
      const call2 = await ark.nextStudio()

      raw1.req.destroy()
      await Promise.all([raw1.closed, call1.aborted])

      // 槽位应已立刻释放，新请求可以直接到达 Ark（不再返回 503）
      const p3 = fetch(`${h2.base}/api/ai/studio-preview`, { method: 'POST', body: photoForm({}, variantJpeg(13)) })
      const call3 = await ark.nextStudio()
      ark.respondStudio(call3)
      const p3Res = await p3
      assert.equal(p3Res.status, 200)
      raw2.req.destroy()
      await Promise.all([raw2.closed, call2.aborted])

      // 创建基准单品用于测详情页 /studio 和 PUT /photo 的 fsync 断连与本地换照断连
      const baseToken = p3Res.headers.get('x-wearly-studio-token')!
      const baseItem = await (await fetch(`${h2.base}/api/items`, {
        method: 'POST',
        body: photoForm({ category: 'outer', studioPreviewToken: baseToken }, variantJpeg(13)),
      })).json() as { id: string; originalUri: string; cutoutUri: string; imageSource: string }
      const filesBaseline = (await readdir(h2.photos)).sort()

      // 3. POST /api/items/:id/studio 在 fsync 期间客户端断连 -> 零幽灵写入、零孤儿文件
      const studioGate = { hit: deferred(), release: deferred() }
      pauseNextSync = studioGate
      const rawStudio = httpRequest(new URL(`/api/items/${baseItem.id}/studio`, h2.base), { method: 'POST' })
      const rawStudioClosed = deferred()
      rawStudio.on('close', () => rawStudioClosed.resolve())
      rawStudio.on('error', () => {})
      rawStudio.end()
      const sc = await ark.nextStudio()
      const studioServerClose = h2.waitServerClose()
      ark.respondStudio(sc)
      await studioGate.hit.promise
      rawStudio.destroy()
      await Promise.all([rawStudioClosed.promise, studioServerClose])
      const studioCleaned = waitForDirMatch(h2.photos, filesBaseline)
      studioGate.release.resolve()
      await studioCleaned

      const afterStudioAbort = await (await fetch(`${h2.base}/api/items/${baseItem.id}`)).json() as typeof baseItem
      assert.equal(afterStudioAbort.cutoutUri, baseItem.cutoutUri)
      assert.deepEqual((await readdir(h2.photos)).sort(), filesBaseline)

      // 4. PUT /api/items/:id/photo（Studio 分支）在 fsync 期间断连 -> 零幽灵写入、零孤儿文件
      const replaceGate = { hit: deferred(), release: deferred() }
      pauseNextSync = replaceGate
      const rawReplace = sendRawMultipart(h2.base, `/api/items/${baseItem.id}/photo`, 'PUT', variantJpeg(14))
      const rc = await ark.nextStudio()
      const replaceServerClose = h2.waitServerClose()
      ark.respondStudio(rc)
      await replaceGate.hit.promise
      rawReplace.req.destroy()
      await Promise.all([rawReplace.closed, replaceServerClose])
      const replaceCleaned = waitForDirMatch(h2.photos, filesBaseline)
      replaceGate.release.resolve()
      await replaceCleaned

      const afterReplaceAbort = await (await fetch(`${h2.base}/api/items/${baseItem.id}`)).json() as typeof baseItem
      assert.equal(afterReplaceAbort.originalUri, baseItem.originalUri)
      assert.equal(afterReplaceAbort.cutoutUri, baseItem.cutoutUri)
      assert.deepEqual((await readdir(h2.photos)).sort(), filesBaseline)

      // 5. 服务端 shutdown (SIGTERM) 立即中止在途 AI 请求并向客户端返回 503，使 server.close() 快速排空
      const inflightShutdown = fetch(`${h2.base}/api/ai/studio-preview`, {
        method: 'POST',
        body: photoForm({}, variantJpeg(16)),
      })
      const shutdownCall = await ark.nextStudio()
      h2.app.shutdown()
      h2.server.closeIdleConnections()
      const serverClosed = new Promise<void>((resolve, reject) => {
        h2.server.close((error) => (error ? reject(error) : resolve()))
      })
      const [shutdownRes] = await Promise.all([inflightShutdown, shutdownCall.aborted, serverClosed])
      assert.equal(shutdownRes.status, 503)
      assert.deepEqual(await shutdownRes.json(), { error: 'ai_unavailable' })
    } finally {
      await h2.close()
    }

    // 6. 未配置 AI Key 时，PUT /api/items/:id/photo（本地 Cutout 分支）在抠图中途断连 -> 立即取消上游且不写库/落盘
    const hLocal = await createTestHarness({ cutoutUrl: cutout.url })
    try {
      const createLocal = fetch(`${hLocal.base}/api/items`, { method: 'POST', body: photoForm({ category: 'top' }, variantJpeg(17)) })
      cutout.succeed(await cutout.next())
      const localItem = await (await createLocal).json() as { id: string; originalUri: string; cutoutUri: string }
      const localBaseline = (await readdir(hLocal.photos)).sort()

      const rawLocalReplace = sendRawMultipart(hLocal.base, `/api/items/${localItem.id}/photo`, 'PUT', variantJpeg(15))
      const localCall = await cutout.next()
      rawLocalReplace.req.destroy()
      await Promise.all([rawLocalReplace.closed, localCall.aborted])
      const afterLocalAbort = await (await fetch(`${hLocal.base}/api/items/${localItem.id}`)).json() as typeof localItem
      assert.equal(afterLocalAbort.originalUri, localItem.originalUri)
      assert.deepEqual((await readdir(hLocal.photos)).sort(), localBaseline)
    } finally {
      await hLocal.close()
    }
  } finally {
    pauseNextSync?.release.resolve()
    await ark.close()
    await cutout.close()
  }
})

test('POST /api/items 写盘断连回滚单品/标签/文件并释放令牌，本地分支与换照 fsync 断连也零残留', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  ark.setAutoStudio(true)
  ark.setAutoVision(true)
  let pauseNextSync: { hit: Deferred; release: Deferred } | null = null
  const activeSyncGates: Array<{ release: Deferred }> = []
  const h = await createTestHarness({
    cutoutUrl: cutout.url,
    appOptions: {
      aiConfig: ark.config(),
      photoOptions: {
        async syncFile(handle) {
          await handle.sync()
          if (pauseNextSync) {
            const gate = pauseNextSync
            pauseNextSync = null
            activeSyncGates.push(gate)
            gate.hit.resolve()
            await gate.release.promise
          }
        },
      },
    },
  })
  let hClosed = false
  let hLocal: Awaited<ReturnType<typeof createTestHarness>> | null = null
  try {
    // 1. 棚拍令牌 + newTagNames 在首次 fsync 期间断连 -> 零单品、零新标签、零残留文件、令牌解锁可重试
    const jpeg1 = variantJpeg(31)
    const previewRes = await fetch(`${h.base}/api/ai/studio-preview`, {
      method: 'POST',
      body: photoForm({}, jpeg1),
    })
    assert.equal(previewRes.status, 200)
    const token = previewRes.headers.get('x-wearly-studio-token')!
    assert.ok(token)

    const recRes = await fetch(`${h.base}/api/ai/recognize`, {
      method: 'POST',
      body: photoForm({}, jpeg1),
    })
    assert.equal(recRes.status, 200)

    const saveGate = { hit: deferred(), release: deferred() }
    pauseNextSync = saveGate
    const rawSave = sendRawMultipart(h.base, '/api/items', 'POST', jpeg1, {
      category: 'outer',
      studioPreviewToken: token,
      newTagNames: JSON.stringify(['断连未建标签']),
    })
    const serverClosed = h.waitServerClose()
    await saveGate.hit.promise
    rawSave.req.destroy()
    await Promise.all([rawSave.closed, serverClosed])
    const cleaned = waitForDirMatch(h.photos, [])
    saveGate.release.resolve()
    await cleaned

    assert.equal((h.db.prepare('SELECT count(*) AS c FROM items').get() as { c: number }).c, 0)
    assert.equal((h.db.prepare('SELECT count(*) AS c FROM tags').get() as { c: number }).c, 0)
    assert.deepEqual(await readdir(h.photos), [])

    // 同一令牌必须已被解锁，重试可正常 201 入库且仍关联缓存的 ai_profile
    const retrySave = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm(
        { category: 'outer', studioPreviewToken: token, newTagNames: JSON.stringify(['断连未建标签']) },
        jpeg1,
      ),
    })
    assert.equal(retrySave.status, 201)
    const saved = await retrySave.json() as { id: string; imageSource: string; tagIds: string[] }
    assert.equal(saved.imageSource, 'studio')
    assert.equal(saved.tagIds.length, 1)
    const profileRow = h.db.prepare('SELECT ai_profile FROM items WHERE id = ?').get(saved.id) as {
      ai_profile: string | null
    }
    assert.ok(profileRow.ai_profile)

    const filesAfterFirst = (await readdir(h.photos)).sort()

    // 2. POST /api/items 本地抠图分支在 fsync 期间断连 -> 零新增单品、零孤儿文件
    const localSaveGate = { hit: deferred(), release: deferred() }
    pauseNextSync = localSaveGate
    const rawLocalSave = sendRawMultipart(h.base, '/api/items', 'POST', variantJpeg(32), {
      category: 'top',
    })
    const localCall = await cutout.next()
    const localServerClosed = h.waitServerClose()
    cutout.succeed(localCall)
    await localSaveGate.hit.promise
    rawLocalSave.req.destroy()
    await Promise.all([rawLocalSave.closed, localServerClosed])
    const localCleaned = waitForDirMatch(h.photos, filesAfterFirst)
    localSaveGate.release.resolve()
    await localCleaned

    assert.equal((h.db.prepare('SELECT count(*) AS c FROM items').get() as { c: number }).c, 1)
    assert.deepEqual((await readdir(h.photos)).sort(), filesAfterFirst)

    // 3. 未配置 AI Key 时，PUT /api/items/:id/photo 本地抠图分支在 fsync 期间断连 -> 零数据库变更、零孤儿文件
    await h.close(false)
    hClosed = true
    hLocal = await createTestHarness({
      cutoutUrl: cutout.url,
      existingDbDir: h.root,
      appOptions: {
        photoOptions: {
          async syncFile(handle) {
            await handle.sync()
            if (pauseNextSync) {
              const gate = pauseNextSync
              pauseNextSync = null
              activeSyncGates.push(gate)
              gate.hit.resolve()
              await gate.release.promise
            }
          },
        },
      },
    })
    const beforeItem = await (await fetch(`${hLocal.base}/api/items/${saved.id}`)).json() as {
      originalUri: string
      cutoutUri: string
    }
    const replaceGate = { hit: deferred(), release: deferred() }
    pauseNextSync = replaceGate
    const rawLocalReplace = sendRawMultipart(hLocal.base, `/api/items/${saved.id}/photo`, 'PUT', variantJpeg(33))
    const replaceCutoutCall = await cutout.next()
    const replaceServerClosed = hLocal.waitServerClose()
    cutout.succeed(replaceCutoutCall)
    await replaceGate.hit.promise
    rawLocalReplace.req.destroy()
    await Promise.all([rawLocalReplace.closed, replaceServerClosed])
    const replaceCleaned = waitForDirMatch(hLocal.photos, filesAfterFirst)
    replaceGate.release.resolve()
    await replaceCleaned

    const afterItem = await (await fetch(`${hLocal.base}/api/items/${saved.id}`)).json() as typeof beforeItem
    assert.equal(afterItem.originalUri, beforeItem.originalUri)
    assert.equal(afterItem.cutoutUri, beforeItem.cutoutUri)
    assert.deepEqual((await readdir(hLocal.photos)).sort(), filesAfterFirst)
  } finally {
    pauseNextSync?.release.resolve()
    for (const gate of activeSyncGates) gate.release.resolve()
    if (hLocal) await hLocal.close(false)
    if (!hClosed) await h.close(false)
    await rm(h.root, { recursive: true, force: true })
    await ark.close()
    await cutout.close()
  }
})

test('旧本地去背景任务无论失败还是成功，均不会覆盖或终结用户刚发起的新重试', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  ark.setAutoStudio(true)
  const h = await createTestHarness({
    cutoutUrl: cutout.url,
    appOptions: { aiConfig: ark.config() },
  })
  try {
    // 构造两份内容可区分的合法透明 WebP，用于验证旧成功不会被发布
    const staleWebp = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    }).webp().toBuffer()
    const freshWebp = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } },
    }).webp().toBuffer()

    // 创建基准单品 A
    const createA = fetch(`${h.base}/api/items`, { method: 'POST', body: photoForm({ category: 'top' }, variantJpeg(41)) })
    cutout.succeed(await cutout.next())
    const itemA = await (await createA).json() as { id: string }

    // Case 1: 暂停去背景 A -> 棚拍置 done -> 发起去背景 B -> 让 A 失败 -> B 不得被标 failed，必须真正执行并成功
    assert.equal((await fetch(`${h.base}/api/items/${itemA.id}/cutout`, { method: 'POST' })).status, 202)
    const callA = await cutout.next()

    assert.equal((await fetch(`${h.base}/api/items/${itemA.id}/studio`, { method: 'POST' })).status, 200)
    assert.equal((await fetch(`${h.base}/api/items/${itemA.id}/cutout`, { method: 'POST' })).status, 202)

    cutout.fail(callA, 503)
    const callB = await cutout.next()
    // 此时 B 已实际到达抠图服务，且单品仍处于 pending，未被旧 A 的失败终结
    const midA = await (await fetch(`${h.base}/api/items/${itemA.id}`)).json() as { cutoutStatus: string }
    assert.equal(midA.cutoutStatus, 'pending')

    cutout.succeed(callB, freshWebp)
    const doneA = await waitUntil(async () => {
      const cur = await (await fetch(`${h.base}/api/items/${itemA.id}`)).json() as {
        cutoutStatus: string
        imageSource: string
        cutoutUri: string
      }
      return cur.cutoutStatus === 'done' ? cur : undefined
    }, 'itemA cutout retry done')
    assert.equal(doneA.imageSource, 'cutout')
    const bytesA = Buffer.from(await (await fetch(`${h.base}${doneA.cutoutUri}`)).arrayBuffer())
    assert.deepEqual(bytesA, freshWebp)

    // Case 2: 同场景但让旧 A 返回成功 -> 旧 A 不得接管发布，且不留孤儿文件，新 B 照常执行并落盘 freshWebp
    const createB = fetch(`${h.base}/api/items`, { method: 'POST', body: photoForm({ category: 'bottom' }, variantJpeg(42)) })
    cutout.succeed(await cutout.next())
    const itemB = await (await createB).json() as { id: string }

    assert.equal((await fetch(`${h.base}/api/items/${itemB.id}/cutout`, { method: 'POST' })).status, 202)
    const staleOkCall = await cutout.next()

    assert.equal((await fetch(`${h.base}/api/items/${itemB.id}/studio`, { method: 'POST' })).status, 200)
    const filesBeforeStale = (await readdir(h.photos)).sort()
    assert.equal((await fetch(`${h.base}/api/items/${itemB.id}/cutout`, { method: 'POST' })).status, 202)

    cutout.succeed(staleOkCall, staleWebp)
    const freshCall = await cutout.next()
    // 旧 A 成功不得落地额外文件或提前置 done
    assert.deepEqual((await readdir(h.photos)).sort(), filesBeforeStale)
    const midB = await (await fetch(`${h.base}/api/items/${itemB.id}`)).json() as { cutoutStatus: string }
    assert.equal(midB.cutoutStatus, 'pending')

    cutout.succeed(freshCall, freshWebp)
    const doneB = await waitUntil(async () => {
      const cur = await (await fetch(`${h.base}/api/items/${itemB.id}`)).json() as {
        cutoutStatus: string
        imageSource: string
        cutoutUri: string
      }
      return cur.cutoutStatus === 'done' ? cur : undefined
    }, 'itemB cutout retry done')
    assert.equal(doneB.imageSource, 'cutout')
    const bytesB = Buffer.from(await (await fetch(`${h.base}${doneB.cutoutUri}`)).arrayBuffer())
    assert.deepEqual(bytesB, freshWebp)
    // 仅新增 B 的 1 个 .webp 文件，旧 A 没有留下孤儿文件
    assert.equal((await readdir(h.photos)).length, filesBeforeStale.length + 1)
  } finally {
    await h.close()
    await ark.close()
    await cutout.close()
  }
})

test('服务 shutdown 后拦截暂停上传和暂停读图的迟到 AI 请求（503 + Connection: close 且零上游调用）', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  let pauseRead: { hit: Deferred; release: Deferred; finished: Deferred } | null = null
  const activeReadGates: Array<{ release: Deferred }> = []
  const h = await createTestHarness({
    cutoutUrl: cutout.url,
    appOptions: {
      aiConfig: ark.config(),
      async readOriginalPhoto(path) {
        const gate = pauseRead
        if (gate) {
          pauseRead = null
          activeReadGates.push(gate)
          gate.hit.resolve()
          await gate.release.promise
        }
        try {
          return await readFile(path)
        } finally {
          gate?.finished.resolve()
        }
      },
    },
  })
  try {
    // 准备一个基准单品用于测详情页读图暂停
    const createReq = fetch(`${h.base}/api/items`, { method: 'POST', body: photoForm({ category: 'top' }, variantJpeg(51)) })
    cutout.succeed(await cutout.next())
    const item = await (await createReq).json() as { id: string }

    // 1. 详情页读图期间客户端断连 -> 等读图完成后确认路由立即退出且绝不调用 Ark
    const disconnectReadGate = { hit: deferred(), release: deferred(), finished: deferred() }
    pauseRead = disconnectReadGate
    const rawStudio = httpRequest(new URL(`/api/items/${item.id}/studio`, h.base), { method: 'POST' })
    const rawStudioClosed = deferred()
    rawStudio.on('close', () => rawStudioClosed.resolve())
    rawStudio.on('error', () => {})
    rawStudio.end()
    const serverClosed = h.waitServerClose()
    await disconnectReadGate.hit.promise
    rawStudio.destroy()
    await Promise.all([rawStudioClosed.promise, serverClosed])
    disconnectReadGate.release.resolve()
    await disconnectReadGate.finished.promise
    // 让 readOriginalPhoto 之后的同步续体执行完毕
    await new Promise((r) => setImmediate(r))
    assert.equal(ark.studioCallCount(), 0)

    // 2. 同时暂停两个请求：A 停在 multipart 上传半途，B 停在详情页 readOriginalPhoto
    const boundary = '----WearlyPauseBoundary'
    const partHead = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    )
    const partTail = Buffer.from(`\r\n--${boundary}--\r\n`)
    const totalLen = partHead.length + sampleJpeg.length + partTail.length
    const uploadUrl = new URL('/api/ai/studio-preview', h.base)

    const uploadSeen = deferred()
    h.server.once('request', () => uploadSeen.resolve())
    const uploadResponse = deferred<{ status: number; connection: string | undefined; body: string }>()
    const pausedUpload = httpRequest({
      hostname: uploadUrl.hostname,
      port: uploadUrl.port,
      path: uploadUrl.pathname,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(totalLen),
      },
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        uploadResponse.resolve({
          status: res.statusCode ?? 0,
          connection: res.headers.connection,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    pausedUpload.write(partHead)
    await uploadSeen.promise

    const shutdownReadGate = { hit: deferred(), release: deferred(), finished: deferred() }
    pauseRead = shutdownReadGate
    const pausedReadPromise = fetch(`${h.base}/api/items/${item.id}/studio`, { method: 'POST' })
    await shutdownReadGate.hit.promise

    // 触发 shutdown，然后放行上传体和读图
    h.app.shutdown()
    pausedUpload.write(sampleJpeg)
    pausedUpload.end(partTail)
    shutdownReadGate.release.resolve()

    const [uploadRes, readRes] = await Promise.all([uploadResponse.promise, pausedReadPromise])
    assert.equal(uploadRes.status, 503)
    assert.equal(uploadRes.connection, 'close')
    assert.deepEqual(JSON.parse(uploadRes.body), { error: 'ai_unavailable' })

    assert.equal(readRes.status, 503)
    assert.equal(readRes.headers.get('connection'), 'close')
    assert.deepEqual(await readRes.json(), { error: 'ai_unavailable' })
    assert.equal(ark.studioCallCount(), 0)
  } finally {
    pauseRead?.release.resolve()
    for (const gate of activeReadGates) gate.release.resolve()
    await h.close()
    await ark.close()
    await cutout.close()
  }
})

test('studioPreviews 真 LRU 淘汰：失败解锁重试刷新最近使用顺序，保留最近访问令牌', async () => {
  const ark = await startFakeArk()
  ark.setAutoStudio(true)
  let failNextSync = false
  const h = await createTestHarness({
    appOptions: {
      aiConfig: ark.config(),
      photoOptions: {
        async syncFile(handle) {
          if (failNextSync) {
            failNextSync = false
            throw new Error('simulated_fsync_failure')
          }
          await handle.sync()
        },
      },
    },
  })
  try {
    const entries: Array<{ token: string; jpeg: Buffer }> = []
    for (let i = 0; i < 16; i++) {
      const jpeg = variantJpeg(100 + i)
      const res = await fetch(`${h.base}/api/ai/studio-preview`, {
        method: 'POST',
        body: photoForm({}, jpeg),
      })
      assert.equal(res.status, 200)
      entries.push({ token: res.headers.get('x-wearly-studio-token')!, jpeg })
    }

    // 访问最早的 t0 并触发写盘 fsync 失败：令牌应已取得租约、刷新 LRU 顺序，并在回滚后解锁
    failNextSync = true
    const failT0 = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: entries[0].token }, entries[0].jpeg),
    })
    assert.equal(failT0.status, 500)

    // 再生成第 17 张预览，触发淘汰：应淘汰未访问过的 t1，而不是刚访问过的 t0
    const res16 = await fetch(`${h.base}/api/ai/studio-preview`, {
      method: 'POST',
      body: photoForm({}, variantJpeg(150)),
    })
    assert.equal(res16.status, 200)

    const tryT1 = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: entries[1].token }, entries[1].jpeg),
    })
    assert.equal(tryT1.status, 409)
    assert.deepEqual(await tryT1.json(), { error: 'studio_preview_expired' })

    const tryT0 = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'top', studioPreviewToken: entries[0].token }, entries[0].jpeg),
    })
    assert.equal(tryT0.status, 201)
  } finally {
    await h.close()
    await ark.close()
  }
})

test('识图 Prompt 仍仅传前 100 个常用标签，但清洗按衣橱全量标签做同名提升且不受 3 个新词上限截断', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  const h = await createTestHarness({
    cutoutUrl: cutout.url,
    appOptions: { aiConfig: ark.config() },
  })
  try {
    // 插入 105 个标签，其中前 100 个挂到单品上保证使用频次更高，第 105 个排在 Top 100 之外
    const tagIds: string[] = []
    for (let i = 1; i <= 105; i++) {
      const name = `标签编号${String(i).padStart(3, '0')}`
      const res = await fetch(`${h.base}/api/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      assert.equal(res.status, 201)
      const created = await res.json() as { id: string }
      tagIds.push(created.id)
    }
    const itemReq = fetch(`${h.base}/api/items`, { method: 'POST', body: photoForm({ category: 'top' }, variantJpeg(61)) })
    cutout.succeed(await cutout.next())
    const anchorItem = await (await itemReq).json() as { id: string }
    // 给前 100 个标签都增加引用计数，把第 105 个挤出前 100
    for (let i = 0; i < 100; i++) {
      h.db.prepare('INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)').run(anchorItem.id, tagIds[i])
    }

    const recognizeReq = fetch(`${h.base}/api/ai/recognize`, {
      method: 'POST',
      body: photoForm({}, variantJpeg(62)),
    })
    const visionCall = await ark.nextVision()
    const promptText = JSON.stringify(visionCall.body)
    assert.match(promptText, /标签编号001/)
    assert.doesNotMatch(promptText, /标签编号105/)

    // 模型猜出 3 个全新词 + 第 105 个已存在标签（排在第 4 位）
    ark.respondVision(visionCall, {
      category: 'top',
      matchedExistingTags: [],
      suggestedNewTags: ['新词一', '新词二', '新词三', '标签编号105'],
      profile: {
        colors: ['米白'],
        material: '棉',
        fit: '标准',
        season: ['spring'],
        style: ['简约'],
        summary: '米白棉质上衣',
      },
    })
    const recognizeRes = await recognizeReq
    assert.equal(recognizeRes.status, 200)
    const body = await recognizeRes.json() as {
      category: string
      matchedTagIds: string[]
      suggestedNewTags: string[]
    }
    assert.deepEqual(body.suggestedNewTags, ['新词一', '新词二', '新词三'])
    assert.deepEqual(body.matchedTagIds, [tagIds[104]])
  } finally {
    await h.close()
    await ark.close()
    await cutout.close()
  }
})

test('在线 VACUUM INTO 并发备份在保存真实棚拍与画像后、备份期间换照仍能完整恢复旧棚拍、画像与设置', async () => {
  const ark = await startFakeArk()
  const cutout = await startFakeCutout()
  ark.setAutoStudio(true)
  ark.setAutoVision(true)
  const h = await createTestHarness({
    cutoutUrl: cutout.url,
    appOptions: { aiConfig: ark.config() },
  })
  const scratchDir = await mkdtemp(join(tmpdir(), 'wearly-studio-backup-'))
  try {
    // 1. 通过真实 HTTP 走完棚拍预览 + 识图缓存 + 保存单品，并持久化设置 aiStudioDefault=false
    const jpeg1 = variantJpeg(71)
    const previewRes = await fetch(`${h.base}/api/ai/studio-preview`, {
      method: 'POST',
      body: photoForm({}, jpeg1),
    })
    assert.equal(previewRes.status, 200)
    const expectedStudioWebp = Buffer.from(await previewRes.arrayBuffer())
    const token = previewRes.headers.get('x-wearly-studio-token')!

    assert.equal((await fetch(`${h.base}/api/ai/recognize`, { method: 'POST', body: photoForm({}, jpeg1) })).status, 200)
    const createRes = await fetch(`${h.base}/api/items`, {
      method: 'POST',
      body: photoForm({ category: 'outer', studioPreviewToken: token }, jpeg1),
    })
    assert.equal(createRes.status, 201)
    const created = await createRes.json() as { id: string }

    const patchSettings = await fetch(`${h.base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiStudioDefault: true, aiRecognizeDefault: false }),
    })
    assert.equal(patchSettings.status, 200)
    // 再显式关闭 aiStudioDefault 以验证“关闭默认棚拍时换照仍走 Studio Shot 且快照保留最新设置”
    const patchOff = await fetch(`${h.base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiStudioDefault: false }),
    })
    assert.equal(patchOff.status, 200)

    const beforeRow = h.db.prepare(
      'SELECT original_key, cutout_key, image_source, ai_profile FROM items WHERE id = ?',
    ).get(created.id) as {
      original_key: string
      cutout_key: string
      image_source: string
      ai_profile: string | null
    }
    assert.equal(beforeRow.image_source, 'studio')
    assert.ok(beforeRow.ai_profile)

    // 2. 启动在线备份 Worker，在 VACUUM INTO 之后、第一次 copyFileSync 之前通过 Atomics 暂停
    const snapshotDir = join(scratchDir, 'snapshot')
    const restoredDir = join(scratchDir, 'restored')
    const snapshotsModuleUrl = new URL('../snapshots.ts', import.meta.url).href
    const signal = new Int32Array(new SharedArrayBuffer(8))
    const backupWorker = new Worker(`
      import fs from 'node:fs'
      import { syncBuiltinESMExports } from 'node:module'
      import { workerData } from 'node:worker_threads'

      const signal = new Int32Array(workerData.sab)
      const originalCopyFileSync = fs.copyFileSync
      let paused = false
      fs.copyFileSync = function (...args) {
        if (!paused) {
          paused = true
          Atomics.store(signal, 0, 1)
          Atomics.notify(signal, 0)
          if (Atomics.wait(signal, 1, 0, 10_000) === 'timed-out') {
            throw new Error('Timed out waiting for concurrent Studio photo replacement')
          }
        }
        return originalCopyFileSync.apply(this, args)
      }
      syncBuiltinESMExports()
      const { backup } = await import(workerData.snapshotsModuleUrl)
      backup(workerData.dataDir, workerData.snapshotDir)
    `, {
      eval: true,
      workerData: { sab: signal.buffer, snapshotsModuleUrl, dataDir: h.root, snapshotDir },
    })
    const workerDone = new Promise<void>((resolve, reject) => {
      backupWorker.once('error', reject)
      backupWorker.once('exit', (code) => (
        code === 0 ? resolve() : reject(new Error(`Backup worker exited with code ${code}`))
      ))
    })

    const waitPause = Atomics.waitAsync(signal, 0, 0, 10_000)
    const pauseResult = waitPause.async ? await waitPause.value : waitPause.value
    assert.notEqual(pauseResult, 'timed-out')

    // 3. 在备份暂停窗口内通过 HTTP 换照（即使 aiStudioDefault=false，配置 AI Key 时仍走 Studio Shot 且清空 ai_profile）
    ark.setAutoStudio(false)
    const jpeg2 = variantJpeg(72)
    const replaceReq = fetch(`${h.base}/api/items/${created.id}/photo`, {
      method: 'PUT',
      body: photoForm({}, jpeg2),
    })
    ark.respondStudio(await ark.nextStudio())
    assert.equal((await replaceReq).status, 200)

    // 放行备份并等待完成
    Atomics.store(signal, 1, 1)
    Atomics.notify(signal, 1)
    await workerDone

    // 4. 恢复快照并验证旧棚拍字节、image_source、ai_profile 与 wardrobe_settings 全部完好，线上库已切换为新图
    restore(snapshotDir, restoredDir)
    const restoredDb = openDatabase(join(restoredDir, DB_FILENAME), 'test')
    try {
      const restoredRow = restoredDb.prepare(
        'SELECT original_key, cutout_key, image_source, ai_profile FROM items WHERE id = ?',
      ).get(created.id) as typeof beforeRow
      const restoredSetting = restoredDb.prepare(
        'SELECT ai_studio_default, ai_recognize_default FROM wardrobe_settings WHERE wardrobe_id = ?',
      ).get(LOCAL_WARDROBE_ID) as { ai_studio_default: number; ai_recognize_default: number }
      const liveRow = h.db.prepare(
        'SELECT original_key, cutout_key, image_source, ai_profile FROM items WHERE id = ?',
      ).get(created.id) as typeof beforeRow

      assert.equal(restoredRow.original_key, beforeRow.original_key)
      assert.equal(restoredRow.cutout_key, beforeRow.cutout_key)
      assert.equal(restoredRow.image_source, 'studio')
      assert.equal(restoredRow.ai_profile, beforeRow.ai_profile)
      assert.equal(restoredSetting.ai_studio_default, 0)
      assert.equal(restoredSetting.ai_recognize_default, 0)
      assert.deepEqual(await readFile(join(restoredDir, 'photos', restoredRow.cutout_key)), expectedStudioWebp)

      assert.notEqual(liveRow.original_key, beforeRow.original_key)
      assert.notEqual(liveRow.cutout_key, beforeRow.cutout_key)
      assert.equal(liveRow.image_source, 'studio')
      assert.equal(liveRow.ai_profile, null)
    } finally {
      restoredDb.close()
    }
  } finally {
    await rm(scratchDir, { recursive: true, force: true })
    await h.close()
    await ark.close()
    await cutout.close()
  }
})
