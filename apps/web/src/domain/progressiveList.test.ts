import { describe, expect, it } from 'vitest'
import { clampVisibleCount, nextBatchCount, remainingBatchPreviewCount } from './progressiveList'

describe('progressiveList', () => {
  it('空列表时始终返回 0', () => {
    expect(clampVisibleCount(0, 18, 18)).toBe(0)
    expect(nextBatchCount(0, 0, 18)).toBe(0)
    expect(remainingBatchPreviewCount(0, 0, 3)).toBe(0)
  })

  it('列表小于首屏批大小时夹紧到列表总长', () => {
    expect(clampVisibleCount(7, 18, 18)).toBe(7)
    expect(clampVisibleCount(7, 36, 18)).toBe(7)
    expect(remainingBatchPreviewCount(7, 7, 3)).toBe(0)
  })

  it('按步长逐批递增并在到达总长时收敛，且筛选未变时不缩回已展开条数', () => {
    expect(clampVisibleCount(50, 18, 18)).toBe(18)
    const batch2 = nextBatchCount(50, 18, 18)
    expect(batch2).toBe(36)
    expect(clampVisibleCount(50, batch2, 18)).toBe(36)

    // 详情返回或增量刷新后列表略增删，仍保留已展开的 36 条上限
    expect(clampVisibleCount(52, 36, 18)).toBe(36)
    expect(clampVisibleCount(30, 36, 18)).toBe(30)

    const batch3 = nextBatchCount(50, batch2, 18)
    expect(batch3).toBe(50)
  })

  it('底部增量骨架数量最多占满单行列数且不超过剩余条数', () => {
    expect(remainingBatchPreviewCount(28, 18, 3)).toBe(3)
    expect(remainingBatchPreviewCount(20, 18, 3)).toBe(2)
    expect(remainingBatchPreviewCount(19, 18, 2)).toBe(1)
    expect(remainingBatchPreviewCount(18, 18, 3)).toBe(0)
  })
})
