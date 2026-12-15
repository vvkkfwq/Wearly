<template>
  <view class="puzzle-viewport">
    <view
      v-if="shimmerActive"
      class="shimmer-overlay puzzle-shimmer"
      :class="{ done: allSettled }"
      aria-hidden="true"
    />
    <view class="puzzle-stage" :class="{ animated }">
      <view
        v-for="piece in pieces"
        :key="piece.item.id"
        class="piece"
        :class="{
          entering: animated && enteringIds.has(piece.item.id) && settledKeys.has(imageKey(piece.item)),
        }"
        :style="{
          left: `${piece.left}%`,
          top: `${piece.top}%`,
          width: `${piece.width}%`,
          height: `${piece.height}%`,
          zIndex: piece.zIndex,
        }"
        @animationend="onPieceEntered(piece.item.id)"
      >
        <GarmentImage
          :item="piece.item"
          :align="piece.align"
          :depth="piece.depth"
          :eager="eager"
          @settled="onItemSettled"
        />
        <text v-if="piece.hidden > 0" class="more">+{{ piece.hidden }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { imageKey } from '@/domain/imageLoadCache'
import { layoutOutfit } from '@/domain/puzzleLayout'
import { prefersReducedMotion } from '@/domain/reducedMotion'
import { useItemImageLoading } from '@/domain/useImageLoading'
import type { Item } from '@/domain/types'
import GarmentImage from './GarmentImage.vue'

const props = withDefaults(defineProps<{
  items: Item[]
  dense?: boolean
  eager?: boolean
  animated?: boolean
}>(), {
  dense: false,
  eager: false,
  animated: false,
})

const pieces = computed(() => layoutOutfit(props.items, { dense: props.dense }))
const { settledKeys, allSettled, shimmerActive, onItemSettled } = useItemImageLoading(() =>
  pieces.value.map((piece) => piece.item),
)

const seenIds = new Set<string>()
const enteringIds = ref<Set<string>>(new Set())

function onPieceEntered(id: string) {
  if (!enteringIds.value.has(id)) return
  const next = new Set(enteringIds.value)
  next.delete(id)
  enteringIds.value = next
}

watch(
  () => pieces.value.map((piece) => piece.item.id),
  (ids) => {
    const currentSet = new Set(ids)
    for (const id of [...seenIds]) {
      if (!currentSet.has(id)) seenIds.delete(id)
    }

    const nextEntering = new Set([...enteringIds.value].filter((id) => currentSet.has(id)))
    let changed = nextEntering.size !== enteringIds.value.size
    const canAnimate = props.animated && !prefersReducedMotion()

    for (const id of ids) {
      if (!seenIds.has(id)) {
        seenIds.add(id)
        if (canAnimate && !nextEntering.has(id)) {
          nextEntering.add(id)
          changed = true
        }
      }
    }

    if (changed) enteringIds.value = nextEntering
  },
  { immediate: true },
)
</script>

<style lang="scss" scoped>
.puzzle-viewport {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  container-type: size;
  isolation: isolate;
}

.puzzle-shimmer {
  z-index: 1;
}

/* 在任意尺寸容器内居中锁定 4:5 虚拟画板，保证列表、详情与编辑画布比例一致 */
.puzzle-stage {
  position: relative;
  z-index: 2;
  width: min(100cqw, calc(100cqh * 4 / 5));
  height: min(100cqh, calc(100cqw * 5 / 4));
}

.piece {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.puzzle-stage.animated .piece {
  transition:
    left 0.26s var(--ease-out),
    top 0.26s var(--ease-out),
    width 0.26s var(--ease-out),
    height 0.26s var(--ease-out);
}

.puzzle-stage.animated .piece.entering {
  animation: wearly-piece-enter 0.24s var(--ease-out);
}

.puzzle-stage.animated :deep(.img) {
  transition:
    opacity 0.2s var(--ease-out),
    transform 0.22s var(--ease-out),
    object-position 0.26s var(--ease-out);
}

.puzzle-stage.animated :deep(.img.instant) {
  transition: object-position 0.26s var(--ease-out);
}

@keyframes wearly-piece-enter {
  from {
    opacity: 0;
    transform: scale(0.92);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .puzzle-stage.animated .piece,
  .puzzle-stage.animated :deep(.img),
  .puzzle-stage.animated :deep(.img.instant) {
    transition: none;
  }

  .puzzle-stage.animated .piece.entering {
    animation: none;
  }
}

.more {
  position: absolute;
  right: 0;
  bottom: 0;
  z-index: 15;
  padding: 3px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.88);
  color: var(--ink);
  font-size: var(--fs-tab);
  font-weight: 600;
  line-height: 1;
  box-shadow: var(--shadow-xs);
}
</style>
