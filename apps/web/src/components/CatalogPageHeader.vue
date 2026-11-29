<template>
  <header class="editor-header">
    <component :is="'button'" class="icon-btn back" aria-label="返回" @click="emit('back')" />
    <h1>{{ title }}</h1>
    <view class="right-actions">
      <slot name="right" />
      <component
        v-if="menuLabel"
        :is="'button'"
        class="icon-btn page-menu"
        :aria-label="menuLabel"
        :disabled="menuDisabled"
        @click="emit('menu')"
      />
    </view>
  </header>
</template>

<script setup lang="ts">
defineProps<{ title: string; menuLabel?: string; menuDisabled?: boolean }>()
const emit = defineEmits<{ back: []; menu: [] }>()
</script>

<style lang="scss" scoped>
.editor-header {
  position: relative;
  display: grid;
  grid-template-columns: 44px 1fr auto;
  align-items: center;
  min-height: calc(60px + env(safe-area-inset-top, 0px));
  padding-top: env(safe-area-inset-top, 0px);
  box-sizing: border-box;
}

.editor-header h1 {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  margin: 0;
  color: var(--ink);
  font: 600 18px/1.25 var(--font-display);
  letter-spacing: -0.02em;
  pointer-events: none;
  white-space: nowrap;
}

.right-actions {
  grid-column: 3;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.icon-btn {
  position: relative;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease, opacity 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.icon-btn:active:not(:disabled) {
  transform: scale(0.93);
  background: var(--canvas);
}

.icon-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.page-menu::before {
  display: block;
  width: 3px;
  height: 3px;
  margin: auto;
  border-radius: 50%;
  background: currentColor;
  box-shadow: -5.5px 0 currentColor, 5.5px 0 currentColor;
  content: "";
}

.back::before {
  position: absolute;
  inset: 0;
  width: 14px;
  height: 14px;
  margin: auto;
  transform: translateX(-1px);
  background: currentColor;
  -webkit-mask: url('../static/chevron-left.svg') center / contain no-repeat;
  mask: url('../static/chevron-left.svg') center / contain no-repeat;
  content: "";
}
</style>
