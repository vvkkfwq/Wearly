<template>
  <CatalogPopup
    :open="open"
    :title="mode === 'manage' ? '管理标签' : '按标签筛选'"
    :busy="busy || Boolean(confirmDeleteTag)"
    @update:open="onMainOpenChange"
  >
    <template v-if="!loadFailed" #header-actions>
      <component
        :is="'button'"
        type="button"
        class="mode-btn"
        :disabled="busy"
        @click="toggleMode"
      >
        {{ mode === 'manage' ? '返回筛选' : '管理标签' }}
      </component>
    </template>

    <view v-if="loadFailed" class="empty-block">
      <text class="empty-text">标签加载失败，不影响正常浏览。</text>
      <component
        :is="'button'"
        type="button"
        class="catalog-action empty-cta"
        @click="emit('retry-tags')"
      >
        重试
      </component>
    </view>

    <!-- 管理模式：新建 / 重命名 / 删除 -->
    <view v-else-if="mode === 'manage'" class="manage-body">
      <component :is="'form'" class="input-row" @submit.prevent="onCreateTag">
        <component
          :is="'input'"
          class="tag-input"
          type="text"
          :value="newTagName"
          :maxlength="MAX_TAG_NAME_LENGTH"
          :disabled="busy"
          placeholder="新建标签名称…"
          enterkeyhint="done"
          @input="onNewTagInput"
        />
        <component
          :is="'button'"
          type="submit"
          class="create-btn"
          :disabled="busy || !normalizeTagName(newTagName)"
        >
          新建
        </component>
      </component>

      <view v-if="tags.length === 0" class="empty-block">
        <text class="empty-text">标签库还是空的，在上方输入名称即可创建。</text>
      </view>

      <view v-else class="manage-list">
        <view v-for="tag in tags" :key="tag.id" class="manage-row">
          <component
            v-if="editingId === tag.id"
            :is="'form'"
            class="rename-form"
            @submit.prevent="submitRename(tag.id)"
          >
            <component
              :is="'input'"
              class="rename-input"
              type="text"
              :value="renameDraft"
              :maxlength="MAX_TAG_NAME_LENGTH"
              :disabled="busy"
              enterkeyhint="done"
              @input="onRenameInput"
            />
            <component :is="'button'" type="submit" class="rename-save" :disabled="busy">保存</component>
            <component :is="'button'" type="button" class="rename-cancel" :disabled="busy" @click="cancelRename">取消</component>
          </component>

          <template v-else>
            <view class="tag-meta">
              <text class="tag-name">{{ tag.name }}</text>
              <text class="tag-usage">{{ tag.itemCount }} 件单品 · {{ tag.outfitCount }} 套搭配</text>
            </view>
            <view class="row-actions">
              <component
                :is="'button'"
                type="button"
                class="icon-btn"
                :aria-label="`重命名 ${tag.name}`"
                :disabled="busy"
                @click="startRename(tag)"
              >
                <image class="row-icon" src="/static/edit-dark.svg" mode="aspectFit" aria-hidden="true" />
              </component>
              <component
                :is="'button'"
                type="button"
                class="icon-btn danger"
                :aria-label="`删除 ${tag.name}`"
                :disabled="busy"
                @click="askDelete(tag)"
              >
                <image class="row-icon" src="/static/trash.svg" mode="aspectFit" aria-hidden="true" />
              </component>
            </view>
          </template>
        </view>
      </view>
    </view>

    <!-- 筛选模式：多选 AND 交集 -->
    <view v-else class="filter-body">
      <view v-if="tags.length === 0" class="empty-block">
        <text class="empty-text">还没有自定义标签。</text>
        <component
          :is="'button'"
          type="button"
          class="catalog-action empty-cta"
          @click="mode = 'manage'"
        >
          去新建第一个标签
        </component>
      </view>

      <template v-else>
        <text class="filter-hint">可多选，同时包含所选标签才会显示</text>
        <view class="filter-pills">
          <component
            :is="'button'"
            v-for="tag in tags"
            :key="tag.id"
            type="button"
            class="filter-pill"
            :class="{ on: draftIds.includes(tag.id) }"
            :aria-pressed="draftIds.includes(tag.id)"
            @click="toggleDraft(tag.id)"
          >
            <span>{{ tag.name }}</span>
            <span class="pill-count">{{ scope === 'outfits' ? tag.outfitCount : tag.itemCount }}</span>
          </component>
        </view>

        <view class="footer-actions">
          <component
            :is="'button'"
            type="button"
            class="reset-btn"
            @click="draftIds = []"
          >
            重置
          </component>
          <component
            :is="'button'"
            type="button"
            class="catalog-action apply-btn"
            @click="apply"
          >
            {{ applyLabel }}
          </component>
        </view>
      </template>
    </view>
  </CatalogPopup>

  <CatalogPopup
    :open="Boolean(confirmDeleteTag)"
    :title="confirmDeleteTag ? `删除「${confirmDeleteTag.name}」？` : ''"
    confirm-label="删除标签"
    :message="deleteMessage"
    :busy="busy"
    @update:open="onConfirmOpenChange"
    @confirm="confirmDelete"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import CatalogPopup from './CatalogPopup.vue'
import { ApiError } from '@/api/http'
import { createTag, deleteTag, renameTag } from '@/api/tags'
import {
  formatTagDeleteMessage,
  isValidTagName,
  MAX_TAG_NAME_LENGTH,
  normalizeTagName,
} from '@/domain/tags'
import type { Tag } from '@/domain/types'

const props = withDefaults(defineProps<{
  open: boolean
  tags: Tag[]
  selectedIds: string[]
  scope: 'items' | 'outfits'
  loadFailed?: boolean
  matchCount?: (draftIds: string[]) => number
}>(), {
  loadFailed: false,
})

const emit = defineEmits<{
  'update:open': [boolean]
  apply: [ids: string[]]
  'tags-changed': []
  'tag-deleted': [id: string]
  'retry-tags': []
}>()

const mode = ref<'filter' | 'manage'>('filter')
const draftIds = ref<string[]>([])
const newTagName = ref('')
const editingId = ref<string | null>(null)
const renameDraft = ref('')
const confirmDeleteTag = ref<Tag | null>(null)
const busy = ref(false)

watch(() => props.open, (isOpen) => {
  if (isOpen) {
    mode.value = 'filter'
    draftIds.value = [...props.selectedIds]
    newTagName.value = ''
    editingId.value = null
    renameDraft.value = ''
    confirmDeleteTag.value = null
  }
})

const deleteMessage = computed(() => {
  const tag = confirmDeleteTag.value
  return tag ? formatTagDeleteMessage(tag) : ''
})

const applyLabel = computed(() => {
  if (!props.matchCount) return '应用筛选'
  const count = props.matchCount(draftIds.value)
  return props.scope === 'outfits' ? `查看 ${count} 套搭配` : `查看 ${count} 件单品`
})

function onMainOpenChange(next: boolean) {
  if (!next && confirmDeleteTag.value) return
  emit('update:open', next)
}

function onConfirmOpenChange(next: boolean) {
  if (!next) confirmDeleteTag.value = null
}

function toggleMode() {
  mode.value = mode.value === 'manage' ? 'filter' : 'manage'
  editingId.value = null
}

function toggleDraft(id: string) {
  draftIds.value = draftIds.value.includes(id)
    ? draftIds.value.filter((entry) => entry !== id)
    : [...draftIds.value, id]
}

function apply() {
  emit('apply', [...draftIds.value])
  emit('update:open', false)
}

function onNewTagInput(event: Event) {
  newTagName.value = (event.target as HTMLInputElement | null)?.value ?? ''
}

function onRenameInput(event: Event) {
  renameDraft.value = (event.target as HTMLInputElement | null)?.value ?? ''
}

async function onCreateTag() {
  if (busy.value) return
  const cleaned = normalizeTagName(newTagName.value)
  if (!cleaned) return
  if (!isValidTagName(cleaned)) {
    uni.showToast({ title: `标签最多 ${MAX_TAG_NAME_LENGTH} 个字`, icon: 'none' })
    return
  }
  busy.value = true
  try {
    await createTag(cleaned)
    newTagName.value = ''
    emit('tags-changed')
  } catch (error) {
    if (error instanceof ApiError && error.code === 'tag_exists') {
      uni.showToast({ title: '已有同名标签', icon: 'none' })
    } else {
      uni.showToast({ title: '创建失败，请重试', icon: 'none' })
    }
  } finally {
    busy.value = false
  }
}

function startRename(tag: Tag) {
  editingId.value = tag.id
  renameDraft.value = tag.name
}

function cancelRename() {
  editingId.value = null
  renameDraft.value = ''
}

async function submitRename(id: string) {
  if (busy.value) return
  const cleaned = normalizeTagName(renameDraft.value)
  if (!cleaned) {
    uni.showToast({ title: '标签名称不能为空', icon: 'none' })
    return
  }
  if (!isValidTagName(cleaned)) {
    uni.showToast({ title: `标签最多 ${MAX_TAG_NAME_LENGTH} 个字`, icon: 'none' })
    return
  }
  busy.value = true
  try {
    await renameTag(id, cleaned)
    editingId.value = null
    renameDraft.value = ''
    emit('tags-changed')
  } catch (error) {
    if (error instanceof ApiError && error.code === 'tag_exists') {
      uni.showToast({ title: '已有同名标签', icon: 'none' })
    } else {
      uni.showToast({ title: '重命名失败，请重试', icon: 'none' })
    }
  } finally {
    busy.value = false
  }
}

function askDelete(tag: Tag) {
  confirmDeleteTag.value = tag
}

async function confirmDelete() {
  const target = confirmDeleteTag.value
  if (!target || busy.value) return
  busy.value = true
  try {
    await deleteTag(target.id)
    draftIds.value = draftIds.value.filter((entry) => entry !== target.id)
    confirmDeleteTag.value = null
    emit('tag-deleted', target.id)
    emit('tags-changed')
  } catch {
    uni.showToast({ title: '删除失败，请重试', icon: 'none' })
  } finally {
    busy.value = false
  }
}
</script>

<style lang="scss" scoped>
.mode-btn {
  min-height: 34px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.mode-btn:disabled {
  opacity: 0.45;
}

.filter-body,
.manage-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.filter-hint {
  color: var(--ink-3);
  font-size: var(--fs-label);
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--bg);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.filter-pill:active {
  transform: scale(0.95);
}

.filter-pill.on {
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
}

.pill-count {
  font-size: var(--fs-tab);
  font-variant-numeric: tabular-nums;
  opacity: 0.62;
}

.footer-actions {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 10px;
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.reset-btn {
  min-height: 46px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
}

.apply-btn {
  min-height: 46px;
  box-shadow: none;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tag-input,
.rename-input {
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
}

.tag-input:focus,
.rename-input:focus {
  border-color: var(--brand);
  background: var(--surface);
}

.rename-input {
  height: 36px;
}

.create-btn {
  flex: 0 0 auto;
  min-height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--brand);
  color: var(--on-brand);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
}

.create-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.manage-list {
  display: flex;
  flex-direction: column;
}

.manage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 0;
  border-top: 1px solid var(--line);
}

.manage-row:first-child {
  border-top: 0;
}

.tag-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.tag-name {
  color: var(--ink);
  font-size: var(--fs-body);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-usage {
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-variant-numeric: tabular-nums;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--bg);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.icon-btn.danger {
  background: var(--accent-soft);
}

.row-icon {
  width: 15px;
  height: 15px;
}

.rename-form {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.rename-save,
.rename-cancel {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-pill);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
}

.rename-save {
  background: var(--brand);
  color: var(--on-brand);
}

.rename-cancel {
  background: var(--canvas);
  color: var(--ink-2);
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 24px 0 12px;
  text-align: center;
}

.empty-text {
  color: var(--ink-2);
  font-size: var(--fs-action);
}

.empty-cta {
  min-height: 40px;
  padding: 0 18px;
  box-shadow: none;
}
</style>
