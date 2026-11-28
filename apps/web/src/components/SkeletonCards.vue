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
  gap: var(--sp-3) var(--sp-2);
  padding-block: 45px var(--sp-8);
}

.skel {
  aspect-ratio: var(--outfit-card-ratio);
  min-width: 0;
  margin-bottom: var(--sp-6);
  border-radius: var(--r-card);
  border: 1px solid var(--line);
  background: var(--canvas);
  position: relative;
  overflow: hidden;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, 0.55) 50%, transparent 70%);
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
