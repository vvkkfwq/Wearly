<template>
  <view class="empty">
    <slot name="visual" />
    <text class="text">{{ text }}</text>
    <component :is="'button'" type="button" class="btn" :class="{ ghost }" @click="emit('action')">{{ action }}</component>
  </view>
</template>

<script setup lang="ts">
defineProps<{ text: string; action: string; ghost?: boolean }>()
const emit = defineEmits<{ action: [] }>()
</script>

<style lang="scss" scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  min-height: 340px;
  padding: var(--sp-6);
  text-align: center;
}

.text {
  max-width: 260px;
  font-size: var(--fs-body);
  color: var(--ink-2);
  line-height: 1.65;
  white-space: pre-line;
}

.btn {
  min-height: 44px;
  padding: 0 24px;
  border-radius: var(--r-pill);
  border: none;
  background: var(--brand);
  color: var(--on-brand);
  font-size: var(--fs-action);
  font-weight: 500;
  line-height: 44px;
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out);

  &:active {
    transform: scale(0.97);
  }

  &.ghost {
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-xs);
  }

  &::after { border: none; }
}
</style>
