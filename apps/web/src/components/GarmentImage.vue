<template>
  <view class="wrap">
    <img
      v-if="!failed"
      ref="imgRef"
      class="img"
      :class="[
        item.cutoutUri ? 'cutout' : 'raw',
        shadow === 'compact' && item.cutoutUri ? 'shadow-compact' : '',
        align && align !== 'center' ? `align-${align}` : '',
        depth && shadow !== 'compact' && item.cutoutUri ? `depth-${depth}` : '',
        { loaded, instant },
      ]"
      :src="uri"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      draggable="false"
      alt=""
      @load="onLoad"
      @error="onError"
    />
    <view v-else class="fallback" role="img" :aria-label="categoryLabel(item.category)">
      <text class="fallback-text">{{ categoryLabel(item.category) }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { categoryLabel } from '@/domain/categories'
import { isUriLoaded, markUriLoaded } from '@/domain/imageLoadCache'
import type { PuzzleAlign, PuzzleDepth } from '@/domain/puzzleLayout'
import { displayUri, type Item } from '@/domain/types'

export interface GarmentImageSettledEvent {
  id: string
  uri: string
}

const props = withDefaults(defineProps<{
  item: Item
  align?: PuzzleAlign
  depth?: PuzzleDepth
  eager?: boolean
  shadow?: 'default' | 'compact'
}>(), {
  eager: false,
  shadow: 'default',
})

const emit = defineEmits<{
  settled: [GarmentImageSettledEvent]
}>()

const uri = computed(() => displayUri(props.item))
const initiallyCached = isUriLoaded(uri.value)

const imgRef = ref<HTMLImageElement | null>(null)
const loaded = ref(initiallyCached)
const instant = ref(initiallyCached)
const failed = ref(false)
let settledUri = ''

function emitSettled(targetUri: string) {
  if (settledUri === targetUri) return
  settledUri = targetUri
  emit('settled', { id: props.item.id, uri: targetUri })
}

function checkCachedComplete() {
  const currentUri = uri.value
  const el = imgRef.value
  if (!currentUri) return false
  if (isUriLoaded(currentUri)) {
    failed.value = false
    instant.value = true
    loaded.value = true
    emitSettled(currentUri)
    return true
  }
  if (!el || !el.complete) return false
  if (el.naturalWidth > 0) {
    markUriLoaded(currentUri)
    failed.value = false
    instant.value = true
    loaded.value = true
    emitSettled(currentUri)
    return true
  }
  return false
}

function onLoad() {
  const currentUri = uri.value
  const wasCached = isUriLoaded(currentUri)
  markUriLoaded(currentUri)
  failed.value = false
  if (settledUri !== currentUri) {
    instant.value = wasCached
  }
  loaded.value = true
  emitSettled(currentUri)
}

function onError() {
  failed.value = true
  loaded.value = false
  emitSettled(uri.value)
}

onMounted(() => {
  checkCachedComplete()
})

watch(uri, (nextUri) => {
  settledUri = ''
  failed.value = false
  const cached = isUriLoaded(nextUri)
  loaded.value = cached
  instant.value = cached
  void nextTick(() => {
    if (uri.value === nextUri) {
      checkCachedComplete()
    }
  })
})
</script>

<style lang="scss" scoped>
.wrap {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center center;
  opacity: 0;
  transform: scale(0.985);
  transition: opacity 0.2s var(--ease-out), transform 0.22s var(--ease-out);
  user-select: none;
  -webkit-user-drag: none;
}

.img.loaded {
  opacity: 1;
  transform: scale(1);
}

.img.instant {
  transition: none;
}

.img.align-top {
  object-position: center top;
}

.img.align-bottom {
  object-position: center bottom;
}

.cutout {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.10)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.06));
}

.cutout.shadow-compact {
  filter: drop-shadow(0 3px 6px rgba(24, 24, 27, 0.08));
}

.cutout.depth-base {
  filter: drop-shadow(0 3px 6px rgba(24, 24, 27, 0.08)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.05));
}

.cutout.depth-mid {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.11)) drop-shadow(0 2px 4px rgba(24, 24, 27, 0.06));
}

.cutout.depth-hero {
  filter: drop-shadow(0 10px 18px rgba(24, 24, 27, 0.14)) drop-shadow(0 2px 6px rgba(24, 24, 27, 0.08));
}

.raw {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  border-radius: 10px;
}

.raw.align-top {
  align-self: flex-start;
}

.raw.align-bottom {
  align-self: flex-end;
}

.fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 90%;
  padding: 6px 11px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-pill);
  background: rgba(250, 249, 246, 0.72);
}

.fallback-text {
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--ink-3);
  text-align: center;
  line-height: 1.25;
}

@media (prefers-reduced-motion: reduce) {
  .img {
    transform: none;
    transition: none;
  }
}
</style>
