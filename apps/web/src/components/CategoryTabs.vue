<template>
  <view class="tabs-shell">
    <scroll-view class="tabs" scroll-x :show-scrollbar="false">
      <view class="row">
        <component
          :is="'button'"
          v-for="tab in tabs"
          :key="tab.key"
          class="tap"
          :class="{ on: tab.key === modelValue }"
          :aria-pressed="tab.key === modelValue"
          @click="emit('update:modelValue', tab.key)"
        >
          <span class="label">{{ tab.label }}</span>
          <span
            v-if="counts && counts[tab.key] !== undefined"
            class="count"
            :class="{ zero: counts[tab.key] === 0 }"
          >{{ counts[tab.key] }}</span>
        </component>
      </view>
    </scroll-view>
  </view>
</template>

<script setup lang="ts">
import { categoryLabel } from '@/domain/categories'
import type { Category } from '@/domain/types'

export type CategoryFilter = Category | 'all'

defineProps<{
  modelValue: CategoryFilter
  counts?: Partial<Record<CategoryFilter, number>>
}>()
const emit = defineEmits<{ 'update:modelValue': [CategoryFilter] }>()

const orderedCategories: Category[] = ['top', 'bottom', 'outer', 'dress', 'shoes', 'bag', 'accessory']
const tabs: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  ...orderedCategories.map((key) => ({ key, label: categoryLabel(key) })),
]
</script>

<style lang="scss" scoped>
.tabs-shell {
  position: relative;
}

.tabs-shell::after {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 24px;
  background: linear-gradient(90deg, rgba(250, 249, 246, 0), var(--bg));
  pointer-events: none;
  content: "";
}

.tabs {
  height: var(--cat-tabs-h);
  white-space: nowrap;
}

.row {
  display: flex;
  width: max-content;
  align-items: center;
  gap: 8px;
  height: 100%;
  padding-right: 20px;
}

.tap {
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--r-pill);
  background: transparent;
  color: var(--ink-2);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  transition: color 0.18s ease, transform 0.16s var(--ease-out);
  -webkit-tap-highlight-color: transparent;
}

.tap:active {
  transform: scale(0.96);
}

.tap::before {
  position: absolute;
  z-index: -1;
  inset: 5px 0;
  border: 1px solid var(--line);
  border-radius: inherit;
  background: var(--surface);
  transition: background-color 0.2s var(--ease-out), border-color 0.2s ease, box-shadow 0.2s ease;
  content: "";
}

.tap.on {
  color: var(--on-brand);
}

.tap.on::before {
  border-color: var(--brand);
  background: var(--brand);
  box-shadow: var(--shadow-xs);
}

.count {
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  opacity: 0.6;
}

.tap.on .count {
  opacity: 0.78;
}

.count.zero {
  opacity: 0.35;
}

.tap:focus-visible {
  outline-offset: -3px;
  outline-color: var(--brand);
}
</style>
