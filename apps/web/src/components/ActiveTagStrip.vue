<template>
  <scroll-view v-if="activeTags.length" class="strip" scroll-x :show-scrollbar="false">
    <view class="row" role="list" aria-label="已选标签">
      <component
        :is="'button'"
        v-for="tag in activeTags"
        :key="tag.id"
        class="chip"
        :aria-label="`移除标签 ${tag.name}`"
        @click="emit('remove', tag.id)"
      >
        <span>{{ tag.name }}</span>
        <image class="chip-close" src="/static/close-on.svg" mode="aspectFit" aria-hidden="true" />
      </component>
      <component
        :is="'button'"
        class="clear-chip"
        @click="emit('clear')"
      >
        清除
      </component>
    </view>
  </scroll-view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Tag } from '@/domain/types'

const props = defineProps<{
  selectedIds: string[]
  tags: Tag[]
}>()

const emit = defineEmits<{
  remove: [id: string]
  clear: []
}>()

const activeTags = computed(() => {
  const byId = new Map(props.tags.map((tag) => [tag.id, tag]))
  return props.selectedIds
    .map((id) => byId.get(id))
    .filter((tag): tag is Tag => Boolean(tag))
})
</script>

<style lang="scss" scoped>
.strip {
  width: 100%;
  white-space: nowrap;
}

.row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 2px 2px 10px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  min-height: 30px;
  padding: 0 9px 0 12px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--brand);
  color: var(--on-brand);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out);
  -webkit-tap-highlight-color: transparent;
}

.chip:active {
  transform: scale(0.95);
}

.chip-close {
  width: 12px;
  height: 12px;
  opacity: 0.78;
}

.clear-chip {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  min-height: 30px;
  padding: 0 11px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink-2);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.clear-chip:active {
  opacity: 0.7;
}
</style>
