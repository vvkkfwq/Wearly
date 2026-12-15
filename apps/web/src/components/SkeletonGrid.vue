<template>
  <view class="grid" :class="`cols-${columns}`">
    <view v-for="n in count" :key="n" class="skel-item">
      <view class="skel garment-surface">
        <view class="shimmer-overlay" aria-hidden="true" />
      </view>
      <view v-if="showLabels" class="skel-caption" />
    </view>
  </view>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  count?: number
  columns?: 2 | 3
  showLabels?: boolean
}>(), {
  count: 9,
  columns: 3,
  showLabels: false,
})
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
  gap: 10px;
}

.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 12px;
}

.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.skel-item {
  min-width: 0;
}

.skel {
  aspect-ratio: 1 / 1;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-tile);
  background: var(--canvas);
  position: relative;
  overflow: hidden;
}

.cols-2 .skel {
  aspect-ratio: 9 / 10;
  border-radius: var(--r-card);
}

.skel-caption {
  height: 17px;
  width: 42%;
  margin: 6px 3px 0;
  border-radius: var(--r-pill);
  background: var(--canvas-2);
}
</style>
