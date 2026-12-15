<template>
  <div class="cutout-progress">
    <div class="veil" aria-hidden="true" />
    <div class="scan-line" aria-hidden="true" />
    <span class="badge" role="status">
      <span class="dot" aria-hidden="true" />
      {{ label }}
    </span>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ label?: string }>(), {
  label: '正在本地去背景…',
})
</script>

<style lang="scss" scoped>
.cutout-progress {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  border-radius: inherit;
  pointer-events: none;
}

.veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(250, 249, 246, 0.18), rgba(24, 24, 27, 0.10));
}

.scan-line {
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: 36%;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.48) 88%,
    rgba(255, 255, 255, 0.92) 98%,
    rgba(255, 255, 255, 0) 100%
  );
  animation: ai-scan 1.8s var(--ease-out) infinite;
}

.badge {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 13px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.78);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--on-brand);
  font: 500 12px/1.2 var(--font-display);
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #FAF9F6;
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes ai-scan {
  0% { transform: translateY(-100%); }
  100% { transform: translateY(310%); }
}

@keyframes pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1.15); }
}

@media (prefers-reduced-motion: reduce) {
  .scan-line,
  .dot { animation: none; }
}
</style>
