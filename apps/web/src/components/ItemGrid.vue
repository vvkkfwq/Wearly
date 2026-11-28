<template>
  <view class="grid" :class="{ 'picker-grid': selectedIds !== undefined }">
    <component
      :is="'button'"
      v-for="(item, index) in items"
      :key="item.id"
      class="cell"
      :class="{ picked: selectedIds?.includes(item.id) }"
      :aria-label="`${categoryLabel(item.category)}，第 ${index + 1} 件${item.cutoutStatus === 'pending' ? '，去背景中' : ''}`"
      :aria-pressed="selectedIds ? selectedIds.includes(item.id) : undefined"
      @click="emit('select', item)"
    >
      <view class="image-tile garment-surface">
        <GarmentImage :item="item" />
      </view>
      <view class="caption">
        <text>{{ categoryLabel(item.category) }}</text>
        <span v-if="item.cutoutStatus === 'pending'" class="cutout-status">去背景中</span>
      </view>
    </component>
  </view>
</template>

<script setup lang="ts">
import { categoryLabel } from '@/domain/categories'
import GarmentImage from './GarmentImage.vue'
import type { Item } from '@/domain/types'

defineProps<{ items: Item[]; selectedIds?: string[] }>()
const emit = defineEmits<{ select: [Item] }>()
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px var(--sp-2);
}

.cell {
  display: block;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.image-tile {
  position: relative;
  aspect-ratio: 9 / 10;
  overflow: hidden;
  border-radius: var(--r-card);
}

.caption {
  display: block;
  margin-top: 5px;
  color: var(--ink-2);
  font-size: var(--fs-action);
  line-height: 1.35;
  padding-inline: 2px;
}
.cutout-status {
  display: block;
  color: var(--ink-2);
  font-size: var(--fs-label);
}

.picker-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-2);
}

.picker-grid .image-tile { aspect-ratio: 1 / 1; }

.cell.picked .image-tile {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

</style>
