<template>
  <view class="grid">
    <view v-for="n in count" :key="n" class="skel" />
  </view>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ count?: number }>(), { count: 6 })
</script>

<style lang="scss" scoped>
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px 12px;
  padding-block: 48px var(--sp-8);
}

.skel {
  aspect-ratio: var(--outfit-card-ratio);
  min-width: 0;
  border-radius: var(--r-card);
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

@keyframes sweep {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

@media (prefers-reduced-motion: reduce) {
  .skel::after { animation: none; }
}
</style>
