<template>
  <view class="catalog-page capture-page">
    <CatalogPageHeader :title="candidatePhoto ? '确认照片' : '录入单品'" @back="goBack" />

    <section v-if="candidatePhoto" ref="photoConfirmation" tabindex="-1" aria-label="确认照片">
      <div class="photo-confirm-preview garment-surface">
        <img
          :key="candidatePhoto.url"
          :src="candidatePhoto.url"
          :alt="candidateStatus === 'error' ? '' : '待确认的衣物照片'"
          @load="onCandidateImage($event, 'ready')"
          @error="onCandidateImage($event, 'error')"
        />
      </div>
      <p v-if="candidateStatus === 'error'" class="photo-confirm-error" role="alert">
        无法预览这张照片，请重新选择。
      </p>
      <div class="actions photo-confirm-actions">
        <component :is="'button'" type="button" class="photo-reselect" @click="pickPhoto">重新选</component>
        <component
          :is="'button'"
          type="button"
          class="catalog-action"
          :disabled="candidateStatus !== 'ready'"
          @click="confirmPhoto"
        >
          使用这张
        </component>
      </div>
    </section>

    <view v-else-if="!shot" class="upload-empty">
      <view class="upload-card garment-surface">
        <image class="upload-icon" src="/static/camera.svg" mode="aspectFit" aria-hidden="true" />
        <text class="upload-title">拍摄或导入衣物照片</text>
        <text class="upload-sub">{{ uploadGuideSubtitle }}</text>
        <component
          v-if="settingsStatus === 'failed'"
          :is="'button'"
          type="button"
          class="catalog-action upload-btn"
          @click="retryLoadSettings"
        >
          重试读取设置
        </component>
        <component
          v-else
          :is="'button'"
          type="button"
          class="catalog-action upload-btn"
          :disabled="!settingsReady"
          @click="pickPhoto"
        >
          {{ settingsReady ? '拍照或选照片' : '读取设置中…' }}
        </component>
      </view>
    </view>

    <template v-else>
      <view class="shot garment-surface">
        <view class="shot-pad" :class="{ original: !preview.url }">
          <image
            class="preview"
            :class="{ cutout: Boolean(preview.url) }"
            :src="preview.url || shot.url"
            mode="aspectFit"
          />
        </view>
        <CutoutProgress v-if="isProcessing" :label="progressLabel" />
        <span v-if="!preview.url" class="source-pill">原图</span>
        <component
          :is="'button'"
          type="button"
          class="floating-rephoto"
          :disabled="saving"
          @click="pickPhoto"
        >
          换一张
        </component>
      </view>

      <!-- 方案 C：画布下方定向操作条 -->
      <view class="guided-strip">
        <view class="guided-copy">
          <text class="guided-title">{{ stripCopy.title }}</text>
          <text class="guided-sub">{{ stripCopy.subtitle }}</text>
        </view>
        <view class="strip-actions">
          <template v-if="settingsStatus === 'loading'">
            <component :is="'button'" type="button" class="strip-btn muted" disabled>
              读取中…
            </component>
          </template>
          <template v-else-if="settingsStatus === 'failed'">
            <component :is="'button'" type="button" class="strip-btn primary" @click="retryLoadSettings">
              重试设置
            </component>
          </template>
          <template v-else-if="actionVisibility.showCancelStudio">
            <component
              :is="'button'"
              type="button"
              class="strip-btn"
              @click="cancelActiveWork"
            >
              取消
            </component>
          </template>
          <template v-else-if="actionVisibility.showStudioDisabledHint">
            <component
              :is="'button'"
              type="button"
              class="strip-btn muted"
              :disabled="saving || !settingsReady"
              @click="onStudioAction"
            >
              AI 转为棚拍图
            </component>
          </template>
          <template v-else-if="actionVisibility.showStudioAction">
            <component
              :is="'button'"
              type="button"
              class="strip-btn primary"
              :disabled="saving || !settingsReady"
              @click="onStudioAction"
            >
              {{ stripCopy.studioButtonLabel }}
            </component>
          </template>
        </view>
      </view>

      <view v-if="preview.state === 'expired'" class="notice-banner" role="status">
        <text class="notice-text">棚拍预览已过期，请重新生成后再保存。</text>
      </view>

      <view v-else-if="preview.state === 'error'" class="error-banner" role="alert">
        <text class="error-text">{{ errorBannerText }}</text>
        <view class="error-actions">
          <component
            v-if="actionVisibility.showLocalCutoutFallback"
            :is="'button'"
            type="button"
            class="inline-retry"
            :disabled="saving"
            @click="switchToLocalCutout"
          >
            改用本地抠图
          </component>
          <component
            v-if="preview.errorKind === 'studio' && settings.aiEnabled"
            :is="'button'"
            type="button"
            class="inline-retry"
            :disabled="saving"
            @click="onStudioAction"
          >
            重试棚拍
          </component>
          <component
            v-if="actionVisibility.showLocalCutoutRetry"
            :is="'button'"
            type="button"
            class="inline-retry"
            :disabled="saving"
            @click="switchToLocalCutout"
          >
            重新去背景
          </component>
        </view>
      </view>

      <!-- 方案 C：暖灰 AI 识图建议条（支持自动/手动触发、错误重试与采纳收起） -->
      <view
        v-if="settings.aiEnabled && showAiBrief"
        class="ai-brief"
        :class="{
          adopted: isAiAdopted,
          manual: recognizeState === 'idle',
          error: recognizeState === 'error',
        }"
        :role="recognizeState === 'error' ? 'alert' : undefined"
      >
        <text v-if="isAiAdopted" class="brief-adopted">✓ 已采纳 AI 识图建议</text>
        <template v-else-if="recognizeState === 'idle'">
          <view class="brief-copy">
            <text class="brief-eyebrow">AI 识图建议</text>
            <text class="brief-text">可识别品类并推荐标签（会消耗 AI 额度）</text>
          </view>
          <component
            :is="'button'"
            type="button"
            class="manual-recognize-btn"
            :disabled="saving || !settingsReady"
            @click="onManualRecognize"
          >
            开始识图
          </component>
        </template>
        <template v-else-if="recognizeState === 'error'">
          <view class="brief-copy">
            <text class="brief-eyebrow">AI 识图失败</text>
            <text class="brief-text">{{ recognizeErrorText }}</text>
          </view>
          <component
            v-if="recognizeErrorKind !== 'photo'"
            :is="'button'"
            type="button"
            class="inline-retry"
            :disabled="saving || !settingsReady"
            @click="onManualRecognize"
          >
            重试识图
          </component>
        </template>
        <template v-else>
          <view class="brief-copy">
            <text class="brief-eyebrow">AI 识图建议</text>
            <text v-if="recognizeState === 'running'" class="brief-text">
              正在分析单品品类与标签…
            </text>
            <text v-else-if="hasAiSuggestions" class="brief-text">{{ aiBriefSummary }}</text>
            <text v-else class="brief-text">未识别出明确的品类或标签，请手动选择</text>
          </view>
          <component
            v-if="recognizeState === 'done' && canOneTapAdopt"
            :is="'button'"
            type="button"
            class="adopt-btn"
            :disabled="saving"
            @click="adoptSuggestions"
          >
            一键采纳
          </component>
        </template>
      </view>

      <section class="cat-section" aria-labelledby="capture-categories">
        <view class="cat-head">
          <h2 id="capture-categories">选择品类</h2>
          <text class="cat-hint">{{ picked ? categoryLabel(picked) : '必选' }}</text>
        </view>
        <view class="cats">
          <component
            :is="'button'"
            v-for="def in CATEGORIES"
            :key="def.key"
            type="button"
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
          <text class="cat-hint">{{ tagSelectionHint }}</text>
        </view>

        <view v-if="suggestedNewTags.length" class="suggested-new-row">
          <text class="suggested-new-label">AI 建议新标签（点选后随单品创建）</text>
          <view class="suggested-pills">
            <component
              v-for="name in suggestedNewTags"
              :key="name"
              :is="'button'"
              type="button"
              class="new-tag-pill"
              :class="{ on: isNewTagChecked(name) }"
              :aria-pressed="isNewTagChecked(name)"
              :disabled="saving"
              @click="onToggleNewTag(name)"
            >
              {{ isNewTagChecked(name) ? '✓ ' : '+ ' }}{{ name }}
            </component>
          </view>
        </view>

        <TagPicker
          v-model="selectedTagIds"
          :tags="tags"
          :max-tags="existingTagMaxCount"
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
          type="button"
          class="catalog-action primary-save"
          :class="{ blocked: !canSave && !saving && !creatingTag }"
          :disabled="saving || creatingTag"
          :aria-disabled="!canSave"
          @click="save('again')"
        >
          {{ saving ? '正在保存…' : (creatingTag ? '正在创建标签…' : '存好，再拍一件') }}
        </component>
        <component
          :is="'button'"
          type="button"
          class="secondary-save"
          :class="{ blocked: !canSave && !saving && !creatingTag }"
          :disabled="saving || creatingTag"
          :aria-disabled="!canSave"
          @click="save('done')"
        >
          存好，回衣橱
        </component>
      </view>
    </template>

    <CatalogPopup
      v-model:open="confirmRegenOpen"
      title="重生成棚拍图？"
      confirm-label="重生成棚拍"
      :message="regenConfirmMessage"
      @confirm="confirmRegenerateStudio"
    />

    <CatalogPopup
      v-model:open="confirmLeaveOpen"
      :title="leavePrompt?.title ?? '确认离开？'"
      :confirm-label="leavePrompt?.confirmLabel ?? '仍要离开'"
      :message="leavePrompt?.message"
      @confirm="confirmLeave"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { onShow, onUnload } from '@dcloudio/uni-app'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CatalogPopup from '@/components/CatalogPopup.vue'
import CutoutProgress from '@/components/CutoutProgress.vue'
import TagPicker from '@/components/TagPicker.vue'
import { previewStudioShot, recognizeItem } from '@/api/ai'
import { ApiError, isAbortError, isUnauthorizedError } from '@/api/http'
import { createItem, previewItemCutout } from '@/api/items'
import { getSettings } from '@/api/settings'
import { listTags } from '@/api/tags'
import {
  adoptAiRecognition,
  beginPreviewWork,
  canAutoDispatchPreview,
  cancelPreviewWork,
  canSavePreview,
  createCaptureSettingsLoader,
  createInitialPreviewMachine,
  finishPreviewFailure,
  finishPreviewSuccess,
  getCaptureActionVisibility,
  getCaptureStripCopy,
  getSaveBlockedMessage,
  getUploadGuideSubtitle,
  isCurrentRequest,
  markPreviewExpired,
  pruneCreatedTagFromSuggestions,
  resolveAutoCapturePlan,
  shouldAbortBeforePhotoPick,
  startNewPhoto,
  toggleSuggestedNewTag,
  type CapturePreviewMachine,
  type CaptureSettingsSnapshot,
} from '@/domain/captureState'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { waitForMinimumCutoutProgress } from '@/domain/cutoutProgress'
import { normalizeImage } from '@/domain/normalizeImage'
import { createBrowserLeaveGuardEnv, createLeaveGuard, getCaptureLeavePrompt } from '@/domain/leaveGuard'
import { pickGarmentPhoto } from '@/domain/pickGarmentPhoto'
import { MAX_ENTITY_TAGS, tagNameKey } from '@/domain/tags'
import type { Category, ImageSource, Tag, WardrobeSettings } from '@/domain/types'

type Shot = { url: string; jpeg: Promise<Blob> }
type CandidatePhoto = { url: string; file: Blob }

const FALLBACK_SETTINGS: WardrobeSettings = {
  aiEnabled: false,
  aiProvider: null,
  aiStudioDefault: false,
  aiRecognizeDefault: true,
  cutoutEnabled: false,
}

const settingsSnapshot = ref<CaptureSettingsSnapshot>({
  status: 'loading',
  settings: null,
})
const settingsLoader = createCaptureSettingsLoader(getSettings, (snapshot) => {
  settingsSnapshot.value = snapshot
})
const settingsStatus = computed(() => settingsSnapshot.value.status)
const settingsReady = computed(() => settingsStatus.value === 'ready' && settingsSnapshot.value.settings !== null)
const settings = computed<WardrobeSettings>(() => settingsSnapshot.value.settings ?? FALLBACK_SETTINGS)
const shot = shallowRef<Shot | null>(null)
const candidatePhoto = shallowRef<CandidatePhoto | null>(null)
const candidateStatus = ref<'loading' | 'ready' | 'error'>('loading')
const photoConfirmation = ref<HTMLElement | null>(null)
let pageUnloaded = false
const preview = ref<CapturePreviewMachine>(createInitialPreviewMachine())
let previewRequest: AbortController | undefined
let recognizeRequest: AbortController | undefined

const picked = ref<Category | null>(null)
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
let tagsInFlight: Promise<void> | null = null
const creatingTag = ref(false)
const selectedTagIds = ref<string[]>([])
const saving = ref(false)
const confirmRegenOpen = ref(false)
const confirmLeaveOpen = ref(false)

const recognizeState = ref<'idle' | 'running' | 'done' | 'error'>('idle')
const recognizeTrigger = ref<'auto' | 'manual' | null>(null)
const recognizeErrorKind = ref<'photo' | 'ai' | null>(null)
const aiSuggestedCategory = ref<Category | null>(null)
const aiMatchedTagIds = ref<string[]>([])
const suggestedNewTags = ref<string[]>([])
const checkedNewTagNames = ref<string[]>([])

// 在 setup 阶段立即预加载设置与标签，并与 onShow 共用同一个在途请求。
void settingsLoader.load()
void loadTags()

onShow(() => {
  void settingsLoader.load({ force: true })
  void loadTags()
})
onUnload(() => {
  pageUnloaded = true
  leaveGuard.dispose()
  discardCandidatePhoto()
  clearPhoto()
})
watch(photoConfirmation, (element) => element?.focus(), { flush: 'post' })

const isProcessing = computed(() => preview.value.state === 'processing')
const isReadyStudio = computed(() => preview.value.state === 'ready' && preview.value.source === 'studio')
const canSave = computed(() => canSavePreview(preview.value, saving.value, creatingTag.value))
const saveBlockedMessage = computed(() => getSaveBlockedMessage(preview.value, settings.value))
const leavePrompt = computed(() =>
  getCaptureLeavePrompt({
    saving: saving.value,
    preview: preview.value,
    recognizeRunning: recognizeState.value === 'running',
  }),
)
const leaveGuard = createLeaveGuard({
  env: createBrowserLeaveGuardEnv(() => getCurrentPages().length > 1),
  onLeaveAttempt: () => {
    confirmRegenOpen.value = false
    confirmLeaveOpen.value = true
  },
})
watch(
  leavePrompt,
  (prompt) => {
    leaveGuard.sync(Boolean(prompt))
    if (!prompt) confirmLeaveOpen.value = false
  },
  { immediate: true },
)

const progressLabel = computed(() =>
  preview.value.activeWork === 'studio' ? '正在生成 AI 棚拍图…' : '正在本地去背景…',
)

const tagsById = computed(() => new Map(tags.value.map((tag) => [tag.id, tag])))
const liveMatchedTagIds = computed(() =>
  aiMatchedTagIds.value.filter((id) => tagsById.value.has(id)),
)
const existingTagMaxCount = computed(() =>
  Math.max(0, MAX_ENTITY_TAGS - checkedNewTagNames.value.length),
)
const hasAiSuggestions = computed(() =>
  Boolean(aiSuggestedCategory.value || liveMatchedTagIds.value.length || suggestedNewTags.value.length),
)
const canOneTapAdopt = computed(() =>
  Boolean(aiSuggestedCategory.value || liveMatchedTagIds.value.length),
)
const isAiAdopted = computed(() => {
  if (recognizeState.value !== 'done' || !canOneTapAdopt.value) return false
  const categoryMatched = !aiSuggestedCategory.value || picked.value === aiSuggestedCategory.value
  const tagsMatched = liveMatchedTagIds.value.every((id) => selectedTagIds.value.includes(id))
  return categoryMatched && tagsMatched
})

const aiBriefSummary = computed(() => {
  const parts: string[] = []
  if (aiSuggestedCategory.value) {
    parts.push(`品类「${categoryLabel(aiSuggestedCategory.value)}」`)
  }
  const matchedNames = liveMatchedTagIds.value
    .map((id) => tagsById.value.get(id)?.name)
    .filter((name): name is string => Boolean(name))
  if (matchedNames.length) {
    parts.push(`已有标签：${matchedNames.join('、')}`)
  }
  if (suggestedNewTags.value.length) {
    parts.push(`建议新词：${suggestedNewTags.value.join('、')}`)
  }
  return parts.join(' · ')
})

const regenConfirmMessage = computed(() =>
  picked.value
    ? `将按所选品类「${categoryLabel(picked.value)}」重新生成 AI 棚拍图并替换当前预览，会消耗 AI 额度。`
    : '将重新生成 AI 棚拍图并替换当前预览，会消耗 AI 额度。',
)

const tagSelectionHint = computed(() => {
  const existingCount = selectedTagIds.value.length
  const newCount = checkedNewTagNames.value.length
  if (!existingCount && !newCount) return '可选'
  if (newCount > 0) return `已选 ${existingCount} · 待建 ${newCount}`
  return `已选 ${existingCount} 个`
})

const uploadGuideSubtitle = computed(() =>
  getUploadGuideSubtitle(settingsStatus.value, settings.value),
)

const showAiBrief = computed(() => {
  if (!settingsReady.value || !settings.value.aiEnabled) return false
  if (recognizeState.value === 'idle') {
    return !(preview.value.state === 'error' && preview.value.errorKind === 'photo')
  }
  if (recognizeState.value === 'running' || recognizeState.value === 'error') return true
  return hasAiSuggestions.value || recognizeTrigger.value === 'manual'
})

const recognizeErrorText = computed(() =>
  recognizeErrorKind.value === 'photo'
    ? '无法读取这张照片，请换一张重试。'
    : '未能获取品类与标签建议，请重试或手动选择。',
)

const actionVisibility = computed(() =>
  getCaptureActionVisibility(preview.value, settings.value),
)

const stripCopy = computed(() =>
  getCaptureStripCopy({
    settingsStatus: settingsStatus.value,
    settings: settings.value,
    preview: preview.value,
    categoryName: picked.value ? categoryLabel(picked.value) : null,
  }),
)

const errorBannerText = computed(() => {
  if (preview.value.errorKind === 'photo') return '无法读取这张照片，请换一张重试。'
  if (preview.value.errorKind === 'studio') {
    return settings.value.cutoutEnabled
      ? 'AI 棚拍图生成失败，可重试或改用本地抠图。'
      : 'AI 棚拍图生成失败，请重试或换一张照片。'
  }
  return '去背景失败，照片尚未保存，可重试或换照。'
})

function revokeObjectUrl(url: string | null | undefined) {
  if (url) URL.revokeObjectURL(url)
}

async function loadTags() {
  if (tagsInFlight) return tagsInFlight
  const version = ++tagsVersion
  const pending = (async () => {
    try {
      const freshTags = await listTags()
      if (version !== tagsVersion) return
      tags.value = freshTags
      tagsFailed.value = false
    } catch {
      if (version !== tagsVersion) return
      tagsFailed.value = true
    }
  })().finally(() => {
    if (tagsInFlight === pending) tagsInFlight = null
  })
  tagsInFlight = pending
  return pending
}

function onTagCreated(tag: Tag) {
  tagsVersion += 1
  tagsFailed.value = false
  if (!tags.value.some((entry) => entry.id === tag.id)) {
    tags.value = [...tags.value, tag]
  }
  const pruned = pruneCreatedTagFromSuggestions(tag, {
    suggestedNewTags: suggestedNewTags.value,
    checkedNewTagNames: checkedNewTagNames.value,
    selectedTagIds: selectedTagIds.value,
  })
  suggestedNewTags.value = pruned.suggestedNewTags
  checkedNewTagNames.value = pruned.checkedNewTagNames
  selectedTagIds.value = pruned.selectedTagIds
}

function isNewTagChecked(name: string): boolean {
  const key = tagNameKey(name)
  return checkedNewTagNames.value.some((entry) => tagNameKey(entry) === key)
}

function onToggleNewTag(name: string) {
  if (saving.value) return
  const result = toggleSuggestedNewTag(name, {
    selectedTagIds: selectedTagIds.value,
    checkedNewTagNames: checkedNewTagNames.value,
  })
  if (result.limitReached) {
    uni.showToast({ title: `最多添加 ${MAX_ENTITY_TAGS} 个标签`, icon: 'none' })
    return
  }
  checkedNewTagNames.value = result.nextChecked
}

function adoptSuggestions() {
  if (saving.value) return
  const adopted = adoptAiRecognition({
    currentCategory: picked.value,
    suggestedCategory: aiSuggestedCategory.value,
    selectedTagIds: selectedTagIds.value,
    checkedNewTagNames: checkedNewTagNames.value,
    matchedTagIds: aiMatchedTagIds.value,
    availableTagIds: new Set(tags.value.map((tag) => tag.id)),
  })
  picked.value = adopted.category
  selectedTagIds.value = adopted.selectedTagIds
  if (adopted.truncated) {
    uni.showToast({ title: `已按上限 ${MAX_ENTITY_TAGS} 个标签采纳`, icon: 'none' })
  }
}

function abortPreviewRequest() {
  previewRequest?.abort()
  previewRequest = undefined
}

function abortRecognizeRequest() {
  recognizeRequest?.abort()
  recognizeRequest = undefined
  if (recognizeState.value === 'running') {
    recognizeState.value = 'idle'
    recognizeTrigger.value = null
    recognizeErrorKind.value = null
  }
}

function clearPhoto() {
  abortPreviewRequest()
  abortRecognizeRequest()
  revokeObjectUrl(preview.value.url)
  if (preview.value.priorReady && preview.value.priorReady.url !== preview.value.url) {
    revokeObjectUrl(preview.value.priorReady.url)
  }
  if (shot.value) revokeObjectUrl(shot.value.url)
  preview.value = startNewPhoto(preview.value)
  shot.value = null
  picked.value = null
  selectedTagIds.value = []
  recognizeState.value = 'idle'
  recognizeTrigger.value = null
  recognizeErrorKind.value = null
  aiSuggestedCategory.value = null
  aiMatchedTagIds.value = []
  suggestedNewTags.value = []
  checkedNewTagNames.value = []
}

async function runRecognize(source: Shot, photoGen: number, trigger: 'auto' | 'manual') {
  abortRecognizeRequest()
  const controller = new AbortController()
  recognizeRequest = controller
  recognizeTrigger.value = trigger
  recognizeErrorKind.value = null
  recognizeState.value = 'running'
  aiSuggestedCategory.value = null
  aiMatchedTagIds.value = []
  suggestedNewTags.value = []
  checkedNewTagNames.value = []
  let failureKind: 'photo' | 'ai' = 'photo'
  try {
    const jpeg = await source.jpeg
    if (controller.signal.aborted || preview.value.photoGen !== photoGen) return
    failureKind = 'ai'
    const result = await recognizeItem(jpeg, controller.signal)
    if (controller.signal.aborted || preview.value.photoGen !== photoGen) return
    aiSuggestedCategory.value = result.category
    aiMatchedTagIds.value = result.matchedTagIds
    // 剔除与衣橱中刚刚新建的标签重名的建议词
    const existingKeys = new Set(tags.value.map((tag) => tagNameKey(tag.name)))
    suggestedNewTags.value = result.suggestedNewTags.filter((name) => !existingKeys.has(tagNameKey(name)))
    recognizeState.value = 'done'
  } catch (error) {
    if (controller.signal.aborted || isAbortError(error) || preview.value.photoGen !== photoGen) return
    if (isUnauthorizedError(error)) return
    recognizeErrorKind.value = failureKind
    recognizeState.value = 'error'
  } finally {
    if (recognizeRequest === controller) recognizeRequest = undefined
  }
}

function onManualRecognize() {
  if (saving.value || !shot.value || !settingsReady.value || !settings.value.aiEnabled) return
  if (recognizeState.value === 'running') return
  void runRecognize(shot.value, preview.value.photoGen, 'manual')
}

async function runPreview(kind: ImageSource, source: Shot, category?: Category) {
  abortPreviewRequest()
  const next = beginPreviewWork(preview.value, kind)
  preview.value = next
  const photoGen = next.photoGen
  const workSeq = next.workSeq
  const controller = new AbortController()
  previewRequest = controller
  const startedAt = performance.now()

  let failureKind: 'photo' | 'cutout' | 'studio' = 'photo'
  try {
    const jpeg = await source.jpeg
    if (controller.signal.aborted || !isCurrentRequest(preview.value, photoGen, workSeq)) return
    failureKind = kind

    let blob: Blob
    let studioToken: string | null = null
    if (kind === 'studio') {
      const result = await previewStudioShot(jpeg, { category, signal: controller.signal })
      blob = result.blob
      studioToken = result.studioToken
    } else {
      blob = await previewItemCutout(jpeg, controller.signal)
    }

    if (controller.signal.aborted || !isCurrentRequest(preview.value, photoGen, workSeq)) return
    await waitForMinimumCutoutProgress(startedAt)
    if (controller.signal.aborted || !isCurrentRequest(preview.value, photoGen, workSeq)) return

    const url = URL.createObjectURL(blob)
    const outcome = finishPreviewSuccess(preview.value, photoGen, workSeq, {
      url,
      source: kind,
      studioToken,
    })
    preview.value = outcome.next
    revokeObjectUrl(outcome.revokeUrl)
  } catch (error) {
    if (controller.signal.aborted || isAbortError(error) || !isCurrentRequest(preview.value, photoGen, workSeq)) {
      return
    }
    if (isUnauthorizedError(error)) return
    await waitForMinimumCutoutProgress(startedAt)
    if (controller.signal.aborted || !isCurrentRequest(preview.value, photoGen, workSeq)) return
    const outcome = finishPreviewFailure(preview.value, photoGen, workSeq, failureKind)
    preview.value = outcome.next
    revokeObjectUrl(outcome.revokeUrl)
  } finally {
    if (previewRequest === controller) previewRequest = undefined
  }
}

function cancelActiveWork() {
  if (!isProcessing.value) return
  abortPreviewRequest()
  preview.value = cancelPreviewWork(preview.value)
}

function onStudioAction() {
  if (saving.value || !shot.value || !settingsReady.value) return
  if (!settings.value.aiEnabled) {
    uni.showToast({ title: '请先在服务端配置 AI Key', icon: 'none' })
    return
  }
  if (isReadyStudio.value) {
    confirmRegenOpen.value = true
    return
  }
  void runPreview('studio', shot.value, picked.value ?? undefined)
}

function confirmRegenerateStudio() {
  confirmRegenOpen.value = false
  if (saving.value || !shot.value || !settingsReady.value) return
  void runPreview('studio', shot.value, picked.value ?? undefined)
}

function switchToLocalCutout() {
  if (saving.value || !shot.value || !settingsReady.value) return
  if (!settings.value.cutoutEnabled) {
    uni.showToast({ title: '当前未配置本地抠图服务', icon: 'none' })
    return
  }
  void runPreview('cutout', shot.value)
}

function performLeave() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/wardrobe/index' })
  }
}

function goBack() {
  if (candidatePhoto.value) {
    discardCandidatePhoto()
    return
  }
  if (leavePrompt.value) {
    confirmRegenOpen.value = false
    confirmLeaveOpen.value = true
    return
  }
  leaveGuard.leaveImmediately(performLeave)
}

function confirmLeave() {
  confirmLeaveOpen.value = false
  abortPreviewRequest()
  abortRecognizeRequest()
  leaveGuard.leaveImmediately(performLeave)
}

function pickPhoto() {
  if (saving.value) return
  if (shouldAbortBeforePhotoPick(preview.value)) cancelActiveWork()
  pickGarmentPhoto((file) => {
    if (pageUnloaded) return
    discardCandidatePhoto()
    candidateStatus.value = 'loading'
    candidatePhoto.value = { url: URL.createObjectURL(file), file }
  })
}

function discardCandidatePhoto() {
  if (!candidatePhoto.value) return
  revokeObjectUrl(candidatePhoto.value.url)
  candidatePhoto.value = null
}

function onCandidateImage(event: Event, status: 'ready' | 'error') {
  const image = event.target as HTMLImageElement
  if (image.src === candidatePhoto.value?.url) candidateStatus.value = status
}

function confirmPhoto() {
  const photo = candidatePhoto.value
  if (!photo || candidateStatus.value !== 'ready') return
  candidatePhoto.value = null
  void setPhoto(photo)
}

async function dispatchAutoWorkForPhoto(source: Shot, gen: number, startWorkSeq: number) {
  const currentSettings = await settingsLoader.load()
  if (!currentSettings) return
  if (shot.value !== source || !canAutoDispatchPreview(preview.value, gen, startWorkSeq)) return

  const plan = resolveAutoCapturePlan(currentSettings)
  if (plan.previewWork) {
    void runPreview(plan.previewWork, source)
  } else if (plan.previewError) {
    const failed = finishPreviewFailure(preview.value, gen, preview.value.workSeq, plan.previewError)
    preview.value = failed.next
  }

  if (plan.runRecognize) {
    void runRecognize(source, gen, 'auto')
  }
}

async function retryLoadSettings() {
  const currentSource = shot.value
  const gen = preview.value.photoGen
  const startWorkSeq = preview.value.workSeq
  const fresh = await settingsLoader.load({ force: true })
  if (!fresh) {
    uni.showToast({ title: '读取衣橱设置失败，请稍后重试', icon: 'none' })
    return
  }
  if (currentSource && shot.value === currentSource && canAutoDispatchPreview(preview.value, gen, startWorkSeq)) {
    await dispatchAutoWorkForPhoto(currentSource, gen, startWorkSeq)
  }
}

async function setPhoto(photo: CandidatePhoto) {
  clearPhoto()
  const source: Shot = { url: photo.url, jpeg: normalizeImage(photo.file) }
  shot.value = source
  const gen = preview.value.photoGen
  const startWorkSeq = preview.value.workSeq
  void source.jpeg.catch(() => {
    if (shot.value !== source || preview.value.photoGen !== gen) return
    if (preview.value.state === 'idle' && preview.value.workSeq === startWorkSeq) {
      const outcome = finishPreviewFailure(preview.value, gen, startWorkSeq, 'photo')
      preview.value = outcome.next
      revokeObjectUrl(outcome.revokeUrl)
    }
  })
  await dispatchAutoWorkForPhoto(source, gen, startWorkSeq)
}

async function save(next: 'again' | 'done') {
  const source = shot.value
  if (!source || saving.value || creatingTag.value) return
  if (!canSave.value) {
    uni.showToast({ title: saveBlockedMessage.value ?? '请先生成透明成图后再保存', icon: 'none' })
    return
  }
  if (!picked.value) {
    uni.showToast({ title: '请先选择品类', icon: 'none' })
    return
  }
  // 保存绝不等待未完成的识图请求
  abortRecognizeRequest()
  saving.value = true
  const hadNewTags = checkedNewTagNames.value.length > 0
  try {
    const category = picked.value
    const studioPreviewToken =
      preview.value.source === 'studio' ? (preview.value.studioToken ?? undefined) : undefined
    await createItem({
      jpeg: await source.jpeg,
      category,
      tagIds: selectedTagIds.value,
      studioPreviewToken,
      newTagNames: checkedNewTagNames.value.length ? checkedNewTagNames.value : undefined,
    })
    if (shot.value !== source) return
  } catch (error) {
    if (isUnauthorizedError(error)) return
    if (error instanceof ApiError && error.code === 'studio_preview_expired') {
      preview.value = markPreviewExpired(preview.value)
      uni.showToast({ title: '棚拍预览已过期，请重新生成', icon: 'none' })
    } else if (error instanceof ApiError && error.code === 'studio_preview_in_use') {
      uni.showToast({ title: '正在保存中，请稍候', icon: 'none' })
    } else if (error instanceof ApiError && error.code === 'too_many_tags') {
      uni.showToast({ title: `最多添加 ${MAX_ENTITY_TAGS} 个标签`, icon: 'none' })
    } else {
      uni.showToast({ title: '照片保存失败，请重试', icon: 'none' })
    }
    return
  } finally {
    saving.value = false
  }

  if (next === 'done') {
    leaveGuard.leaveImmediately(performLeave)
    return
  }
  uni.showToast({ title: '已存入衣橱', icon: 'none' })
  clearPhoto()
  if (hadNewTags) void loadTags()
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

.photo-confirm-preview {
  box-sizing: border-box;
  height: clamp(160px, 60svh, 560px);
  margin-top: 6px;
  padding: 9px;
  border: 1px solid var(--line);
  border-radius: 24px;
  overflow: hidden;
}

.photo-confirm-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.photo-confirm-error {
  margin: 12px 0 0;
  color: var(--ink-2);
  font-size: var(--fs-body);
}

.actions.photo-confirm-actions {
  grid-template-columns: 1fr 1fr;
  margin-top: 12px;
}

.photo-confirm-actions .catalog-action {
  width: 100%;
}

.shot {
  position: relative;
  aspect-ratio: 1 / 1;
  max-height: 44svh;
  margin-top: 6px;
  border: 1px solid var(--line);
  border-radius: 24px;
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}

.shot-pad {
  position: absolute;
  inset: 8%;
  z-index: 1;
}

.shot-pad.original {
  inset: 0;
}

.shot :deep(.cutout-progress) {
  z-index: 2;
}

.preview {
  display: block;
  width: 100%;
  height: 100%;
}

.preview.cutout {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.10)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.06));
}

.source-pill {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--ink-2);
  font: 500 var(--fs-tab)/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  pointer-events: none;
}

.floating-rephoto {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 3;
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid rgba(255, 255, 255, 0.75);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--ink);
  font: 500 var(--fs-label)/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
}

.floating-rephoto:disabled {
  opacity: 0.45;
  cursor: default;
}

.guided-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--shadow-xs);
}

.guided-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.guided-title {
  color: var(--ink);
  font-size: var(--fs-action);
  font-weight: 600;
}

.guided-sub {
  color: var(--ink-2);
  font-size: var(--fs-label);
  line-height: 1.4;
}

.strip-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.strip-btn {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 13px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
  white-space: nowrap;
  transition: transform 0.15s var(--ease-out), opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.strip-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.strip-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.strip-btn.primary {
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
}

.strip-btn.muted {
  color: var(--ink-3);
  background: var(--bg);
}

.notice-banner {
  margin-top: 10px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--canvas);
}

.notice-text {
  color: var(--ink-2);
  font-size: var(--fs-label);
  font-weight: 500;
}

.error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--accent-soft);
}

.error-text {
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: 500;
}

.error-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.inline-retry {
  flex: 0 0 auto;
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(200, 75, 49, 0.28);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--accent);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
}

.ai-brief {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding: 12px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 16px;
  background: var(--canvas);
}

.ai-brief.adopted {
  padding: 10px 14px;
  border-color: var(--line);
}

.ai-brief.manual {
  padding: 10px 14px;
}

.ai-brief.error {
  border-color: transparent;
  background: var(--accent-soft);
}

.ai-brief.error .brief-eyebrow,
.ai-brief.error .brief-text {
  color: var(--accent);
}

.manual-recognize-btn {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 13px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
  white-space: nowrap;
  transition: transform 0.15s var(--ease-out), opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.manual-recognize-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.manual-recognize-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.brief-adopted {
  color: var(--ink-2);
  font-size: var(--fs-label);
  font-weight: 500;
}

.brief-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.brief-eyebrow {
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.brief-text {
  color: var(--ink);
  font-size: var(--fs-label);
  font-weight: 500;
  line-height: 1.45;
}

.adopt-btn {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 13px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--brand);
  color: var(--on-brand);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
}

.adopt-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.cat-section,
.tag-section {
  margin-top: 18px;
}

.cat-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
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
  gap: 8px;
}

.cat {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-label)/1 var(--font-display);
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

.suggested-new-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.suggested-new-label {
  color: var(--ink-3);
  font-size: var(--fs-label);
}

.suggested-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.new-tag-pill {
  min-height: 36px;
  padding: 0 14px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-label)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.new-tag-pill:active:not(:disabled) {
  transform: scale(0.95);
}

.new-tag-pill.on {
  border-style: solid;
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
}

.new-tag-pill:disabled {
  opacity: 0.45;
  cursor: default;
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

.secondary-save,
.photo-reselect {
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

.secondary-save:active:not(:disabled):not(.blocked),
.photo-reselect:active {
  transform: scale(0.98);
  background: var(--canvas);
}

.primary-save.blocked:active {
  transform: none;
}

.actions button:disabled,
.actions button.blocked {
  opacity: 0.45;
  cursor: default;
}
</style>
