import type { Category } from './types'

export interface CategoryDef {
  key: Category
  label: string
  /** 一套搭配里最多放几件，超出的不显示 */
  maxPerOutfit: number
}

export const CATEGORIES: readonly CategoryDef[] = [
  { key: 'top',       label: '上衣',   maxPerOutfit: 3 },
  { key: 'bottom',    label: '下装',   maxPerOutfit: 1 },
  { key: 'dress',     label: '连衣裙', maxPerOutfit: 1 },
  { key: 'outer',     label: '外套',   maxPerOutfit: 1 },
  { key: 'shoes',     label: '鞋',     maxPerOutfit: 1 },
  { key: 'bag',       label: '包',     maxPerOutfit: 1 },
  { key: 'accessory', label: '配饰',   maxPerOutfit: 3 },
]

const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]))

export function categoryDef(key: Category): CategoryDef {
  const def = BY_KEY.get(key)
  if (!def) throw new Error(`未知品类：${key}`)
  return def
}

export function categoryLabel(key: Category): string {
  return categoryDef(key).label
}

/** 连衣裙与上衣、下装互斥 */
export function conflictsWith(a: Category, b: Category): boolean {
  const pair = new Set([a, b])
  return pair.has('dress') && (pair.has('top') || pair.has('bottom'))
}
