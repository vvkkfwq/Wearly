<template>
  <view class="grid" :class="`cols-${columns}`">
    <view v-for="n in count" :key="n" class="skel" />
  </view>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ count?: number; columns?: 2 | 3 }>(), { count: 9, columns: 3 })
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
  gap: 10px;
}

.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 12px;
}

.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.skel {
  aspect-ratio: 1 / 1;
  min-width: 0;
  border-radius: var(--r-tile);
  background: var(--canvas);
  position: relative;
  overflow: hidden;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, 0.65) 50%, transparent 70%);
    animation: sweep 1.4s linear infinite;
  }
}

.cols-2 .skel {
  aspect-ratio: 9 / 10;
  border-radius: var(--r-card);
}

@keyframes sweep {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

@media (prefers-reduced-motion: reduce) {
  .skel::after { animation: none; }
}
</style>
