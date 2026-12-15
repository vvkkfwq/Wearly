import { describe, expect, it } from 'vitest'
import {
  loadWardrobeColumns,
  saveWardrobeColumns,
  WARDROBE_COLUMNS_STORAGE_KEY,
  type ColumnStorage,
} from './wardrobeColumns'

function createMemoryStorage(initial: Record<string, string> = {}): ColumnStorage {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
  }
}

describe('wardrobeColumns', () => {
  it('未保存过或传入空存储时默认返回 3 列', () => {
    expect(loadWardrobeColumns(null)).toBe(3)
    expect(loadWardrobeColumns(createMemoryStorage())).toBe(3)
  })

  it('保存并恢复 2 列与 3 列偏好', () => {
    const storage = createMemoryStorage()
    saveWardrobeColumns(2, storage)
    expect(storage.getItem(WARDROBE_COLUMNS_STORAGE_KEY)).toBe('2')
    expect(loadWardrobeColumns(storage)).toBe(2)

    saveWardrobeColumns(3, storage)
    expect(loadWardrobeColumns(storage)).toBe(3)
  })

  it('遇到非法值或存储异常时安全回落默认 3 列且不抛出错误', () => {
    expect(loadWardrobeColumns(createMemoryStorage({ [WARDROBE_COLUMNS_STORAGE_KEY]: '4' }))).toBe(3)
    expect(loadWardrobeColumns(createMemoryStorage({ [WARDROBE_COLUMNS_STORAGE_KEY]: 'invalid' }))).toBe(3)

    const throwingStorage: ColumnStorage = {
      getItem: () => {
        throw new Error('storage_disabled')
      },
      setItem: () => {
        throw new Error('quota_exceeded')
      },
    }
    expect(loadWardrobeColumns(throwingStorage)).toBe(3)
    expect(() => saveWardrobeColumns(2, throwingStorage)).not.toThrow()
  })
})
