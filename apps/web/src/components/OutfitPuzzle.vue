<template>
  <view class="puzzle-viewport">
    <view
      v-if="shimmerActive"
      class="shimmer-overlay puzzle-shimmer"
      :class="{ done: allSettled }"
      aria-hidden="true"
    />
    <view class="puzzle-stage">
      <view
        v-for="piece in pieces"
        :key="piece.item.id"
        class="piece"
        :style="{
          left: `${piece.left}%`,
          top: `${piece.top}%`,
          width: `${piece.width}%`,
          height: `${piece.height}%`,
          zIndex: piece.zIndex,
        }"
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
import { computed } from 'vue'
import { layoutOutfit } from '@/domain/puzzleLayout'
import { useItemImageLoading } from '@/domain/useImageLoading'
import type { Item } from '@/domain/types'
import GarmentImage from './GarmentImage.vue'

const props = withDefaults(defineProps<{
  items: Item[]
  dense?: boolean
  eager?: boolean
}>(), {
  dense: false,
  eager: false,
})

const pieces = computed(() => layoutOutfit(props.items, { dense: props.dense }))
const { allSettled, shimmerActive, onItemSettled } = useItemImageLoading(() =>
  pieces.value.map((piece) => piece.item),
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
