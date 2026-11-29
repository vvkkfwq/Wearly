<template>
  <view
    class="grid"
    :class="[
      `cols-${resolvedColumns}`,
      { 'picker-grid': isPicker },
    ]"
  >
    <component
      :is="'button'"
      v-for="(item, index) in items"
      :key="item.id"
      class="cell"
      :class="{ picked: isPicked(item.id) }"
      :aria-label="`${categoryLabel(item.category)}，第 ${index + 1} 件${item.cutoutStatus === 'pending' ? '，去背景中' : ''}`"
      :aria-pressed="isPicker ? isPicked(item.id) : undefined"
      @click="emit('select', item)"
    >
      <view class="image-tile garment-surface">
        <view class="image-pad">
          <GarmentImage :item="item" />
        </view>
        <view v-if="isPicker && isPicked(item.id)" class="check-badge" aria-hidden="true">
          <image class="check-icon" src="/static/check.svg" mode="aspectFit" />
        </view>
        <text v-if="item.cutoutStatus === 'pending'" class="pending-pill">去背景中</text>
      </view>
      <view v-if="showLabels" class="caption">
        <text>{{ categoryLabel(item.category) }}</text>
      </view>
    </component>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { categoryLabel } from '@/domain/categories'
import GarmentImage from './GarmentImage.vue'
import type { Item } from '@/domain/types'

const props = withDefaults(defineProps<{
  items: Item[]
  selectedIds?: string[]
  columns?: 2 | 3
  showLabels?: boolean
}>(), {
  showLabels: false,
})

const emit = defineEmits<{ select: [Item] }>()

const isPicker = computed(() => props.selectedIds !== undefined)
const resolvedColumns = computed(() => props.columns ?? (isPicker.value ? 3 : 3))

function isPicked(id: string) {
  return props.selectedIds?.includes(id) ?? false
}
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
}

.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 12px;
}

.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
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
  -webkit-tap-highlight-color: transparent;
}

.cell:active .image-tile {
  transform: scale(0.96);
}

.image-tile {
  position: relative;
  aspect-ratio: 1 / 1;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--r-tile);
  transition: transform 0.18s var(--ease-out), border-color 0.18s ease, box-shadow 0.18s ease;
}

.cols-2 .image-tile {
  aspect-ratio: 9 / 10;
  border-radius: var(--r-card);
}

.image-pad {
  position: absolute;
  inset: 9%;
}

.caption {
  display: block;
  margin-top: 6px;
  padding-inline: 3px;
  color: var(--ink-2);
  font-size: var(--fs-label);
  font-weight: 500;
  line-height: 1.3;
}

.pending-pill {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 2px 7px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.72);
  color: var(--on-brand);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.35;
}

.check-badge {
  position: absolute;
  top: 7px;
  right: 7px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: var(--r-pill);
  background: var(--brand);
  box-shadow: var(--shadow-xs);
}

.check-icon {
  width: 12px;
  height: 12px;
}

.cell.picked .image-tile {
  border-color: var(--brand);
  box-shadow: 0 0 0 1px var(--brand);
}
</style>
