import type { Item, Tag } from './types'

export const MAX_TAG_NAME_LENGTH = 20
export const MAX_ENTITY_TAGS = 30

/** 生产库空标签时的冷启动灵感词，仅在用户点击后才创建 */
export const STARTER_TAG_SUGGESTIONS = ['通勤', '休闲', '春夏', '秋冬'] as const

export function sameTagIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return b.every((id) => setA.has(id))
}

export function formatTagDeleteMessage(tag: Pick<Tag, 'itemCount' | 'archivedItemCount' | 'outfitCount'>): string {
  const parts: string[] = []
  if (tag.itemCount > 0) parts.push(`${tag.itemCount} 件单品`)
  if (tag.archivedItemCount > 0) parts.push(`${tag.archivedItemCount} 件已移出衣橱的单品`)
  if (tag.outfitCount > 0) parts.push(`${tag.outfitCount} 套搭配`)
  if (!parts.length) {
    return '这个标签尚未关联任何单品或搭配，删除后将从标签库移除。'
  }
  const summary = parts.length === 1
    ? parts[0]
    : `${parts.slice(0, -1).join('、')}和 ${parts[parts.length - 1]}`
  return `这个标签关联了 ${summary}。删除仅移除标签，不会删除衣物和搭配。`
}

export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

export function tagNameKey(raw: string): string {
  return normalizeTagName(raw).toLowerCase()
}

export function isValidTagName(raw: string): boolean {
  const normalized = normalizeTagName(raw)
  const length = [...normalized].length
  return length > 0 && length <= MAX_TAG_NAME_LENGTH
}

/** AND 交集匹配：实体必须包含全部已选标签 */
export function matchesAllTags(
  entityTagIds: readonly string[] | undefined,
  selectedTagIds: readonly string[],
): boolean {
  if (!selectedTagIds.length) return true
  if (!entityTagIds?.length) return false
  return selectedTagIds.every((id) => entityTagIds.includes(id))
}

/** 按使用频次降序、同频按创建时间升序稳定排列 */
export function sortTagsByUsage(tags: readonly Tag[]): Tag[] {
  return [...tags].sort((a, b) => {
    const diff = (b.itemCount + b.outfitCount) - (a.itemCount + a.outfitCount)
    if (diff !== 0) return diff
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return a.id.localeCompare(b.id)
  })
}

/** 从已选单品中提取推荐标签，按在当前单品中的出现频次降序排列 */
export function recommendTagIdsFromItems(
  items: readonly Pick<Item, 'tagIds'>[],
  tags: readonly Tag[],
): string[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    for (const tagId of item.tagIds ?? []) {
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1)
    }
  }
  const order = new Map(tags.map((tag, index) => [tag.id, index]))
  return [...counts.keys()]
    .filter((id) => order.has(id))
    .sort((a, b) => {
      const diff = (counts.get(b) ?? 0) - (counts.get(a) ?? 0)
      return diff !== 0 ? diff : (order.get(a) ?? 0) - (order.get(b) ?? 0)
    })
}

export function resolveTags(
  tagIds: readonly string[] | undefined,
  tagsById: ReadonlyMap<string, Tag>,
): Tag[] {
  if (!tagIds?.length) return []
  return tagIds.map((id) => tagsById.get(id)).filter((tag): tag is Tag => Boolean(tag))
}
