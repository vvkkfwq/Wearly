import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { imageKey, isUriLoaded } from './imageLoadCache'
import { displayUri, type Item } from './types'

const SHIMMER_DELAY_MS = 60

/** 统一管理单品列表/拼图/详情的图片微扫光状态，缓存或快速 304 命中时跳过扫光。 */
export function useItemImageLoading(getItems: () => readonly Item[]) {
  const entries = computed(() =>
    getItems().map((item) => ({
      key: imageKey(item),
      uri: displayUri(item),
    })),
  )
  const activeKeys = computed(() => entries.value.map((entry) => entry.key))

  const settledKeys = ref<Set<string>>(new Set())
  const shimmerKeys = ref<Set<string>>(new Set())
  let mounted = false
  let graceTimer: ReturnType<typeof setTimeout> | null = null

  function clearGraceTimer() {
    if (graceTimer !== null) {
      clearTimeout(graceTimer)
      graceTimer = null
    }
  }

  function hydrateCached() {
    let changed = false
    const next = new Set(settledKeys.value)
    for (const entry of entries.value) {
      if (isUriLoaded(entry.uri) && !next.has(entry.key)) {
        next.add(entry.key)
        changed = true
      }
    }
    if (changed) settledKeys.value = next
  }

  function syncLoadingState() {
    hydrateCached()
    const currentSet = new Set(activeKeys.value)
    const pending: string[] = []
    for (const key of currentSet) {
      if (!settledKeys.value.has(key) && !shimmerKeys.value.has(key)) {
        pending.push(key)
      }
    }

    // 清理已离开当前视图的陈旧键
    const prunedSettled = new Set([...settledKeys.value].filter((key) => currentSet.has(key)))
    if (prunedSettled.size !== settledKeys.value.size) {
      settledKeys.value = prunedSettled
    }
    const prunedShimmer = new Set([...shimmerKeys.value].filter((key) => currentSet.has(key)))
    if (prunedShimmer.size !== shimmerKeys.value.size) {
      shimmerKeys.value = prunedShimmer
    }

    clearGraceTimer()
    if (pending.length === 0) return

    // 短暂宽限后再显示扫光，使浏览器缓存或本地快速 304 命中完全无闪烁
    graceTimer = setTimeout(() => {
      graceTimer = null
      const next = new Set(shimmerKeys.value)
      let added = false
      for (const key of activeKeys.value) {
        if (!settledKeys.value.has(key) && !next.has(key)) {
          next.add(key)
          added = true
        }
      }
      if (added) shimmerKeys.value = next
    }, SHIMMER_DELAY_MS)
  }

  function onItemSettled(event: { id: string; uri: string }) {
    const key = `${event.id}:${event.uri}`
    if (settledKeys.value.has(key)) return
    const next = new Set(settledKeys.value)
    next.add(key)
    settledKeys.value = next
  }

  const allSettled = computed(() =>
    activeKeys.value.length === 0 || activeKeys.value.every((key) => settledKeys.value.has(key)),
  )

  const shimmerActive = computed(() =>
    activeKeys.value.some((key) => shimmerKeys.value.has(key)),
  )

  onMounted(() => {
    mounted = true
    syncLoadingState()
  })

  watch(activeKeys, () => {
    if (mounted) syncLoadingState()
  }, { flush: 'post' })

  onBeforeUnmount(clearGraceTimer)

  return {
    settledKeys,
    shimmerKeys,
    allSettled,
    shimmerActive,
    onItemSettled,
  }
}
