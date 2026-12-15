import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
  type WatchSource,
} from 'vue'
import { clampVisibleCount, nextBatchCount } from './progressiveList'

export interface UseProgressiveListOptions<T> {
  items: Ref<readonly T[]> | ComputedRef<readonly T[]>
  initialSize: MaybeRefOrGetter<number>
  stepSize?: MaybeRefOrGetter<number>
  /** 筛选、列数或排序变化时传入；详情返回引发的数据刷新不应改动此键，以便保留展开位置。 */
  resetKey?: WatchSource<unknown>
}

const OBSERVER_ROOT_MARGIN = '360px 0px'

function resolveElement(target: unknown): Element | null {
  if (typeof Element !== 'undefined' && target instanceof Element) return target
  if (target && typeof target === 'object' && '$el' in target) {
    const el = (target as { $el?: unknown }).$el
    if (typeof Element !== 'undefined' && el instanceof Element) return el
  }
  return null
}

/** 路线 A 前端渐进分批渲染：监听底部哨兵按批挂载，避免一次性拉取整库图片。 */
export function useProgressiveList<T>(options: UseProgressiveListOptions<T>) {
  const initialCount = () => Math.max(1, toValue(options.initialSize))
  const stepCount = () => Math.max(1, toValue(options.stepSize ?? options.initialSize))

  const requestedCount = ref(initialCount())
  const visibleCount = computed(() =>
    clampVisibleCount(options.items.value.length, requestedCount.value, initialCount()),
  )
  const visibleItems = computed(() => options.items.value.slice(0, visibleCount.value))
  const hasMore = computed(() => visibleCount.value < options.items.value.length)
  const manualFallback = computed(() =>
    typeof window !== 'undefined' && typeof window.IntersectionObserver !== 'function',
  )
  const sentinelRef = ref<unknown>(null)

  let observer: IntersectionObserver | null = null
  let fillFrame: number | null = null

  function clearObserver() {
    if (observer) {
      observer.disconnect()
      observer = null
    }
  }

  function clearFillFrame() {
    if (fillFrame !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(fillFrame)
      fillFrame = null
    }
  }

  function loadMore() {
    if (!hasMore.value) return
    requestedCount.value = nextBatchCount(options.items.value.length, visibleCount.value, stepCount())
    if (manualFallback.value) return
    void nextTick(() => {
      if (!hasMore.value || typeof window === 'undefined') return
      const el = resolveElement(sentinelRef.value)
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 360) {
        clearFillFrame()
        fillFrame = window.requestAnimationFrame(() => {
          fillFrame = null
          const latest = resolveElement(sentinelRef.value)
          if (hasMore.value && latest && latest.getBoundingClientRect().top <= window.innerHeight + 360) {
            loadMore()
          }
        })
      }
    })
  }

  function reset() {
    clearFillFrame()
    requestedCount.value = initialCount()
  }

  function syncObserver() {
    clearObserver()
    if (!hasMore.value || manualFallback.value) return
    if (typeof window === 'undefined') return
    const el = resolveElement(sentinelRef.value)
    if (!el) return
    observer = new window.IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore()
        }
      },
      { rootMargin: OBSERVER_ROOT_MARGIN },
    )
    observer.observe(el)
  }

  watch([sentinelRef, hasMore], () => {
    void nextTick(syncObserver)
  }, { immediate: true, flush: 'post' })

  if (options.resetKey !== undefined) {
    watch(options.resetKey, reset)
  }

  onBeforeUnmount(() => {
    clearObserver()
    clearFillFrame()
  })

  return {
    visibleItems,
    visibleCount,
    hasMore,
    manualFallback,
    sentinelRef,
    loadMore,
  }
}
