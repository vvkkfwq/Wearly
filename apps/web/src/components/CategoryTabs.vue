<template>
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
        {{ tab.label }}
      </component>
    </view>
  </scroll-view>
</template>

<script setup lang="ts">
import { categoryLabel } from '@/domain/categories'
import type { Category } from '@/domain/types'

export type CategoryFilter = Category | 'all'

defineProps<{ modelValue: CategoryFilter }>()
const emit = defineEmits<{ 'update:modelValue': [CategoryFilter] }>()

const orderedCategories: Category[] = ['top', 'bottom', 'outer', 'dress', 'shoes', 'bag', 'accessory']
const tabs: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  ...orderedCategories.map((key) => ({ key, label: categoryLabel(key) })),
]
</script>

<style lang="scss" scoped>
.tabs {
  height: var(--cat-tabs-h);
  white-space: nowrap;
}

.row {
  display: flex;
  width: max-content;
  align-items: center;
  gap: var(--sp-1);
  height: 100%;
}

.tap {
  position: relative;
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-action);
  line-height: 1;
  cursor: pointer;
}

.tap::before {
  position: absolute;
  z-index: -1;
  inset: 6px 0;
  border-radius: inherit;
  background: var(--selector-bg);
  content: "";
}

.tap { isolation: isolate; }

.tap.on {
  color: var(--on-brand);
  font-weight: 600;
}

.tap.on::before { background: var(--brand); }

.tap:focus-visible { outline-offset: -3px; outline-color: currentColor; }
</style>
