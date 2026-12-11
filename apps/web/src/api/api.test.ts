import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateItemStudio, previewStudioShot, recognizeItem } from './ai'
import { getSession, login, logout } from './auth'
import { ApiError, setUnauthorizedHandler } from './http'
import { createItem, getItem, listItems, previewItemCutout, replaceItemPhoto, updateItem } from './items'
import { createOutfit, deleteOutfit, getOutfit, updateOutfit } from './outfits'
import { getSettings, updateSettings } from './settings'
import { createTag, deleteTag, listTags, renameTag } from './tags'
import { conflictsWith } from '@/domain/categories'
import { sortOutfits } from '@/domain/sortOutfits'

const normalizeImageMock = vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' }))
vi.mock('@/domain/normalizeImage', () => ({
  normalizeImage: (...args: unknown[]) => normalizeImageMock(...(args as [])),
}))

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>()
  responses.forEach((response) => fetchMock.mockResolvedValueOnce(response))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  setUnauthorizedHandler(null)
  normalizeImageMock.mockReset()
  normalizeImageMock.mockImplementation(async () => new Blob(['jpeg'], { type: 'image/jpeg' }))
  vi.unstubAllGlobals()
})

describe('单品 HTTP 客户端', () => {
  it('将品类和归档选项发送给服务端', async () => {
    const fetchMock = stubFetch(Response.json([]))
    await expect(listItems({ category: 'shoes', includeArchived: true })).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledWith('/api/items?category=shoes&includeArchived=true')
  })

  it('只将 404 视作不存在', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 404 }), new Response(null, { status: 500 }))
    await expect(getItem('missing')).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/items/missing')
    await expect(getItem('known')).rejects.toThrow('500')
  })

  it('上传压缩照片，并为换照片使用对应单品接口', async () => {
    const fetchMock = stubFetch(Response.json({ id: 'item' }, { status: 201 }), Response.json({ id: 'item' }))
    const blob = new Blob()
    await createItem({ jpeg: new Blob(['jpeg'], { type: 'image/jpeg' }), category: 'top' })
    await replaceItemPhoto('item', blob)
    const [create, replace] = fetchMock.mock.calls
    expect(create[0]).toBe('/api/items')
    expect(create[1]?.method).toBe('POST')
    expect((create[1]?.body as FormData).get('category')).toBe('top')
    expect(replace[0]).toBe('/api/items/item/photo')
    expect(replace[1]?.method).toBe('PUT')
    expect(((replace[1]?.body as FormData).get('photo') as File).type).toBe('image/jpeg')
  })

  it('用 PATCH 修改品类和归档', async () => {
    const fetchMock = stubFetch(Response.json({ id: 'item' }))
    await updateItem('item', { category: 'outer', archived: true })
    expect(fetchMock).toHaveBeenCalledWith('/api/items/item', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ category: 'outer', archived: true }),
    }))
  })
  it('创建单品时可附带标签并支持 PATCH 修改标签', async () => {
    const fetchMock = stubFetch(Response.json({ id: 'item' }, { status: 201 }), Response.json({ id: 'item' }))
    await createItem({ jpeg: new Blob(['jpeg'], { type: 'image/jpeg' }), category: 'top', tagIds: ['t1', 't2'] })
    await updateItem('item', { tagIds: ['t1'] })
    const [create, patch] = fetchMock.mock.calls
    expect((create[1]?.body as FormData).get('tagIds')).toBe(JSON.stringify(['t1', 't2']))
    expect(patch[1]?.body).toBe(JSON.stringify({ tagIds: ['t1'] }))
  })

  it('创建单品支持携带 studioPreviewToken 与 newTagNames，换照支持在 normalizeImage 后检测 AbortSignal', async () => {
    const fetchMock = stubFetch(Response.json({ id: 'item' }, { status: 201 }))
    await createItem({
      jpeg: new Blob(['jpeg'], { type: 'image/jpeg' }),
      category: 'outer',
      studioPreviewToken: 'tok-abc',
      newTagNames: ['法式', '叠穿'],
    })
    const form = fetchMock.mock.calls[0][1]?.body as FormData
    expect(form.get('studioPreviewToken')).toBe('tok-abc')
    expect(form.get('newTagNames')).toBe(JSON.stringify(['法式', '叠穿']))

    const controller = new AbortController()
    normalizeImageMock.mockImplementationOnce(async () => {
      controller.abort()
      return new Blob(['jpeg'], { type: 'image/jpeg' })
    })
    await expect(replaceItemPhoto('item', new Blob(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    // 压缩完成后已中止，绝不再发出 PUT /photo 网络请求
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('设置与 AI HTTP 客户端', () => {
  it('读写设置并解析二进制预览接口的 JSON 错误码', async () => {
    const fetchMock = stubFetch(
      Response.json({ aiEnabled: true, aiProvider: 'ark', aiStudioDefault: false, aiRecognizeDefault: true, cutoutEnabled: true }),
      Response.json({ aiEnabled: true, aiProvider: 'ark', aiStudioDefault: true, aiRecognizeDefault: true, cutoutEnabled: true }),
      Response.json({ aiEnabled: true, aiProvider: 'ark', aiStudioDefault: true, aiRecognizeDefault: false, cutoutEnabled: false }),
      Response.json({ error: 'cutout_busy' }, { status: 503 }),
      Response.json({ error: 'ai_busy' }, { status: 503 }),
    )
    await expect(getSettings()).resolves.toEqual({
      aiEnabled: true, aiProvider: 'ark', aiStudioDefault: false, aiRecognizeDefault: true, cutoutEnabled: true,
    })
    await expect(updateSettings({ aiStudioDefault: true })).resolves.toMatchObject({ aiStudioDefault: true, aiRecognizeDefault: true })
    await expect(updateSettings({ aiRecognizeDefault: false })).resolves.toMatchObject({ aiStudioDefault: true, aiRecognizeDefault: false, cutoutEnabled: false })
    expect(fetchMock.mock.calls[1]).toEqual([
      '/api/settings',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ aiStudioDefault: true }) }),
    ])
    expect(fetchMock.mock.calls[2]).toEqual([
      '/api/settings',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ aiRecognizeDefault: false }) }),
    ])

    const controller = new AbortController()
    await expect(previewItemCutout(new Blob(['jpeg']), controller.signal)).rejects.toMatchObject({
      status: 503,
      code: 'cutout_busy',
    })
    await expect(previewStudioShot(new Blob(['jpeg']), { signal: controller.signal })).rejects.toMatchObject({
      status: 503,
      code: 'ai_busy',
    })
  })

  it('支持棚拍预览令牌校验、识图与详情页棚拍生成', async () => {
    const studioHeaders = new Headers({ 'Content-Type': 'image/webp', 'X-Wearly-Studio-Token': 'studio-tok-1' })
    const fetchMock = stubFetch(
      new Response(new Blob(['webp'], { type: 'image/webp' }), { status: 200, headers: studioHeaders }),
      new Response(new Blob(['webp'], { type: 'image/webp' }), { status: 200 }),
      Response.json({ category: 'outer', matchedTagIds: ['t1'], suggestedNewTags: ['法式'] }),
      Response.json({ id: 'i1', imageSource: 'studio', canGenerateStudio: true }),
    )
    const controller = new AbortController()
    const preview = await previewStudioShot(new Blob(['jpeg']), { category: 'outer', signal: controller.signal })
    expect(preview.studioToken).toBe('studio-tok-1')
    const [studioCall] = fetchMock.mock.calls
    expect(studioCall[0]).toBe('/api/ai/studio-preview')
    expect((studioCall[1]?.body as FormData).get('category')).toBe('outer')
    expect(studioCall[1]?.signal).toBe(controller.signal)

    // 缺少 X-Wearly-Studio-Token 视为上游失败
    await expect(previewStudioShot(new Blob(['jpeg']), { signal: controller.signal })).rejects.toMatchObject({
      status: 502,
      code: 'ai_failed',
    })

    await expect(recognizeItem(new Blob(['jpeg']), controller.signal)).resolves.toEqual({
      category: 'outer',
      matchedTagIds: ['t1'],
      suggestedNewTags: ['法式'],
    })
    await expect(generateItemStudio('i1', controller.signal)).resolves.toMatchObject({
      id: 'i1',
      imageSource: 'studio',
    })
    expect(fetchMock.mock.calls[3]).toEqual([
      '/api/items/i1/studio',
      { method: 'POST', signal: controller.signal },
    ])
  })
})

describe('标签 HTTP 客户端', () => {
  it('支持列表、创建、重命名、删除并解析服务端错误码', async () => {
    const fetchMock = stubFetch(
      Response.json([]),
      Response.json({ id: 'tag-1', name: '通勤' }, { status: 201 }),
      Response.json({ id: 'tag-1', name: '职场' }),
      new Response(null, { status: 204 }),
      Response.json({ error: 'tag_exists' }, { status: 409 }),
    )
    await expect(listTags()).resolves.toEqual([])
    await createTag('通勤')
    await renameTag('tag-1', '职场')
    await deleteTag('tag-1')
    expect(fetchMock.mock.calls.slice(0, 4).map(([path, init]) => [path, init?.method, init?.body])).toEqual([
      ['/api/tags', undefined, undefined],
      ['/api/tags', 'POST', JSON.stringify({ name: '通勤' })],
      ['/api/tags/tag-1', 'PATCH', JSON.stringify({ name: '职场' })],
      ['/api/tags/tag-1', 'DELETE', undefined],
    ])
    await expect(createTag('职场')).rejects.toMatchObject({
      status: 409,
      code: 'tag_exists',
    } satisfies Partial<ApiError>)
  })
})

describe('口令认证 HTTP 客户端', () => {
  it('支持查询会话、口令登录、退出登录，并区分未登录 401 与口令错误 401', async () => {
    const onUnauth = vi.fn()
    setUnauthorizedHandler(onUnauth)
    stubFetch(
      Response.json({ required: true, authenticated: false }),
      Response.json({ error: 'invalid_passcode', remainingAttempts: 4 }, { status: 401 }),
      Response.json({ required: true, authenticated: true }),
      new Response(null, { status: 204 }),
      Response.json({ error: 'unauthorized' }, { status: 401 }),
    )

    await expect(getSession()).resolves.toEqual({ required: true, authenticated: false })
    await expect(login('bad')).rejects.toMatchObject({
      status: 401,
      code: 'invalid_passcode',
      details: { remainingAttempts: 4 },
    })
    expect(onUnauth).not.toHaveBeenCalled()

    await expect(login('2026')).resolves.toEqual({ required: true, authenticated: true })
    await logout()
    await expect(listItems()).rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(onUnauth).toHaveBeenCalledTimes(1)
  })
})

describe('搭配 HTTP 客户端', () => {
  it('保持单品顺序并发送标签、收藏和删除操作', async () => {
    const fetchMock = stubFetch(
      Response.json({}),
      Response.json({}),
      Response.json({}),
      new Response(null, { status: 204 }),
    )
    await createOutfit(['b1', 't1'])
    await createOutfit(['b1', 't1'], ['tag-1'])
    await updateOutfit('f1', { favorite: true, tagIds: ['tag-1'] })
    await deleteOutfit('f1')
    expect(fetchMock.mock.calls.map(([path, init]) => [path, init?.method, init?.body])).toEqual([
      ['/api/outfits', 'POST', JSON.stringify({ itemIds: ['b1', 't1'] })],
      ['/api/outfits', 'POST', JSON.stringify({ itemIds: ['b1', 't1'], tagIds: ['tag-1'] })],
      ['/api/outfits/f1', 'PATCH', JSON.stringify({ favorite: true, tagIds: ['tag-1'] })],
      ['/api/outfits/f1', 'DELETE', undefined],
    ])
  })

  it('搭配不存在时返回空值', async () => {
    stubFetch(new Response(null, { status: 404 }))
    await expect(getOutfit('missing')).resolves.toBeNull()
  })
})

describe('sortOutfits', () => {
  it('只改顺序，不增不减', () => {
    const outfits = ['f1', 'f2', 'f3'].map((id) => ({
      id, wardrobeId: 'local', itemIds: ['t1'], favorite: false, createdAt: 0, tagIds: [],
    }))
    expect(sortOutfits(outfits).map((outfit) => outfit.id).sort()).toEqual(['f1', 'f2', 'f3'])
  })
})

describe('连衣裙与上衣、下装互斥', () => {
  it.each([
    ['dress', 'top', true],
    ['dress', 'bottom', true],
    ['shoes', 'dress', false],
    ['top', 'bottom', false],
  ] as const)('%s + %s = %s', (a, b, expected) => {
    expect(conflictsWith(a, b)).toBe(expected)
  })
})
