export type WardrobeColumns = 2 | 3

export const WARDROBE_COLUMNS_STORAGE_KEY = 'wearly.wardrobe.columns'

export interface ColumnStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): ColumnStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** 读取当前浏览器保存的衣橱单品列数偏好（仅 2 或 3），异常或无效值一律安全回落为 3 列。 */
export function loadWardrobeColumns(storage: ColumnStorage | null = defaultStorage()): WardrobeColumns {
  if (!storage) return 3
  try {
    const raw = storage.getItem(WARDROBE_COLUMNS_STORAGE_KEY)
    if (raw === '2') return 2
    if (raw === '3') return 3
  } catch {
    // 隐私模式或禁用存储时回落默认值
  }
  return 3
}

/** 在当前浏览器保存衣橱单品列数偏好，存储不可用时静默跳过。 */
export function saveWardrobeColumns(columns: WardrobeColumns, storage: ColumnStorage | null = defaultStorage()): void {
  if (!storage) return
  try {
    storage.setItem(WARDROBE_COLUMNS_STORAGE_KEY, String(columns))
  } catch {
    // 隐私模式或配额受限时静默忽略
  }
}
