import { afterEach, describe, expect, it } from 'vitest'
import { clearLoadedUris, imageKey, isUriLoaded, markUriLoaded } from './imageLoadCache'

describe('imageLoadCache', () => {
  afterEach(() => {
    clearLoadedUris()
  })

  it('imageKey 优先使用 cutoutUri，缺失时回落 originalUri', () => {
    expect(imageKey({
      id: 'i1',
      originalUri: '/api/items/i1/photo?v=a.jpg',
      cutoutUri: '/api/items/i1/cutout?v=b.webp',
    })).toBe('i1:/api/items/i1/cutout?v=b.webp')

    expect(imageKey({
      id: 'i2',
      originalUri: '/api/items/i2/photo?v=a.jpg',
      cutoutUri: null,
    })).toBe('i2:/api/items/i2/photo?v=a.jpg')
  })

  it('支持记录、查询并在登出时清空已加载地址', () => {
    const uri = '/api/items/i1/cutout?v=b.webp'
    expect(isUriLoaded(uri)).toBe(false)
    markUriLoaded(uri)
    expect(isUriLoaded(uri)).toBe(true)
    markUriLoaded('')
    expect(isUriLoaded('')).toBe(false)

    clearLoadedUris()
    expect(isUriLoaded(uri)).toBe(false)
  })
})
