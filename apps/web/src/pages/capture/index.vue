<template>
  <view class="catalog-page capture-page">
    <CatalogPageHeader title="录入单品" @back="goBack" />

    <view v-if="!shot" class="upload-empty">
      <view class="upload-card garment-surface">
        <image class="upload-icon" src="/static/camera.svg" mode="aspectFit" aria-hidden="true" />
        <text class="upload-title">拍摄或导入衣物照片</text>
        <text class="upload-sub">AI 会自动去除背景，支持同时选择品类</text>
        <component :is="'button'" class="catalog-action upload-btn" @click="pickPhoto">
          拍照或选照片
        </component>
      </view>
    </view>

    <template v-else>
      <view class="shot" :class="{ 'garment-surface': previewUrl }">
        <view class="shot-pad">
          <image class="preview" :class="{ cutout: Boolean(previewUrl) }" :src="previewUrl || shot.url" mode="aspectFit" />
        </view>
        <CutoutProgress v-if="processing" />
        <component
          v-if="!processing"
          :is="'button'"
          class="floating-rephoto"
          :disabled="saving"
          @click="previewError === 'cutout' ? retryPreview() : pickPhoto()"
        >
          {{ previewError === 'cutout' ? '重新去背景' : '换一张' }}
        </component>
      </view>

      <view v-if="previewError" class="error-banner" role="alert">
        <text class="error-text">
          {{ previewError === 'photo' ? '无法读取这张照片，请换一张重试。' : '去背景失败，照片尚未保存，可重试或换照。' }}
        </text>
      </view>

      <section class="cat-section" aria-labelledby="capture-categories">
        <view class="cat-head">
          <h2 id="capture-categories">选择品类</h2>
          <text class="cat-hint">{{ picked ? '已选择' : '必选' }}</text>
        </view>
        <view class="cats">
          <component
            :is="'button'"
            v-for="def in CATEGORIES"
            :key="def.key"
            class="cat"
            :class="{ on: def.key === picked }"
            :aria-pressed="def.key === picked"
            @click="picked = def.key"
          >{{ def.label }}</component>
        </view>
      </section>

      <section class="tag-section" aria-labelledby="capture-tags">
        <view class="cat-head">
          <h2 id="capture-tags">标签</h2>
          <text class="cat-hint">{{ selectedTagIds.length ? `已选 ${selectedTagIds.length} 个` : '可选' }}</text>
        </view>
        <TagPicker
          v-model="selectedTagIds"
          :tags="tags"
          :busy="saving"
          :load-failed="tagsFailed"
          placeholder="输入新标签，回车创建并选中…"
          @tag-created="onTagCreated"
          @creating-change="creatingTag = $event"
          @retry="loadTags"
        />
      </section>

      <view class="actions">
        <component
          :is="'button'"
          class="catalog-action primary-save"
          :disabled="saving || creatingTag || !!previewError"
          @click="save('again')"
        >
          {{ saving ? '正在保存…' : (creatingTag ? '正在创建标签…' : '存好，再拍一件') }}
        </component>
        <component
          :is="'button'"
          class="secondary-save"
          :disabled="saving || creatingTag || !!previewError"
          @click="save('done')"
        >
          存好，回衣橱
        </component>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { getCurrentInstance, ref, shallowRef } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CutoutProgress from '@/components/CutoutProgress.vue'
import TagPicker from '@/components/TagPicker.vue'
import { createItem, previewItemCutout } from '@/api/items'
import { listTags } from '@/api/tags'
import { CATEGORIES } from '@/domain/categories'
import { waitForMinimumCutoutProgress } from '@/domain/cutoutProgress'
import { normalizeImage } from '@/domain/normalizeImage'
import { pickGarmentPhoto } from '@/domain/pickGarmentPhoto'
import type { Category, Tag } from '@/domain/types'

type Shot = { url: string; jpeg: Promise<Blob> }
const shot = shallowRef<Shot | null>(null)
const previewUrl = ref('')
const processing = ref(false)
const previewError = ref<'photo' | 'cutout' | null>(null)
let pendingPreview: Promise<boolean> | undefined
let previewRequest: AbortController | undefined
const picked = ref<Category | null>(null)
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const creatingTag = ref(false)
const selectedTagIds = ref<string[]>([])
const saving = ref(false)

const page = getCurrentInstance()?.proxy as { getOpenerEventChannel(): UniApp.EventChannel } | null | undefined
onLoad(() => page?.getOpenerEventChannel()?.once('photo', setPhoto))
onShow(loadTags)
onUnload(() => {
  clearPhoto()
})

async function loadTags() {
  const version = ++tagsVersion
  try {
    const freshTags = await listTags()
    if (version !== tagsVersion) return
    tags.value = freshTags
    tagsFailed.value = false
  } catch {
    if (version !== tagsVersion) return
    tagsFailed.value = true
  }
}

function onTagCreated(tag: Tag) {
  tagsVersion += 1
  tagsFailed.value = false
  if (!tags.value.some((entry) => entry.id === tag.id)) {
    tags.value = [...tags.value, tag]
  }
}

function clearPhoto() {
  previewRequest?.abort()
  previewRequest = undefined
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  if (shot.value) URL.revokeObjectURL(shot.value.url)
  previewUrl.value = ''
  shot.value = null
  picked.value = null
  selectedTagIds.value = []
  processing.value = false
  previewError.value = null
  pendingPreview = undefined
}

async function previewPhoto(source: Shot) {
  const request = new AbortController()
  previewRequest = request
  const startedAt = performance.now()
  processing.value = true
  previewError.value = null
  let failure: 'photo' | 'cutout' = 'photo'
  let image: Blob | null = null
  try {
    const jpeg = await source.jpeg
    if (request.signal.aborted) return false
    failure = 'cutout'
    image = await previewItemCutout(jpeg, request.signal)
  } catch {
    // Keep the draft available for recovery.
  }
  if (request.signal.aborted) return false
  await waitForMinimumCutoutProgress(startedAt)
  if (request.signal.aborted) return false
  if (image) previewUrl.value = URL.createObjectURL(image)
  previewError.value = image ? null : failure
  processing.value = false
  return Boolean(image)
}

function retryPreview() {
  if (shot.value && !processing.value && !saving.value) {
    pendingPreview = previewPhoto(shot.value)
  }
}

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/wardrobe/index' })
  }
}

function pickPhoto() {
  pickGarmentPhoto(setPhoto)
}

function setPhoto(file: Blob) {
  clearPhoto()
  const source = { url: URL.createObjectURL(file), jpeg: normalizeImage(file) }
  shot.value = source
  pendingPreview = previewPhoto(source)
}

async function save(next: 'again' | 'done') {
  const source = shot.value
  if (!source || saving.value || creatingTag.value) return
  if (!picked.value) {
    uni.showToast({ title: '请先选择品类', icon: 'none' })
    return
  }
  saving.value = true
  try {
    const category = picked.value
    const ready = await pendingPreview
    if (!ready || shot.value !== source) return
    await createItem({ jpeg: await source.jpeg, category, tagIds: selectedTagIds.value })
    if (shot.value !== source) return
  } catch {
    uni.showToast({ title: '照片保存失败，请重试', icon: 'none' })
    return
  } finally {
    saving.value = false
  }
  if (next === 'done') {
    goBack()
    return
  }
  uni.showToast({ title: '已存入衣橱', icon: 'none' })
  clearPhoto()
}
</script>

<style lang="scss" scoped>
.capture-page {
  max-width: 540px;
  padding-bottom: calc(28px + env(safe-area-inset-bottom, 0px));
}

.upload-empty {
  margin-top: var(--sp-4);
}

.upload-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 320px;
  padding: var(--sp-6);
  border: 1.5px dashed var(--line-strong);
  border-radius: 24px;
  text-align: center;
}

.upload-icon {
  width: 32px;
  height: 32px;
  opacity: 0.72;
  margin-bottom: 4px;
}

.upload-title {
  color: var(--ink);
  font-size: 17px;
  font-weight: 600;
}

.upload-sub {
  color: var(--ink-2);
  font-size: var(--fs-label);
}

.upload-btn {
  margin-top: 10px;
  min-width: 180px;
}

.shot {
  position: relative;
  aspect-ratio: 4 / 3;
  max-height: 40svh;
  margin-top: 6px;
  border: 1px solid var(--line);
  border-radius: 24px;
  background: var(--canvas);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}

.shot-pad {
  position: absolute;
  inset: 8%;
}

.preview {
  display: block;
  width: 100%;
  height: 100%;
}

.preview.cutout {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.10)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.06));
}

.floating-rephoto {
  position: absolute;
  right: 12px;
  bottom: 12px;
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid rgba(255, 255, 255, 0.75);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--ink);
  font: 500 13px/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
}

.floating-rephoto:disabled {
  opacity: 0.45;
  cursor: default;
}

.error-banner {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--accent-soft);
}

.error-text {
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: 500;
}

.cat-section,
.tag-section {
  margin-top: 20px;
}

.cat-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 12px;
}

.cat-head h2 {
  margin: 0;
  font: 600 16px/1.3 var(--font-display);
  letter-spacing: -0.015em;
}

.cat-hint {
  color: var(--ink-3);
  font-size: var(--fs-label);
}

.cats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.cat {
  min-height: 42px;
  padding: 0 20px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.cat:active {
  transform: scale(0.95);
}

.cat.on {
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
  box-shadow: var(--shadow-xs);
}

.actions {
  display: grid;
  gap: 10px;
  margin-top: 24px;
}

.primary-save {
  width: 100%;
  min-height: 48px;
}

.secondary-save {
  width: 100%;
  min-height: 48px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease;
}

.secondary-save:active:not(:disabled) {
  transform: scale(0.98);
  background: var(--canvas);
}

.actions button:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
