<template>
  <view class="wrap">
    <image
      v-if="!failed"
      class="img"
      :class="[
        item.cutoutUri ? 'cutout' : 'raw',
        align && align !== 'center' ? `align-${align}` : '',
        depth && item.cutoutUri ? `depth-${depth}` : '',
      ]"
      :src="displayUri(item)"
      mode="aspectFit"
      @error="failed = true"
    />
    <text v-else class="fallback">{{ categoryLabel(item.category) }}</text>
  </view>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { categoryLabel } from '@/domain/categories'
import type { PuzzleAlign, PuzzleDepth } from '@/domain/puzzleLayout'
import { displayUri, type Item } from '@/domain/types'

const props = defineProps<{
  item: Item
  align?: PuzzleAlign
  depth?: PuzzleDepth
}>()
const failed = ref(false)

watch(() => displayUri(props.item), () => { failed.value = false })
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
}

.img.align-top :deep(div) {
  background-position: center top !important;
}

.img.align-bottom :deep(div) {
  background-position: center bottom !important;
}

.cutout {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.10)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.06));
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
  border-radius: 10px;
  overflow: hidden;
}

.fallback {
  font-size: var(--fs-label);
  color: var(--ink-3);
  text-align: center;
}
</style>
