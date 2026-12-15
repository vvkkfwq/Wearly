<template>
  <view class="grid" :class="{ compact }">
    <view v-for="n in count" :key="n" class="skel garment-surface">
      <view class="shimmer-overlay" aria-hidden="true" />
    </view>
  </view>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  count?: number
  compact?: boolean
}>(), {
  count: 6,
  compact: false,
})
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px 12px;
  padding-block: 54px var(--sp-8);
}

.grid.compact {
  padding-block: 0;
}

.skel {
  aspect-ratio: var(--outfit-card-ratio);
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  background: var(--canvas);
  position: relative;
  overflow: hidden;
}
</style>
