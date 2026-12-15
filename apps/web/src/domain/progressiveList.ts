/** 约束当前可见条数在首屏批大小与列表总长之间。 */
export function clampVisibleCount(total: number, requested: number, initialSize: number): number {
  if (total <= 0) return 0
  const floor = Math.max(1, initialSize)
  return Math.min(total, Math.max(floor, requested))
}

/** 计算追加下一批后的目标展示条数。 */
export function nextBatchCount(total: number, current: number, stepSize: number): number {
  if (total <= 0) return 0
  const step = Math.max(1, stepSize)
  return Math.min(total, Math.max(0, current) + step)
}

/** 计算底部增量加载过渡行要展示的骨架块数量（最多一行列数）。 */
export function remainingBatchPreviewCount(total: number, visibleCount: number, columns: number): number {
  return Math.min(Math.max(1, columns), Math.max(0, total - Math.max(0, visibleCount)))
}
