import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { hashPasscode, parseAuthConfig } from './auth.ts'
import { openDatabase } from './db.ts'

const jpeg = await readFile(new URL('../test/photo.jpg', import.meta.url))
const webp = await readFile(new URL('../seed/photos/o1.webp', import.meta.url))

function photoForm(category?: string, photo: Uint8Array<ArrayBuffer> = new Uint8Array(jpeg)) {
  const body = new FormData()
  if (category !== undefined) body.set('category', category)
  body.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'photo.jpg')
  return body
}

function json(method: string, body: object): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

function requestStatus(url: string, method: string, headers: Record<string, string>, body?: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => { res.resume(); resolve(res.statusCode) })
    req.on('error', reject)
    req.end(body)
  })
}

test('生产 API 要求代理保留外部 Host，写请求需要匹配 HTTPS Origin', async (t) => {
  const db = openDatabase(':memory:', 'production')
  t.after(() => db.close())
  const origin = new URL('https://wearly.example.com:8443')
  const server = createApp(db, tmpdir(), origin).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = `http://127.0.0.1:${address.port}`
    const health = await fetch(`${base}/health`)
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { status: 'ready' })
    const endpoint = `${base}/api/items`
    const host = { Host: origin.host }
    assert.equal(await requestStatus(endpoint, 'GET', host), 200)
    assert.equal(await requestStatus(endpoint, 'GET', {}), 403)
    assert.equal(await requestStatus(endpoint, 'POST', host), 403)
    assert.equal(await requestStatus(endpoint, 'POST', { ...host, Origin: 'https://other.example.com' }), 403)
    assert.equal(await requestStatus(endpoint, 'POST', { ...host, Origin: origin.origin }), 400)
  } finally {
    await server[Symbol.asyncDispose]()
  }
})

test('单品、照片和搭配编辑跨重启保留，归档引用和衣橱边界保持一致', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'wearly-test-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const photos = join(root, 'photos')
  await mkdir(photos)
  const cutout = createServer((req, res) => {
    req.resume()
    req.on('end', () => res.writeHead(200, { 'Content-Type': 'image/webp' }).end(webp))
  }).listen(0, '127.0.0.1')
  await once(cutout, 'listening')
  t.after(() => cutout[Symbol.asyncDispose]())
  const cutoutAddress = cutout.address()
  assert.ok(cutoutAddress && typeof cutoutAddress === 'object')
  const cutoutUrl = new URL(`http://127.0.0.1:${cutoutAddress.port}/cutout`)

  async function start() {
    const db = openDatabase(join(root, 'wearly.sqlite'), 'test')
    const server = createApp(db, photos, null, cutoutUrl).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    let closed = false
    async function close() {
      if (closed) return
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve())
      })
      db.close()
      closed = true
    }
    return { rootUrl: `http://127.0.0.1:${address.port}`, db, close }
  }

  const first = await start()
  let item: { id: string; wardrobeId: string; originalUri: string; cutoutUri: string | null; cutoutStatus: string }
  let outfit: { id: string; itemIds: string[]; favorite: boolean }
  try {
    const upload = await fetch(first.rootUrl + '/api/items', { method: 'POST', body: photoForm('top') })
    assert.equal(upload.status, 201)
    item = await upload.json()
    assert.equal(item.wardrobeId, 'local')
    assert.equal(item.cutoutStatus, 'done')
    assert.equal(upload.headers.get('location'), `/api/items/${item.id}`)

    first.db.exec("INSERT INTO wardrobes (id) VALUES ('other')")
    first.db.exec(`
      INSERT INTO items (id, wardrobe_id, category, original_key, created_at)
      VALUES ('other-item', 'other', 'top', 'other.jpg', 1)
    `)
    assert.equal((await fetch(first.rootUrl + '/api/items/other-item')).status, 404)
    assert.equal((await fetch(first.rootUrl + '/api/items/other-item/photo')).status, 404)
    const secondItem = await (await fetch(first.rootUrl + '/api/items', {
      method: 'POST', body: photoForm('bottom'),
    })).json()
    const outfits = first.rootUrl + '/api/outfits'
    const orderedIds = [secondItem.id, item.id]
    const created = await fetch(outfits, json('POST', { itemIds: orderedIds }))
    assert.equal(created.status, 201)
    outfit = await created.json()
    assert.deepEqual(outfit.itemIds, orderedIds)
    assert.equal((await fetch(outfits, json('POST', { itemIds: ['other-item'] }))).status, 409)
    assert.equal((await fetch(outfits, json('POST', { itemIds: [item.id, item.id] }))).status, 400)

    const itemUrl = first.rootUrl + '/api/items/' + item.id
    const replaced = await fetch(itemUrl + '/photo', { method: 'PUT', body: photoForm() })
    assert.equal(replaced.status, 200)
    const replacement = await replaced.json()
    assert.notEqual(replacement.originalUri, item.originalUri)
    item = await (await fetch(itemUrl, json('PATCH', { category: 'outer', archived: true }))).json()
    assert.equal(item.originalUri, replacement.originalUri)
    const archived = await fetch(outfits, json('POST', { itemIds: [item.id] }))
    assert.equal(archived.status, 409)

    const changed = await fetch(outfits + '/' + outfit.id, json('PATCH', {
      itemIds: [item.id, secondItem.id], favorite: true,
    }))
    assert.equal(changed.status, 200)
    outfit = await changed.json()
    assert.deepEqual(outfit.itemIds, [item.id, secondItem.id])
    assert.equal(outfit.favorite, true)
  } finally {
    await first.close()
  }

  const second = await start()
  try {
    assert.deepEqual(await (await fetch(second.rootUrl + '/api/items?category=outer')).json(), [])
    const itemsRes = await fetch(second.rootUrl + '/api/items?category=outer&includeArchived=true')
    assert.equal(itemsRes.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await itemsRes.json(), [item])
    assert.deepEqual(await (await fetch(second.rootUrl + '/api/items?category=shoes')).json(), [])
    assert.deepEqual(await (await fetch(second.rootUrl + `/api/items/${item.id}`)).json(), item)
    const photo = await fetch(second.rootUrl + item.originalUri)
    assert.equal(photo.headers.get('content-type'), 'image/jpeg')
    assert.equal(photo.headers.get('cache-control'), 'private, no-cache')
    const photoEtag = photo.headers.get('etag')
    assert.ok(photoEtag)
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), jpeg)
    const photoWithoutVersion = await rawRequest(`${second.rootUrl}/api/items/${item.id}/photo`, 'GET', {
      'If-None-Match': '*',
    })
    assert.equal(photoWithoutVersion.status, 200)
    assert.equal(photoWithoutVersion.headers['cache-control'], 'no-store')
    assert.equal(photoWithoutVersion.headers['etag'], undefined)
    assert.deepEqual(photoWithoutVersion.buffer, jpeg)

    const photoStaleVersion = await rawRequest(`${second.rootUrl}/api/items/${item.id}/photo?v=stale.jpg`, 'GET', {
      'If-None-Match': '*',
    })
    assert.equal(photoStaleVersion.status, 200)
    assert.equal(photoStaleVersion.headers['cache-control'], 'no-store')
    assert.equal(photoStaleVersion.headers['etag'], undefined)
    assert.deepEqual(photoStaleVersion.buffer, jpeg)

    // 支持字节 Range 分段读取（206）与 HEAD 元信息检查
    const partialPhoto = await rawRequest(second.rootUrl + item.originalUri, 'GET', {
      Range: 'bytes=0-7',
    })
    assert.equal(partialPhoto.status, 206)
    assert.match(String(partialPhoto.headers['content-range']), new RegExp(`^bytes 0-7/${jpeg.length}$`))
    assert.equal(partialPhoto.headers['content-length'], '8')
    assert.deepEqual(partialPhoto.buffer, jpeg.subarray(0, 8))

    assert.ok(item.cutoutUri)
    const cutoutPhoto = await fetch(second.rootUrl + item.cutoutUri)
    assert.equal(cutoutPhoto.headers.get('content-type'), 'image/webp')
    assert.equal(cutoutPhoto.headers.get('cache-control'), 'private, no-cache')
    const cutoutEtag = cutoutPhoto.headers.get('etag')
    assert.ok(cutoutEtag)
    assert.deepEqual(Buffer.from(await cutoutPhoto.arrayBuffer()), webp)
    const cutoutNotModified = await fetch(second.rootUrl + item.cutoutUri, {
      headers: { 'If-None-Match': cutoutEtag },
    })
    assert.equal(cutoutNotModified.status, 304)
    assert.equal(cutoutNotModified.headers.get('cache-control'), 'private, no-cache')
    assert.equal(await cutoutNotModified.text(), '')

    const headCutout = await rawRequest(second.rootUrl + item.cutoutUri, 'HEAD', {})
    assert.equal(headCutout.status, 200)
    assert.equal(headCutout.headers['cache-control'], 'private, no-cache')
    assert.equal(headCutout.headers['etag'], cutoutEtag)
    assert.equal(headCutout.headers['content-length'], String(webp.length))
    assert.equal(headCutout.buffer.length, 0)

    // If-Match 前置条件优先于 If-None-Match，不匹配或弱 ETag 返回 412 且不带缓存头
    const cutoutUrl = second.rootUrl + item.cutoutUri
    const etagHeader = String(cutoutEtag)
    for (const badIfMatch of ['"other.webp"', `W/${etagHeader}`]) {
      const failedPreconditionOnly = await fetch(cutoutUrl, {
        headers: { 'If-Match': badIfMatch },
      })
      assert.equal(failedPreconditionOnly.status, 412)
      assert.equal(failedPreconditionOnly.headers.get('cache-control'), 'no-store')
      assert.equal(failedPreconditionOnly.headers.get('etag'), null)

      const failedWithInm = await fetch(cutoutUrl, {
        headers: { 'If-Match': badIfMatch, 'If-None-Match': etagHeader },
      })
      assert.equal(failedWithInm.status, 412)
      assert.equal(failedWithInm.headers.get('cache-control'), 'no-store')
      assert.equal(failedWithInm.headers.get('etag'), null)
    }
    const matchedIfMatch = await fetch(cutoutUrl, {
      headers: { 'If-Match': etagHeader },
    })
    assert.equal(matchedIfMatch.status, 200)
    assert.equal(matchedIfMatch.headers.get('cache-control'), 'private, no-cache')
    const matchedStarWithInm = await fetch(cutoutUrl, {
      headers: { 'If-Match': '*', 'If-None-Match': etagHeader },
    })
    assert.equal(matchedStarWithInm.status, 304)

    // 底层照片暂时缺失时 404 不得带缓存头，恢复文件后同 URL 立即恢复 200
    const cutoutKey = new URL(second.rootUrl + item.cutoutUri).searchParams.get('v')
    assert.ok(cutoutKey)
    const cutoutPath = join(photos, cutoutKey)
    const backupPath = `${cutoutPath}.bak`
    await rename(cutoutPath, backupPath)
    try {
      const missingRes = await fetch(second.rootUrl + item.cutoutUri)
      assert.equal(missingRes.status, 404)
      assert.equal(missingRes.headers.get('cache-control'), 'no-store')
      assert.equal(missingRes.headers.get('etag'), null)
    } finally {
      await rename(backupPath, cutoutPath)
    }
    const restoredRes = await fetch(second.rootUrl + item.cutoutUri)
    assert.equal(restoredRes.status, 200)
    assert.deepEqual(Buffer.from(await restoredRes.arrayBuffer()), webp)

    const outfitUrl = second.rootUrl + '/api/outfits/' + outfit.id
    assert.deepEqual(await (await fetch(outfitUrl)).json(), outfit)
    assert.deepEqual(await (await fetch(second.rootUrl + '/api/outfits')).json(), [outfit])
    assert.equal((await fetch(outfitUrl, { method: 'DELETE' })).status, 204)
    assert.equal((await fetch(outfitUrl)).status, 404)
    assert.equal(second.db.prepare('SELECT count(*) AS count FROM outfit_items').get()?.count, 0)

    const endpoint = second.rootUrl + '/api/items'
    const lanHeaders = { Host: '192.168.0.100:5173', Origin: 'http://192.168.0.100:5173' }
    assert.equal(await requestStatus(endpoint, 'GET', lanHeaders), 200)
    assert.equal(await requestStatus(endpoint, 'POST', lanHeaders), 400)
    assert.equal(await requestStatus(`${endpoint}/${item.id}`, 'PATCH', { ...lanHeaders, 'Content-Type': 'application/json' }, '{"category":"outer"}'), 200)
    assert.equal(await requestStatus(endpoint, 'GET', { ...lanHeaders, Origin: 'https://example.com' }), 403)
    assert.equal(await requestStatus(endpoint, 'GET', { Host: 'example.com' }), 403)
    for (const [status, body] of [
      [400, photoForm('unknown')],
      [415, photoForm('top', new Uint8Array([1, 2, 3]))],
      [413, photoForm('top', new Uint8Array(2 * 1024 * 1024 + 1))],
    ] as const) {
      assert.equal((await fetch(endpoint, { method: 'POST', body })).status, status)
    }
    assert.equal((await fetch(endpoint, {
      method: 'POST', headers: { Origin: 'https://example.com' }, body: photoForm('top'),
    })).status, 403)
    assert.equal((await fetch(endpoint + '?category=top&category=shoes')).status, 400)
    assert.equal((await (await fetch(endpoint)).json()).length, 1)
  } finally {
    await second.close()
  }
})

test('标签管理、去重排序以及单品与搭配的关联级联', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'wearly-tags-test-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const photos = join(root, 'photos')
  await mkdir(photos)
  const cutout = createServer((req, res) => {
    req.resume()
    req.on('end', () => res.writeHead(200, { 'Content-Type': 'image/webp' }).end(webp))
  }).listen(0, '127.0.0.1')
  await once(cutout, 'listening')
  t.after(() => cutout[Symbol.asyncDispose]())
  const cutoutAddress = cutout.address()
  assert.ok(cutoutAddress && typeof cutoutAddress === 'object')
  const cutoutUrl = new URL(`http://127.0.0.1:${cutoutAddress.port}/cutout`)

  const db = openDatabase(join(root, 'wearly.sqlite'), 'test')
  t.after(() => db.close())
  const server = createApp(db, photos, null, cutoutUrl).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`

  // 创建标签与校验
  assert.equal((await fetch(`${base}/api/tags`, json('POST', { name: '   ' }))).status, 400)
  assert.equal((await fetch(`${base}/api/tags`, json('POST', { name: 'a'.repeat(21) }))).status, 400)

  const t1Res = await fetch(`${base}/api/tags`, json('POST', { name: '  通勤  ' }))
  assert.equal(t1Res.status, 201)
  const tagCommute = await t1Res.json()
  assert.equal(tagCommute.name, '通勤')
  assert.equal(tagCommute.itemCount, 0)
  assert.equal(tagCommute.outfitCount, 0)

  const t2Res = await fetch(`${base}/api/tags`, json('POST', { name: 'Smart   Casual' }))
  assert.equal(t2Res.status, 201)
  const tagCasual = await t2Res.json()
  assert.equal(tagCasual.name, 'Smart Casual')

  // 大小写不敏感与空白折叠去重
  assert.equal((await fetch(`${base}/api/tags`, json('POST', { name: 'smart casual' }))).status, 409)

  // 重命名与撞名拦截
  assert.equal((await fetch(`${base}/api/tags/${tagCasual.id}`, json('PATCH', { name: '通勤' }))).status, 409)
  const renamedRes = await fetch(`${base}/api/tags/${tagCasual.id}`, json('PATCH', { name: '秋冬' }))
  assert.equal(renamedRes.status, 200)
  assert.equal((await renamedRes.json()).name, '秋冬')

  // 衣橱隔离校验
  db.exec("INSERT INTO wardrobes (id) VALUES ('other')")
  db.exec("INSERT INTO tags (id, wardrobe_id, name, name_norm, created_at) VALUES ('other-tag', 'other', '外部', '外部', 1)")
  assert.equal((await fetch(`${base}/api/tags/other-tag`, { method: 'DELETE' })).status, 404)

  // 录入单品附带标签
  const formWithTags = photoForm('top')
  formWithTags.set('tagIds', JSON.stringify([tagCommute.id, tagCasual.id]))
  const item1Res = await fetch(`${base}/api/items`, { method: 'POST', body: formWithTags })
  assert.equal(item1Res.status, 201)
  const item1 = await item1Res.json()
  assert.deepEqual(item1.tagIds.sort(), [tagCommute.id, tagCasual.id].sort())

  // 非法或跨衣橱标签拦截
  const badForm = photoForm('top')
  badForm.set('tagIds', JSON.stringify(['other-tag']))
  assert.equal((await fetch(`${base}/api/items`, { method: 'POST', body: badForm })).status, 409)

  // 第二件单品只挂秋冬标签，并验证归档后不计入 itemCount
  const item2 = await (await fetch(`${base}/api/items`, { method: 'POST', body: photoForm('bottom') })).json()
  const patchedItem2 = await (await fetch(`${base}/api/items/${item2.id}`, json('PATCH', { tagIds: [tagCasual.id] }))).json()
  assert.deepEqual(patchedItem2.tagIds, [tagCasual.id])

  // 创建搭配并挂标签
  const outfitRes = await fetch(`${base}/api/outfits`, json('POST', {
    itemIds: [item1.id, item2.id],
    tagIds: [tagCasual.id],
  }))
  assert.equal(outfitRes.status, 201)
  const outfit = await outfitRes.json()
  assert.deepEqual(outfit.tagIds, [tagCasual.id])

  // 排序：秋冬 (2 items + 1 outfit = 3) 在 通勤 (1 item + 0 outfit = 1) 前面
  const listed = await (await fetch(`${base}/api/tags`)).json()
  assert.deepEqual(listed.map((t: { name: string }) => t.name), ['秋冬', '通勤'])
  assert.equal(listed[0].itemCount, 2)
  assert.equal(listed[0].archivedItemCount, 0)
  assert.equal(listed[0].outfitCount, 1)

  // 归档 item2 后，秋冬 itemCount 降为 1，archivedItemCount 升为 1
  await fetch(`${base}/api/items/${item2.id}`, json('PATCH', { archived: true }))
  const afterArchive = await (await fetch(`${base}/api/tags`)).json()
  assert.equal(afterArchive[0].itemCount, 1)
  assert.equal(afterArchive[0].archivedItemCount, 1)

  // 修改搭配标签
  const patchedOutfit = await (await fetch(`${base}/api/outfits/${outfit.id}`, json('PATCH', { tagIds: [tagCommute.id] }))).json()
  assert.deepEqual(patchedOutfit.tagIds, [tagCommute.id])

  // 删除标签级联清理关联，不删除单品和搭配
  assert.equal((await fetch(`${base}/api/tags/${tagCommute.id}`, { method: 'DELETE' })).status, 204)
  assert.deepEqual((await (await fetch(`${base}/api/items/${item1.id}`)).json()).tagIds, [tagCasual.id])
  assert.deepEqual((await (await fetch(`${base}/api/outfits/${outfit.id}`)).json()).tagIds, [])
})

function rawRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
  body?: string,
): Promise<{ status: number | undefined; headers: Record<string, string | string[] | undefined>; text: string; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: buffer.toString('utf8'),
          buffer,
        })
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('共享口令登录、长期 Cookie、防爆破限流以及改口令失效', async (t) => {
  const db = openDatabase(':memory:', 'test')
  t.after(() => db.close())
  const origin = new URL('https://wearly.example.com')
  const hashed = hashPasscode('2026')
  const authConfig = parseAuthConfig(undefined, hashed)
  assert.ok(authConfig)

  const authPhotos = await mkdtemp(join(tmpdir(), 'wearly-auth-photos-'))
  t.after(() => rm(authPhotos, { recursive: true, force: true }))
  await writeFile(join(authPhotos, 'auth-item.jpg'), jpeg)
  db.prepare(`
    INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, cutout_status, created_at)
    VALUES ('auth-item', 'local', 'top', 'auth-item.jpg', NULL, 'failed', 1000)
  `).run()

  const server = createApp(db, authPhotos, origin, null, authConfig).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const baseHeaders = { Host: origin.host, Origin: origin.origin }

  // 未登录：session 可查，但业务接口被拦截
  const session0Res = await rawRequest(`${base}/api/auth/session`, 'GET', { Host: origin.host })
  assert.equal(session0Res.status, 200)
  assert.deepEqual(JSON.parse(session0Res.text), { required: true, authenticated: false })
  const unauth = await rawRequest(`${base}/api/items`, 'GET', { Host: origin.host })
  assert.equal(unauth.status, 401)
  assert.deepEqual(JSON.parse(unauth.text), { error: 'unauthorized' })

  // 同一 IP 连续输错 5 次触发 429 锁定
  for (let i = 1; i <= 4; i += 1) {
    const fail = await rawRequest(`${base}/api/auth/login`, 'POST', {
      ...baseHeaders,
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.10',
    }, JSON.stringify({ passcode: 'wrong' }))
    assert.equal(fail.status, 401)
    assert.deepEqual(JSON.parse(fail.text), { error: 'invalid_passcode', remainingAttempts: 5 - i })
  }
  const locked = await rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'Content-Type': 'application/json',
    'X-Forwarded-For': '203.0.113.10',
  }, JSON.stringify({ passcode: 'wrong' }))
  assert.equal(locked.status, 429)
  assert.ok(Number(locked.headers['retry-after']) > 0)

  // 正常 IP 输入正确口令登录成功并下发 HttpOnly + Secure Cookie
  const okLogin = await rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'Content-Type': 'application/json',
    'X-Forwarded-For': '203.0.113.20',
  }, JSON.stringify({ passcode: ' 2026 ' }))
  assert.equal(okLogin.status, 200)
  const rawSetCookie = okLogin.headers['set-cookie']
  const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0] : (rawSetCookie ?? '')
  assert.match(setCookie, /^wearly_session=[^;]+/)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /Secure/)
  assert.match(setCookie, /SameSite=Lax/)
  const cookieHeader = setCookie.split(';')[0]

  // 携带 Cookie 访问业务接口成功
  const authedItems = await rawRequest(`${base}/api/items`, 'GET', { Host: origin.host, Cookie: cookieHeader })
  assert.equal(authedItems.status, 200)
  const authedSession = await rawRequest(`${base}/api/auth/session`, 'GET', { Host: origin.host, Cookie: cookieHeader })
  assert.deepEqual(JSON.parse(authedSession.text), { required: true, authenticated: true })

  // 携带 Cookie 访问版本化照片支持 304 协商缓存，但退出登录或改口令后即使携带 If-None-Match 也必须 401
  const versionedPhotoUrl = `${base}/api/items/auth-item/photo?v=auth-item.jpg`
  const authedPhoto = await rawRequest(versionedPhotoUrl, 'GET', { Host: origin.host, Cookie: cookieHeader })
  assert.equal(authedPhoto.status, 200)
  assert.equal(authedPhoto.headers['cache-control'], 'private, no-cache')
  const authPhotoEtag = authedPhoto.headers['etag']
  assert.equal(typeof authPhotoEtag, 'string')
  const authedRevalidated = await rawRequest(versionedPhotoUrl, 'GET', {
    Host: origin.host,
    Cookie: cookieHeader,
    'If-None-Match': authPhotoEtag as string,
  })
  assert.equal(authedRevalidated.status, 304)

  // 退出登录清除 Cookie 并下发 Clear-Site-Data 清缓存
  const loggedOut = await rawRequest(`${base}/api/auth/logout`, 'POST', { ...baseHeaders, Cookie: cookieHeader })
  assert.equal(loggedOut.status, 204)
  assert.equal(loggedOut.headers['clear-site-data'], '"cache"')
  const clearCookie = Array.isArray(loggedOut.headers['set-cookie'])
    ? loggedOut.headers['set-cookie'][0]
    : (loggedOut.headers['set-cookie'] ?? '')
  assert.match(clearCookie, /Max-Age=0/)

  const unauthedPhotoRevalidate = await rawRequest(versionedPhotoUrl, 'GET', {
    Host: origin.host,
    'If-None-Match': authPhotoEtag as string,
  })
  assert.equal(unauthedPhotoRevalidate.status, 401)
  assert.equal(unauthedPhotoRevalidate.headers['cache-control'], 'no-store')

  // 更换口令重启后，旧 Cookie 即使带 If-None-Match 也自动失效
  const rotatedConfig = parseAuthConfig('9999', undefined)
  const restarted = createApp(db, authPhotos, origin, null, rotatedConfig).listen(0, '127.0.0.1')
  await once(restarted, 'listening')
  t.after(() => restarted[Symbol.asyncDispose]())
  const restartedAddr = restarted.address()
  assert.ok(restartedAddr && typeof restartedAddr === 'object')
  const staleRes = await rawRequest(`http://127.0.0.1:${restartedAddr.port}/api/items`, 'GET', {
    Host: origin.host,
    Cookie: cookieHeader,
  })
  assert.equal(staleRes.status, 401)
  const stalePhotoRevalidate = await rawRequest(`http://127.0.0.1:${restartedAddr.port}/api/items/auth-item/photo?v=auth-item.jpg`, 'GET', {
    Host: origin.host,
    Cookie: cookieHeader,
    'If-None-Match': authPhotoEtag as string,
  })
  assert.equal(stalePhotoRevalidate.status, 401)
  assert.equal(stalePhotoRevalidate.headers['cache-control'], 'no-store')
})

test('生产拒绝占位口令与双配置冲突、哈希无 $ 字符、多 IP 错试受并发与节拍约束但不锁合法用户且锁定返回剩余窗口时长', async (t) => {
  assert.throws(() => parseAuthConfig('change-me', undefined, { production: true }), /placeholder/)
  assert.throws(() => parseAuthConfig('Change-Me', undefined, { production: true }), /placeholder/)
  assert.throws(() => parseAuthConfig('password', undefined, { production: true }), /placeholder/)

  const hash = hashPasscode('8848')
  assert.ok(!hash.includes('$'))
  assert.match(hash, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/)
  // 兼容旧的 $ 分隔格式
  assert.ok(parseAuthConfig(undefined, hash.replaceAll(':', '$')))
  // 明文与哈希同时配置时拒绝启动，避免旧哈希静默覆盖新明文口令
  assert.throws(() => parseAuthConfig('9999', hash), /only one of/)

  const db = openDatabase(':memory:', 'test')
  t.after(() => db.close())
  const origin = new URL('https://wearly.example.com')
  let fakeNow = Date.parse('2026-11-30T00:00:00Z')
  const authConfig = parseAuthConfig(undefined, hash, { production: true })
  assert.ok(authConfig)

  const server = createApp(db, tmpdir(), origin, null, authConfig, {
    now: () => fakeNow,
    globalVerifyIntervalMs: 60,
    maxPendingLogins: 2,
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const baseHeaders = { Host: origin.host, Origin: origin.origin, 'Content-Type': 'application/json' }

  // 先用 20 个不同 IP 触发全局校验节拍保护
  for (let i = 1; i <= 20; i += 1) {
    const res = await rawRequest(`${base}/api/auth/login`, 'POST', {
      ...baseHeaders,
      'X-Forwarded-For': `198.51.100.${i}`,
    }, JSON.stringify({ passcode: 'wrong' }))
    assert.equal(res.status, 401)
  }

  // 并发发 5 个不同 IP 请求：超出 maxPendingLogins=2 的请求会被立刻 429 限流，且进入队列的校验受节拍约束
  const burstStarted = Date.now()
  const burst = await Promise.all([21, 22, 23, 24, 25].map((i) => rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'X-Forwarded-For': `198.51.100.${i}`,
  }, JSON.stringify({ passcode: 'wrong' }))))
  const burstElapsed = Date.now() - burstStarted
  assert.ok(burst.some((res) => res.status === 429))
  assert.ok(burst.filter((res) => res.status === 401).length <= 2)
  assert.ok(burstElapsed >= 50)

  // 即使处于全局节拍保护期，新 IP 输入正确口令仍可正常登录
  const ownerLogin = await rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'X-Forwarded-For': '203.0.113.99',
  }, JSON.stringify({ passcode: '8848' }))
  assert.equal(ownerLogin.status, 200)

  // 单 IP 第 1 次错试发生在 t=0，第 5 次错试发生在 t=10 分钟后，返回实际剩余 300 秒
  const attackerIp = '203.0.113.77'
  const firstFail = await rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'X-Forwarded-For': attackerIp,
  }, JSON.stringify({ passcode: 'wrong' }))
  assert.equal(firstFail.status, 401)

  fakeNow += 10 * 60 * 1000
  for (let i = 0; i < 3; i += 1) {
    const res = await rawRequest(`${base}/api/auth/login`, 'POST', {
      ...baseHeaders,
      'X-Forwarded-For': attackerIp,
    }, JSON.stringify({ passcode: 'wrong' }))
    assert.equal(res.status, 401)
  }
  const fifthFail = await rawRequest(`${base}/api/auth/login`, 'POST', {
    ...baseHeaders,
    'X-Forwarded-For': attackerIp,
  }, JSON.stringify({ passcode: 'wrong' }))
  assert.equal(fifthFail.status, 429)
  assert.equal(JSON.parse(fifthFail.text).retryAfterSeconds, 300)
  assert.equal(fifthFail.headers['retry-after'], '300')
})
