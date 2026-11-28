<template>
  <view class="card garment-surface">
    <image v-if="favorite" class="favorite" src="/static/heart-on.svg" mode="aspectFit" aria-hidden="true" />
    <view class="puzzle-area">
      <OutfitPuzzle :items="items" dense />
    </view>
  </view>
  <view class="caption">
    <text>{{ items.length }} 件单品</text>
  </view>
</template>

<script setup lang="ts">
import OutfitPuzzle from './OutfitPuzzle.vue'
import type { Item } from '@/domain/types'

defineProps<{ items: Item[]; favorite?: boolean }>()
</script>

<style lang="scss" scoped>
.card {
  position: relative;
  aspect-ratio: var(--outfit-card-ratio);
  border-radius: var(--r-card);
  overflow: hidden;
}

.puzzle-area {
  position: absolute;
  inset: 8% 7%;
}

.caption {
  padding: var(--sp-1) 2px 0;
  color: var(--ink-3);
  font-size: var(--fs-label);
  line-height: 20px;
}

.favorite {
  position: absolute;
  top: 7px;
  right: 7px;
  z-index: 1;
  width: 16px;
  height: 16px;
}
</style>
