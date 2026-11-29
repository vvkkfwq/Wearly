<template>
  <CatalogPopup
    :open="open"
    :title="title"
    :busy="effectiveBusy"
    @update:open="emit('update:open', $event)"
  >
    <TagPicker
      :tags="tags"
      :model-value="modelValue"
      :recommended-ids="recommendedIds"
      :busy="busy"
      :load-failed="loadFailed"
      @update:model-value="emit('update:modelValue', $event)"
      @tag-created="emit('tag-created', $event)"
      @creating-change="creating = $event"
      @retry="emit('retry')"
    />
    <component
      :is="'button'"
      type="button"
      class="catalog-action done-btn"
      :disabled="effectiveBusy"
      @click="emit('update:open', false)"
    >
      {{ effectiveBusy ? '处理中…' : '完成' }}
    </component>
  </CatalogPopup>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import CatalogPopup from './CatalogPopup.vue'
import TagPicker from './TagPicker.vue'
import type { Tag } from '@/domain/types'

const props = withDefaults(defineProps<{
  open: boolean
  title?: string
  tags: Tag[]
  modelValue: string[]
  recommendedIds?: string[]
  busy?: boolean
  loadFailed?: boolean
}>(), {
  title: '编辑标签',
  recommendedIds: () => [],
  busy: false,
  loadFailed: false,
})

const emit = defineEmits<{
  'update:open': [boolean]
  'update:modelValue': [ids: string[]]
  'tag-created': [tag: Tag]
  retry: []
}>()

const creating = ref(false)
const effectiveBusy = computed(() => props.busy || creating.value)

watch(() => props.open, (isOpen) => {
  if (!isOpen) creating.value = false
})
</script>

<style lang="scss" scoped>
.done-btn {
  width: 100%;
  margin-top: 18px;
  min-height: 46px;
  box-shadow: none;
}

.done-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
