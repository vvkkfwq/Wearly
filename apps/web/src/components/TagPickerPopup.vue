<template>
  <CatalogPopup
    :open="open"
    :title="title"
    :busy="effectiveBusy"
    @update:open="emit('update:open', $event)"
  >
    <TagPicker
      v-model="draftIds"
      :tags="tags"
      :recommended-ids="recommendedIds"
      :busy="busy"
      :load-failed="loadFailed"
      @tag-created="emit('tag-created', $event)"
      @creating-change="creating = $event"
      @retry="emit('retry')"
    />
    <component
      :is="'button'"
      type="button"
      class="catalog-action done-btn"
      :disabled="effectiveBusy"
      @click="onConfirm"
    >
      {{ buttonLabel }}
    </component>
  </CatalogPopup>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { sameTagIdSet } from '@/domain/tags'
import type { Tag } from '@/domain/types'
import CatalogPopup from './CatalogPopup.vue'
import TagPicker from './TagPicker.vue'

const props = withDefaults(defineProps<{
  open: boolean
  title?: string
  tags: Tag[]
  modelValue: string[]
  recommendedIds?: string[]
  confirmLabel?: string
  autoClose?: boolean
  busy?: boolean
  loadFailed?: boolean
}>(), {
  title: '编辑标签',
  recommendedIds: () => [],
  confirmLabel: '保存',
  autoClose: true,
  busy: false,
  loadFailed: false,
})

const emit = defineEmits<{
  'update:open': [boolean]
  'update:modelValue': [ids: string[]]
  'tag-created': [tag: Tag]
  retry: []
}>()

const draftIds = ref<string[]>([])
const creating = ref(false)
const effectiveBusy = computed(() => props.busy || creating.value)
const hasChanges = computed(() => !sameTagIdSet(draftIds.value, props.modelValue))

const buttonLabel = computed(() => {
  if (props.busy) return '保存中…'
  if (creating.value) return '创建标签中…'
  return hasChanges.value ? props.confirmLabel : '完成'
})

watch(() => props.open, (isOpen) => {
  if (isOpen) {
    draftIds.value = [...props.modelValue]
  } else {
    creating.value = false
  }
}, { immediate: true })

watch(() => props.modelValue, (next) => {
  if (!props.open) draftIds.value = [...next]
})

function onConfirm() {
  if (effectiveBusy.value) return
  if (!hasChanges.value) {
    emit('update:open', false)
    return
  }
  emit('update:modelValue', [...draftIds.value])
  if (props.autoClose) {
    emit('update:open', false)
  }
}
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
