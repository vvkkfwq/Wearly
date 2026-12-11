<template>
  <view class="tab-center-anchor">
    <component
      :is="'button'"
      type="button"
      class="center-cradle"
      :aria-label="label"
      @click="emit('click')"
    >
      <span class="center-orb" aria-hidden="true">
        <image class="center-plus" src="/static/plus.svg" mode="aspectFit" />
      </span>
    </component>
  </view>
</template>

<script setup lang="ts">
defineProps<{ label: string }>()
const emit = defineEmits<{ click: [] }>()
</script>

<style lang="scss" scoped>
.tab-center-anchor {
  position: fixed;
  left: 50%;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  z-index: 999;
  transform: translateX(-50%);
  pointer-events: none;
}

.center-cradle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 60px;
  height: 60px;
  padding: 5px;
  border: 1px solid rgba(24, 24, 27, 0.08);
  border-radius: var(--r-pill);
  background: rgba(250, 249, 246, 0.94);
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  box-shadow:
    0 -2px 10px rgba(24, 24, 27, 0.05),
    0 10px 26px rgba(24, 24, 27, 0.14),
    0 2px 6px rgba(24, 24, 27, 0.06);
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.center-cradle:active {
  transform: scale(0.93);
  box-shadow:
    0 -1px 6px rgba(24, 24, 27, 0.04),
    0 5px 14px rgba(24, 24, 27, 0.16);
}

.center-orb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border-radius: var(--r-pill);
  background: linear-gradient(155deg, #2B2B30 0%, #151518 100%);
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.22),
    inset 0 -1px 1px rgba(0, 0, 0, 0.35),
    0 4px 12px rgba(24, 24, 27, 0.26);
}

.center-plus {
  width: 21px;
  height: 21px;
}
</style>
