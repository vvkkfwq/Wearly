<template>
  <component
    :is="'button'"
    class="tag-trigger"
    :class="{ on: count > 0, compact }"
    :aria-pressed="count > 0"
    :aria-label="count > 0 ? `标签筛选，已选 ${count} 个` : '按标签筛选'"
    @click="emit('click')"
  >
    <image
      class="tag-icon"
      :src="count > 0 ? '/static/tag-on.svg' : '/static/tag.svg'"
      mode="aspectFit"
      aria-hidden="true"
    />
    <span>标签</span>
    <span v-if="count > 0" class="tag-badge">{{ count }}</span>
  </component>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  count?: number
  compact?: boolean
}>(), {
  count: 0,
  compact: false,
})

const emit = defineEmits<{ click: [] }>()
</script>

<style lang="scss" scoped>
.tag-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 13px/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.tag-trigger.compact {
  min-height: 32px;
  padding: 0 10px;
}

.tag-trigger:active {
  transform: scale(0.95);
}

.tag-trigger.on {
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
}

.tag-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
}

.tag-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: var(--r-pill);
  background: rgba(250, 249, 246, 0.22);
  color: var(--on-brand);
  font-size: var(--fs-tab);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
