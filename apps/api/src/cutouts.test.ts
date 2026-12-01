import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { createApp } from './app.ts'
import { DB_FILENAME, LOCAL_WARDROBE_ID, openDatabase } from './db.ts'
import { restore } from './snapshots.ts'

const execFileAsync = promisify(execFile)

type Item = {
  id: string
  originalUri: string
  cutoutUri: string | null
  cutoutStatus: string
  canRetryCutout: boolean
}
const jpeg = await readFile(new URL('../test/photo.jpg', import.meta.url))
const webp = await readFile(new URL('../seed/photos/o1.webp', import.meta.url))
const secondWebp = await readFile(new URL('../seed/photos/o2.webp', import.meta.url))

function variantJpeg(byteIndex: number) {
  const copy = Buffer.from(jpeg)
  copy[byteIndex] ^= 1
  return copy
}

function upload(photo: Uint8Array = jpeg, extra?: Record<string, string>) {
  const form = new FormData()
  form.set('category', 'outer')
  if (extra) {
    for (const [k, v] of Object.entries(extra)) form.set(k, v)
  }
  form.set('photo', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'photo.jpg')
  return form
}

async function waitFor<T>(read: () => T | Promise<T | undefined>) {
  for (let i = 0; i < 100; i++) {
    const value = await read()
    if (value !== undefined) return value
    await delay(20)
  }
  throw new Error('Timed out waiting for cutout')
}

test('写盘半途失败（EFBIG）不留下半张原图或成图', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wearly-efbig-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const photosModuleUrl = new URL('./photos.ts', import.meta.url).href
  const script = `
    import assert from 'node:assert/strict'
    import { saveCutout, savePhotoWithCutout } from ${JSON.stringify(photosModuleUrl)}
    const dir = ${JSON.stringify(dir)}
    const small = Buffer.alloc(1024, 1)
    const large = Buffer.alloc(16384, 2)
    await assert.rejects(() => savePhotoWithCutout(dir, small, large, () => 'never'), { code: 'EFBIG' })
    await assert.rejects(() => savePhotoWithCutout(dir, large, small, () => 'never'), { code: 'EFBIG' })
    await assert.rejects(() => saveCutout(dir, large, () => 'never'), { code: 'EFBIG' })
  `
  // ulimit -f 4 限制单文件上限（4 KiB / 2 KiB 依 shell 块大小而定），触发写盘半途 EFBIG。
  await execFileAsync('sh', ['-c', `ulimit -f 4 && "${process.execPath}" --input-type=module -e "$1"`, 'sh', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  })
  assert.deepEqual(await readdir(dir), [])
})

test('新录入与换照同时留存原图 JPEG 和成图 WebP，支持重跑去背景、并发回滚清理与备份兼容', { timeout: 15_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wearly-cutout-'))
  const dataDir = join(folder, 'data')
  const database = join(dataDir, DB_FILENAME)
  const photos = join(dataDir, 'photos')
  await mkdir(photos, { recursive: true })
  const calls: { body: Buffer; res: ServerResponse }[] = []
  const service = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => calls.push({ body: Buffer.concat(chunks), res }))
  }).listen(0, '127.0.0.1')
  await once(service, 'listening')
  const address = service.address()
  assert.ok(address && typeof address === 'object')
  const endpoint = new URL(`http://127.0.0.1:${address.port}/cutout`)

  async function start() {
    const db = openDatabase(database, 'test')
    db.prepare('INSERT OR IGNORE INTO wardrobes (id) VALUES (?)').run(LOCAL_WARDROBE_ID)
    const server = createApp(db, photos, null, endpoint).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    return { db, server, root: `http://127.0.0.1:${address.port}` }
  }

  function succeed(call: { res: ServerResponse }, payload = webp) {
    call.res.writeHead(200, { 'Content-Type': 'image/webp' }).end(payload)
  }

  async function warmPreview(root: string, photo: Buffer, payload = webp) {
    const req = fetch(root + '/api/cutout-preview', { method: 'POST', body: upload(photo) })
    succeed(await waitFor(() => calls.shift()), payload)
    const res = await req
    assert.equal(res.status, 200)
  }

  let api = await start()
  try {
    // 1. 预览与保存共用同一张 JPEG 的抠图结果，但持久化同时写入 .jpg 原图和 .webp 成图。
    const preview = fetch(api.root + '/api/cutout-preview', { method: 'POST', body: upload() })
    const previewCall = await waitFor(() => calls.shift())
    const saving = fetch(api.root + '/api/items', { method: 'POST', body: upload() })
    assert.deepEqual(await (await fetch(api.root + '/api/items')).json(), [])
    assert.deepEqual(await readdir(photos), [])
    succeed(previewCall)
    const [created, previewResponse] = await Promise.all([saving, preview])
    assert.equal(created.status, 201)
    assert.equal(previewResponse.status, 200)
    assert.deepEqual(Buffer.from(await previewResponse.arrayBuffer()), webp)
    const original = await created.json() as Item
    assert.equal(original.cutoutStatus, 'done')
    assert.equal(original.canRetryCutout, true)
    assert.match(original.originalUri, /\.jpg$/)
    assert.match(original.cutoutUri ?? '', /\.webp$/)
    assert.equal(calls.length, 0)

    const initialFiles = (await readdir(photos)).sort()
    assert.equal(initialFiles.length, 2)
    assert.equal(initialFiles.filter((file) => file.endsWith('.jpg')).length, 1)
    assert.equal(initialFiles.filter((file) => file.endsWith('.webp')).length, 1)
    const originalRes = await fetch(api.root + original.originalUri)
    assert.equal(originalRes.headers.get('content-type'), 'image/jpeg')
    assert.deepEqual(Buffer.from(await originalRes.arrayBuffer()), jpeg)
    const cutoutRes = await fetch(api.root + original.cutoutUri!)
    assert.equal(cutoutRes.headers.get('content-type'), 'image/webp')
    assert.deepEqual(Buffer.from(await cutoutRes.arrayBuffer()), webp)

    // 2. 新录入单品可以直接重跑去背景，绕过预览缓存并读取落盘 .jpg 原图。
    const path = '/api/items/' + original.id
    const read = async () => await (await fetch(api.root + path)).json() as Item
    const retryResponse = await fetch(api.root + path + '/cutout', { method: 'POST' })
    assert.equal(retryResponse.status, 202)
    const retryCall = await waitFor(() => calls.shift())
    assert.deepEqual(retryCall.body, jpeg)
    succeed(retryCall, secondWebp)
    const retried = await waitFor(async () => {
      const current = await read()
      if (current.cutoutStatus === 'done') return current
    })
    assert.equal(retried.originalUri, original.originalUri)
    assert.notEqual(retried.cutoutUri, original.cutoutUri)
    assert.deepEqual(Buffer.from(await (await fetch(api.root + retried.cutoutUri!)).arrayBuffer()), secondWebp)

    // 3. 录入失败、换照失败与事务回滚（tag_unavailable）均不残留磁盘文件。
    const filesAfterRetry = (await readdir(photos)).sort()
    const jpeg2 = variantJpeg(25)
    const rejectedCreate = fetch(api.root + '/api/items', { method: 'POST', body: upload(jpeg2) })
    const rejectedCall = await waitFor(() => calls.shift())
    rejectedCall.res.writeHead(503).end()
    assert.equal((await rejectedCreate).status, 502)
    assert.equal((await (await fetch(api.root + '/api/items')).json()).length, 1)

    const rejectedReplacement = fetch(api.root + path + '/photo', { method: 'PUT', body: upload(jpeg2) })
    const failedCall = await waitFor(() => calls.shift())
    assert.deepEqual(await read(), retried)
    failedCall.res.writeHead(503).end()
    assert.equal((await rejectedReplacement).status, 502)
    assert.deepEqual(await read(), retried)
    assert.deepEqual((await readdir(photos)).sort(), filesAfterRetry)

    // 标签在抠图期间被删除，触发 POST /api/items 事务回滚，已落盘的 .jpg 和 .webp 必须全部清理。
    const createdTag = await (await fetch(api.root + '/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '临时标签' }),
    })).json() as { id: string }
    const jpegTag = variantJpeg(24)
    const tagCreate = fetch(api.root + '/api/items', {
      method: 'POST',
      body: upload(jpegTag, { tagIds: JSON.stringify([createdTag.id]) }),
    })
    const tagCall = await waitFor(() => calls.shift())
    assert.equal((await fetch(api.root + '/api/tags/' + createdTag.id, { method: 'DELETE' })).status, 204)
    succeed(tagCall, webp)
    assert.equal((await tagCreate).status, 409)
    assert.deepEqual((await readdir(photos)).sort(), filesAfterRetry)

    // 4. 确定性并发换照冲突 (409 photo_changed)：
    // 先预热 jpeg3 缓存；slowReplace 停在抠图服务（已读旧 original_key）时，fastReplace 命中缓存立刻完成换照；
    // 随后放行 slowReplace，必定命中 409 并清理 slowReplace 刚写下的 .jpg 与 .webp。
    const jpeg3 = variantJpeg(26)
    await warmPreview(api.root, jpeg3, secondWebp)
    const slowReplace = fetch(api.root + path + '/photo', { method: 'PUT', body: upload(jpeg2) })
    const slowCall = await waitFor(() => calls.shift())
    const fastReplace = await fetch(api.root + path + '/photo', { method: 'PUT', body: upload(jpeg3) })
    assert.equal(fastReplace.status, 200)
    const winner = await fastReplace.json() as Item
    assert.notEqual(winner.originalUri, retried.originalUri)
    assert.notEqual(winner.cutoutUri, retried.cutoutUri)
    assert.deepEqual(Buffer.from(await (await fetch(api.root + winner.originalUri)).arrayBuffer()), jpeg3)

    const filesBeforeConflict = (await readdir(photos)).sort()
    succeed(slowCall, webp)
    const conflictResponse = await slowReplace
    assert.equal(conflictResponse.status, 409)
    assert.deepEqual(await conflictResponse.json(), { error: 'photo_changed' })
    assert.deepEqual((await readdir(photos)).sort(), filesBeforeConflict)
    assert.deepEqual(await read(), winner)

    // 5. 确定性旧重跑晚于新换照完成：重跑停在抠图服务期间完成换照，并插入哨兵待办；
    // 当哨兵到达抠图服务时，drain() 已确定完成对旧结果的发布拒绝与多余 .webp 清理。
    const jpeg4 = variantJpeg(27)
    await warmPreview(api.root, jpeg4, webp)
    const staleRetryRes = await fetch(api.root + path + '/cutout', { method: 'POST' })
    assert.equal(staleRetryRes.status, 202)
    const staleRetryCall = await waitFor(() => calls.shift())
    assert.deepEqual(staleRetryCall.body, jpeg3)

    const replaceDuringRetry = await fetch(api.root + path + '/photo', { method: 'PUT', body: upload(jpeg4) })
    assert.equal(replaceDuringRetry.status, 200)
    const afterReplace = await replaceDuringRetry.json() as Item
    const sentinelJpeg = variantJpeg(29)
    await writeFile(join(photos, 'sentinel.jpg'), sentinelJpeg)
    api.db.prepare(`
      INSERT INTO items (id, wardrobe_id, category, original_key, created_at, cutout_status)
      VALUES ('sentinel', ?, 'top', 'sentinel.jpg', 9999999999999, 'pending')
    `).run(LOCAL_WARDROBE_ID)
    const filesBeforeStaleFinish = (await readdir(photos)).sort()
    succeed(staleRetryCall, secondWebp)
    // drain() 只有在完成上一项的 saveCutout + rm(unused) 后，才会进入下一次循环发出 sentinel 请求。
    const sentinelCall = await waitFor(() => calls.shift())
    assert.deepEqual(sentinelCall.body, sentinelJpeg)
    assert.deepEqual(await read(), afterReplace)
    assert.deepEqual((await readdir(photos)).sort(), filesBeforeStaleFinish)
    succeed(sentinelCall, webp)
    await waitFor(async () => {
      const sentinel = await (await fetch(api.root + '/api/items/sentinel')).json() as Item
      if (sentinel.cutoutStatus === 'done') return sentinel
    })

    // 6. 兼容历史/演示数据（original_key 为 .webp）与旧待办（.jpg pending）。
    await writeFile(join(photos, 'seed-demo.webp'), webp)
    api.db.prepare(`
      INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, created_at, cutout_status)
      VALUES ('demo-webp', ?, 'top', 'seed-demo.webp', 'seed-demo.webp', 1, 'done')
    `).run(LOCAL_WARDROBE_ID)
    const demoItem = await (await fetch(api.root + '/api/items/demo-webp')).json() as Item
    assert.equal(demoItem.canRetryCutout, false)
    assert.equal((await fetch(api.root + '/api/items/demo-webp/cutout', { method: 'POST' })).status, 409)
    const demoPhoto = await fetch(api.root + demoItem.originalUri)
    assert.equal(demoPhoto.headers.get('content-type'), 'image/webp')

    await writeFile(join(photos, 'legacy.jpg'), jpeg)
    api.db.prepare(`
      INSERT INTO items (id, wardrobe_id, category, original_key, created_at, cutout_status)
      VALUES ('legacy', ?, 'top', 'legacy.jpg', 0, 'pending')
    `).run(LOCAL_WARDROBE_ID)
    await api.server[Symbol.asyncDispose]()
    api.db.close()
    api = await start()
    succeed(await waitFor(() => calls.shift()))
    const resumed = await waitFor(async () => {
      const item = await (await fetch(api.root + '/api/items/legacy')).json() as Item
      if (item.cutoutStatus === 'done') return item
    })
    assert.ok(resumed.cutoutUri)
    assert.deepEqual(await readFile(join(photos, 'legacy.jpg')), jpeg)

    // 7. 完整并发备份测试：让真实 backup() 在 VACUUM INTO 取得旧键后、复制第一张照片前暂停，
    // 期间通过 HTTP 完成换照；恢复快照得到旧原图和旧成图，线上库指向两张新图。
    const jpeg5 = variantJpeg(28)
    await warmPreview(api.root, jpeg5, secondWebp)
    const snapshotDir = join(folder, 'snapshot')
    const restoredDir = join(folder, 'restored')
    const snapshotsModuleUrl = new URL('./snapshots.ts', import.meta.url).href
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
            throw new Error('Timed out waiting for concurrent photo replacement')
          }
        }
        return originalCopyFileSync.apply(this, args)
      }
      syncBuiltinESMExports()
      const { backup } = await import(workerData.snapshotsModuleUrl)
      backup(workerData.dataDir, workerData.snapshotDir)
    `, {
      eval: true,
      workerData: { sab: signal.buffer, snapshotsModuleUrl, dataDir, snapshotDir },
    })
    const workerDone = new Promise<void>((resolve, reject) => {
      backupWorker.once('error', reject)
      backupWorker.once('exit', (code) => (
        code === 0 ? resolve() : reject(new Error(`Backup worker exited with code ${code}`))
      ))
    })

    await waitFor(() => (Atomics.load(signal, 0) === 1 ? true : undefined))
    const replacedMidBackup = await fetch(api.root + path + '/photo', { method: 'PUT', body: upload(jpeg5) })
    assert.equal(replacedMidBackup.status, 200)
    Atomics.store(signal, 1, 1)
    Atomics.notify(signal, 1)
    await workerDone

    restore(snapshotDir, restoredDir)
    const restoredPhotos = await readdir(join(restoredDir, 'photos'))
    assert.ok(restoredPhotos.some((file) => file.endsWith('.jpg')))
    assert.ok(restoredPhotos.some((file) => file.endsWith('.webp')))
    assert.ok(restoredPhotos.includes('seed-demo.webp'))
    const restoredDb = openDatabase(join(restoredDir, DB_FILENAME), 'test')
    try {
      const oldRow = restoredDb.prepare('SELECT original_key, cutout_key FROM items WHERE id = ?').get(original.id) as {
        original_key: string
        cutout_key: string
      }
      const liveRow = api.db.prepare('SELECT original_key, cutout_key FROM items WHERE id = ?').get(original.id) as {
        original_key: string
        cutout_key: string
      }
      assert.notEqual(oldRow.original_key, liveRow.original_key)
      assert.notEqual(oldRow.cutout_key, liveRow.cutout_key)
      assert.deepEqual(await readFile(join(restoredDir, 'photos', oldRow.original_key)), jpeg4)
      assert.deepEqual(await readFile(join(restoredDir, 'photos', oldRow.cutout_key)), webp)
      assert.deepEqual(await readFile(join(photos, liveRow.original_key)), jpeg5)
      assert.deepEqual(await readFile(join(photos, liveRow.cutout_key)), secondWebp)
    } finally {
      restoredDb.close()
    }
  } finally {
    service.closeAllConnections()
    await service[Symbol.asyncDispose]()
    await api.server[Symbol.asyncDispose]()
    api.db.close()
    await rm(folder, { recursive: true, force: true })
  }
})
