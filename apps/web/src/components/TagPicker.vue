<template>
  <view v-if="loadFailed" class="error-box">
    <text class="error-hint">标签暂时加载失败，不影响其他操作。</text>
    <component :is="'button'" type="button" class="retry-btn" @click="emit('retry')">
      重试加载标签
    </component>
  </view>

  <view v-else class="tag-picker">
    <component :is="'form'" class="input-row" @submit.prevent="onSubmit">
      <component
        :is="'input'"
        class="tag-input"
        type="text"
        :value="query"
        :maxlength="MAX_TAG_NAME_LENGTH"
        :disabled="busy || creating"
        :placeholder="placeholder"
        enterkeyhint="done"
        @input="onQueryInput"
      />
      <component
        v-if="normalizedQuery"
        :is="'button'"
        type="submit"
        class="create-btn"
        :disabled="busy || creating"
      >
        {{ exactMatch ? '选中' : (creating ? '创建中…' : '+ 新建') }}
      </component>
    </component>

    <view v-if="recommendedTags.length && !normalizedQuery" class="group">
      <text class="group-label">{{ recommendedLabel }}</text>
      <view class="pills">
        <component
          :is="'button'"
          v-for="tag in recommendedTags"
          :key="tag.id"
          type="button"
          class="pill suggested"
          :class="{ on: isSelected(tag.id) }"
          :aria-pressed="isSelected(tag.id)"
          :disabled="busy"
          @click="toggle(tag.id)"
        >
          {{ isSelected(tag.id) ? '✓ ' : '+ ' }}{{ tag.name }}
        </component>
      </view>
    </view>

    <view v-if="filteredTags.length" class="group">
      <text v-if="recommendedTags.length && !normalizedQuery" class="group-label">全部标签</text>
      <view class="pills">
        <component
          :is="'button'"
          v-for="tag in filteredTags"
          :key="tag.id"
          type="button"
          class="pill"
          :class="{ on: isSelected(tag.id) }"
          :aria-pressed="isSelected(tag.id)"
          :disabled="busy"
          @click="toggle(tag.id)"
        >
          {{ tag.name }}
        </component>
      </view>
    </view>

    <view v-else-if="tags.length === 0" class="starter-box">
      <text class="starter-hint">还没有标签，轻点灵感词快速创建：</text>
      <view class="pills">
        <component
          :is="'button'"
          v-for="word in STARTER_TAG_SUGGESTIONS"
          :key="word"
          type="button"
          class="pill starter"
          :disabled="busy || creating"
          @click="createAndSelect(word)"
        >
          + {{ word }}
        </component>
      </view>
    </view>

    <text v-else class="empty-hint">
      未找到「{{ normalizedQuery }}」，点击「+ 新建」即可创建并选中。
    </text>
  </view>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { ApiError } from '@/api/http'
import { createTag } from '@/api/tags'
import {
  isValidTagName,
  MAX_ENTITY_TAGS,
  MAX_TAG_NAME_LENGTH,
  normalizeTagName,
  STARTER_TAG_SUGGESTIONS,
  tagNameKey,
} from '@/domain/tags'
import type { Tag } from '@/domain/types'

const props = withDefaults(defineProps<{
  tags: Tag[]
  modelValue: string[]
  recommendedIds?: string[]
  recommendedLabel?: string
  maxTags?: number
  busy?: boolean
  loadFailed?: boolean
  placeholder?: string
}>(), {
  recommendedIds: () => [],
  recommendedLabel: '来自已选单品',
  maxTags: MAX_ENTITY_TAGS,
  busy: false,
  loadFailed: false,
  placeholder: '搜索或输入新标签，回车即建…',
})

const emit = defineEmits<{
  'update:modelValue': [ids: string[]]
  'tag-created': [tag: Tag]
  'creating-change': [creating: boolean]
  retry: []
}>()

const query = ref('')
const creating = ref(false)

function setCreating(next: boolean) {
  if (creating.value === next) return
  creating.value = next
  emit('creating-change', next)
}

onUnmounted(() => {
  if (creating.value) emit('creating-change', false)
})

const normalizedQuery = computed(() => normalizeTagName(query.value))

const exactMatch = computed(() => {
  if (!normalizedQuery.value) return null
  const key = tagNameKey(normalizedQuery.value)
  return props.tags.find((tag) => tagNameKey(tag.name) === key) ?? null
})

const recommendedTags = computed(() => {
  if (!props.recommendedIds.length) return []
  const byId = new Map(props.tags.map((tag) => [tag.id, tag]))
  return props.recommendedIds
    .map((id) => byId.get(id))
    .filter((tag): tag is Tag => Boolean(tag))
})

const filteredTags = computed(() => {
  if (!normalizedQuery.value) return props.tags
  const lower = normalizedQuery.value.toLowerCase()
  return props.tags.filter((tag) => tag.name.toLowerCase().includes(lower))
})

function isSelected(id: string) {
  return props.modelValue.includes(id)
}

function toggle(id: string) {
  if (props.busy || creating.value) return
  if (isSelected(id)) {
    emit('update:modelValue', props.modelValue.filter((entry) => entry !== id))
    return
  }
  if (props.modelValue.length >= props.maxTags) {
    uni.showToast({ title: `最多添加 ${MAX_ENTITY_TAGS} 个标签`, icon: 'none' })
    return
  }
  emit('update:modelValue', [...props.modelValue, id])
}

function selectIfNeeded(id: string): boolean {
  if (isSelected(id)) return true
  if (props.modelValue.length >= props.maxTags) {
    uni.showToast({ title: `最多添加 ${MAX_ENTITY_TAGS} 个标签`, icon: 'none' })
    return false
  }
  emit('update:modelValue', [...props.modelValue, id])
  return true
}

function onQueryInput(event: Event) {
  query.value = (event.target as HTMLInputElement | null)?.value ?? ''
}

async function createAndSelect(raw: string) {
  if (props.busy || creating.value) return
  const cleaned = normalizeTagName(raw)
  if (!cleaned) return
  if (!isValidTagName(cleaned)) {
    uni.showToast({ title: `标签最多 ${MAX_TAG_NAME_LENGTH} 个字`, icon: 'none' })
    return
  }

  const existing = props.tags.find((tag) => tagNameKey(tag.name) === tagNameKey(cleaned))
  if (existing) {
    if (selectIfNeeded(existing.id)) query.value = ''
    return
  }

  if (props.modelValue.length >= props.maxTags) {
    uni.showToast({ title: `最多添加 ${MAX_ENTITY_TAGS} 个标签`, icon: 'none' })
    return
  }

  setCreating(true)
  try {
    const created = await createTag(cleaned)
    emit('tag-created', created)
    selectIfNeeded(created.id)
    query.value = ''
  } catch (error) {
    if (error instanceof ApiError && error.code === 'tag_exists') {
      uni.showToast({ title: '已有同名标签', icon: 'none' })
    } else {
      uni.showToast({ title: '创建标签失败，请重试', icon: 'none' })
    }
  } finally {
    setCreating(false)
  }
}

function onSubmit() {
  if (!normalizedQuery.value) return
  if (exactMatch.value) {
    if (selectIfNeeded(exactMatch.value.id)) query.value = ''
    return
  }
  void createAndSelect(normalizedQuery.value)
}
</script>

<style lang="scss" scoped>
.tag-picker {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tag-input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--bg);
  color: var(--ink);
  font: 400 var(--fs-action)/1.2 var(--font-display);
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.tag-input:focus {
  border-color: var(--brand);
  background: var(--surface);
}

.tag-input::placeholder {
  color: var(--ink-3);
}

.create-btn {
  flex: 0 0 auto;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--brand);
  color: var(--on-brand);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out), opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.create-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.create-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group-label {
  color: var(--ink-3);
  font-size: var(--fs-label);
}

.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pill {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.pill:active:not(:disabled) {
  transform: scale(0.95);
}

.pill.suggested,
.pill.starter {
  border-style: dashed;
  background: var(--bg);
}

.pill.on {
  border-style: solid;
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
  box-shadow: var(--shadow-xs);
}

.pill:disabled {
  opacity: 0.5;
  cursor: default;
}

.starter-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--canvas);
}

.starter-hint {
  color: var(--ink-2);
  font-size: var(--fs-label);
}

.empty-hint {
  padding: 10px 0;
  color: var(--ink-3);
  font-size: var(--fs-label);
  text-align: center;
}

.error-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--canvas);
}

.error-hint {
  color: var(--ink-2);
  font-size: var(--fs-label);
}

.retry-btn {
  flex: 0 0 auto;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
}
</style>
