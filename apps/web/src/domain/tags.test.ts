import { describe, expect, it } from 'vitest'
import {
  formatTagDeleteMessage,
  isValidTagName,
  matchesAllTags,
  normalizeTagName,
  recommendTagIdsFromItems,
  sameTagIdSet,
  sortTagsByUsage,
  tagNameKey,
} from './tags'
import type { Tag } from './types'

const makeTag = (
  id: string,
  name: string,
  itemCount: number,
  outfitCount: number,
  createdAt: number,
  archivedItemCount = 0,
): Tag => ({
  id,
  wardrobeId: 'local',
  name,
  createdAt,
  itemCount,
  archivedItemCount,
  outfitCount,
})

describe('标签领域规则', () => {
  it('规范化名称并支持大小写不敏感键', () => {
    expect(normalizeTagName('  Smart   Casual  ')).toBe('Smart Casual')
    expect(tagNameKey('  Smart   Casual  ')).toBe('smart casual')
    expect(isValidTagName('   ')).toBe(false)
    expect(isValidTagName('通'.repeat(20))).toBe(true)
    expect(isValidTagName('通'.repeat(21))).toBe(false)
  })

  it('按 AND 交集匹配全部已选标签', () => {
    expect(matchesAllTags(['a', 'b'], [])).toBe(true)
    expect(matchesAllTags(['a', 'b'], ['a'])).toBe(true)
    expect(matchesAllTags(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(matchesAllTags(['a'], ['a', 'b'])).toBe(false)
    expect(matchesAllTags([], ['a'])).toBe(false)
  })

  it('按使用频次降序、同频按创建时间升序排列', () => {
    const tags = [
      makeTag('t1', '休闲', 1, 0, 100),
      makeTag('t2', '通勤', 2, 1, 200),
      makeTag('t3', '秋冬', 1, 2, 150),
      makeTag('t4', '极简', 0, 1, 50),
    ]
    expect(sortTagsByUsage(tags).map((t) => t.id)).toEqual(['t3', 't2', 't4', 't1'])
  })

  it('从已选单品中按出现频次提取推荐标签', () => {
    const tags = [
      makeTag('commute', '通勤', 5, 2, 1),
      makeTag('fw', '秋冬', 4, 2, 2),
      makeTag('wool', '羊毛', 2, 1, 3),
    ]
    const items = [
      { tagIds: ['commute', 'fw'] },
      { tagIds: ['fw', 'wool'] },
      { tagIds: ['fw', 'deleted-tag'] },
    ]
    expect(recommendTagIdsFromItems(items, tags)).toEqual(['fw', 'commute', 'wool'])
  })

  it('判断标签集合是否变更且不依赖顺序', () => {
    expect(sameTagIdSet(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameTagIdSet(['a'], ['a', 'b'])).toBe(false)
    expect(sameTagIdSet([], [])).toBe(true)
  })

  it('删除确认文案覆盖在柜单品、已移出衣橱单品和搭配', () => {
    expect(formatTagDeleteMessage({ itemCount: 0, archivedItemCount: 0, outfitCount: 0 }))
      .toContain('尚未关联任何单品或搭配')
    expect(formatTagDeleteMessage({ itemCount: 0, archivedItemCount: 2, outfitCount: 0 }))
      .toContain('2 件已移出衣橱的单品')
    expect(formatTagDeleteMessage({ itemCount: 3, archivedItemCount: 1, outfitCount: 2 }))
      .toBe('这个标签关联了 3 件单品、1 件已移出衣橱的单品和 2 套搭配。删除仅移除标签，不会删除衣物和搭配。')
  })
})
