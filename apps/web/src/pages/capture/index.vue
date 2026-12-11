<template>
  <view class="catalog-page capture-page">
    <CatalogPageHeader title="录入单品" @back="goBack" />

    <view v-if="!shot" class="upload-empty">
      <view class="upload-card garment-surface">
        <image class="upload-icon" src="/static/camera.svg" mode="aspectFit" aria-hidden="true" />
        <text class="upload-title">拍摄或导入衣物照片</text>
        <text class="upload-sub">
          {{
            settingsStatus === 'loading'
              ? '正在读取衣橱设置…'
              : settingsStatus === 'failed'
                ? '暂时无法读取衣橱设置，请重试后再录入'
                : effectiveAiStudioDefault(settings)
                  ? '自动生成影棚平铺图并识别品类标签，上身照也适用'
                  : '自动去除背景，支持同时选择品类与标签'
          }}
        </text>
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
      <view class="shot" :class="{ 'garment-surface': Boolean(preview.url) }">
        <view class="shot-pad">
          <image
            class="preview"
            :class="{ cutout: Boolean(preview.url) }"
            :src="preview.url || shot.url"
            mode="aspectFit"
          />
        </view>
        <CutoutProgress v-if="isProcessing" :label="progressLabel" />
        <component
          v-if="!isProcessing"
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
          <text class="guided-title">{{ stripTitle }}</text>
          <text class="guided-sub">{{ stripSubtitle }}</text>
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
          <template v-else-if="isProcessing">
            <template v-if="preview.activeWork === 'studio'">
              <component
                v-if="settings.cutoutEnabled && !preview.priorReady"
                :is="'button'"
                type="button"
                class="strip-btn"
                @click="switchToLocalCutout"
              >
                改用本地抠图
              </component>
              <component
                :is="'button'"
                type="button"
                class="strip-btn"
                @click="cancelActiveWork"
              >
                取消
              </component>
            </template>
          </template>
          <template v-else-if="!settings.aiEnabled">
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
          <template v-else>
            <component
              v-if="settings.cutoutEnabled && (preview.state === 'idle' || preview.state === 'expired')"
              :is="'button'"
              type="button"
              class="strip-btn"
              :disabled="saving || !settingsReady"
              @click="switchToLocalCutout"
            >
              改用本地抠图
            </component>
            <component
              :is="'button'"
              type="button"
              class="strip-btn primary"
              :disabled="saving || !settingsReady"
              @click="onStudioAction"
            >
              {{ studioBtnLabel }}
            </component>
          </template>
        </view>
      </view>

      <view v-if="preview.state === 'expired'" class="notice-banner" role="status">
        <text class="notice-text">棚拍预览已过期，请重新生成{{ settings.cutoutEnabled ? '或改用本地抠图' : '' }}后再保存。</text>
      </view>

      <view v-else-if="preview.state === 'error'" class="error-banner" role="alert">
        <text class="error-text">{{ errorBannerText }}</text>
        <view class="error-actions">
          <component
            v-if="preview.errorKind === 'studio' && settings.cutoutEnabled"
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
            v-if="preview.errorKind === 'cutout' && settings.cutoutEnabled"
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

      <!-- 方案 C：暖灰 AI 识图建议横幅（采纳后收起为紧凑的 ✓ 已采纳状态） -->
      <view
        v-if="settings.aiEnabled && (recognizeState === 'running' || hasAiSuggestions)"
        class="ai-brief"
        :class="{ adopted: isAiAdopted }"
      >
        <text v-if="isAiAdopted" class="brief-adopted">✓ 已采纳 AI 识图建议</text>
        <template v-else>
          <view class="brief-copy">
            <text class="brief-eyebrow">AI 识图建议</text>
            <text v-if="recognizeState === 'running'" class="brief-text">
              正在分析单品品类与标签…
            </text>
            <text v-else class="brief-text">{{ aiBriefSummary }}</text>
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
          :disabled="!canSave"
          @click="save('again')"
        >
          {{ saving ? '正在保存…' : (creatingTag ? '正在创建标签…' : '存好，再拍一件') }}
        </component>
        <component
          :is="'button'"
          type="button"
          class="secondary-save"
          :disabled="!canSave"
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
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref, shallowRef } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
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
  isCurrentRequest,
  markPreviewExpired,
  pruneCreatedTagFromSuggestions,
  startNewPhoto,
  toggleSuggestedNewTag,
  type CapturePreviewMachine,
  type CaptureSettingsSnapshot,
} from '@/domain/captureState'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { waitForMinimumCutoutProgress } from '@/domain/cutoutProgress'
import { normalizeImage } from '@/domain/normalizeImage'
import { pickGarmentPhoto } from '@/domain/pickGarmentPhoto'
import { MAX_ENTITY_TAGS, tagNameKey } from '@/domain/tags'
import { effectiveAiStudioDefault, type Category, type ImageSource, type Tag, type WardrobeSettings } from '@/domain/types'

type Shot = { url: string; jpeg: Promise<Blob> }

const FALLBACK_SETTINGS: WardrobeSettings = {
  aiEnabled: false,
  aiProvider: null,
  aiStudioDefault: false,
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
const preview = ref<CapturePreviewMachine>(createInitialPreviewMachine())
let previewRequest: AbortController | undefined
let recognizeRequest: AbortController | undefined

const picked = ref<Category | null>(null)
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const creatingTag = ref(false)
const selectedTagIds = ref<string[]>([])
const saving = ref(false)
const confirmRegenOpen = ref(false)

const recognizeState = ref<'idle' | 'running' | 'done'>('idle')
const aiSuggestedCategory = ref<Category | null>(null)
const aiMatchedTagIds = ref<string[]>([])
const suggestedNewTags = ref<string[]>([])
const checkedNewTagNames = ref<string[]>([])

// 在 setup 阶段立即拉取设置，并与 onShow / eventChannel 共用同一个在途请求。
void settingsLoader.load()

const page = getCurrentInstance()?.proxy as { getOpenerEventChannel(): UniApp.EventChannel } | null | undefined
onLoad(() => page?.getOpenerEventChannel()?.once('photo', setPhoto))
onShow(() => {
  void settingsLoader.load({ force: true })
  void loadTags()
})
onUnload(() => {
  clearPhoto()
})

const isProcessing = computed(() => preview.value.state === 'processing')
const isReadyStudio = computed(() => preview.value.state === 'ready' && preview.value.source === 'studio')
const canSave = computed(() => canSavePreview(preview.value, saving.value, creatingTag.value))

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

const stripTitle = computed(() => {
  if (settingsStatus.value === 'loading') return '正在读取衣橱设置'
  if (settingsStatus.value === 'failed') return '无法读取衣橱设置'
  if (isProcessing.value) {
    return preview.value.activeWork === 'studio' ? '正在生成 AI 棚拍图' : '正在本地去背景'
  }
  if (!settings.value.aiEnabled) return 'AI 棚拍图'
  if (preview.value.state === 'idle') return '已取消当前生成'
  if (preview.value.state === 'expired') return '棚拍预览已过期'
  if (isReadyStudio.value) return '上身照或同框提取有偏差？'
  return '一键转为 AI 棚拍图'
})

const stripSubtitle = computed(() => {
  if (settingsStatus.value === 'loading') {
    return '读取完成后将按您的衣橱偏好自动处理照片'
  }
  if (settingsStatus.value === 'failed') {
    return '暂未获取到 AI 与抠图服务状态，请点击右侧重试'
  }
  if (isProcessing.value) {
    if (preview.value.activeWork === 'studio') {
      return settings.value.cutoutEnabled && !preview.value.priorReady
        ? '可随时取消或改用免费本地抠图'
        : '可随时取消，不会覆盖已有预览'
    }
    return '免费本地抠图中，可同时选择品类与标签'
  }
  if (!settings.value.aiEnabled) return '当前使用免费本地实拍抠图 · 需服务端配置 AI Key'
  if (preview.value.state === 'idle') {
    return settings.value.cutoutEnabled
      ? '可重新生成棚拍图（会消耗 AI 额度），或改用免费本地抠图'
      : '请重新生成 AI 棚拍图后再保存（会消耗 AI 额度）'
  }
  if (preview.value.state === 'expired') {
    return '请重新生成棚拍图后再保存（会消耗 AI 额度）'
  }
  if (picked.value) {
    return `将按所选品类「${categoryLabel(picked.value)}」定向提取（会消耗 AI 额度）`
  }
  return '默认提取主体衣物，先选品类可定向提取（会消耗 AI 额度）'
})

const studioBtnLabel = computed(() => {
  if (preview.value.state === 'error') return '重试棚拍'
  if (preview.value.state === 'expired') return '重新生成棚拍'
  if (preview.value.state === 'ready' && preview.value.source === 'studio') {
    return picked.value ? `按「${categoryLabel(picked.value)}」重生成` : '重生成棚拍'
  }
  if (preview.value.state === 'ready' && preview.value.source === 'cutout') {
    return picked.value ? `按「${categoryLabel(picked.value)}」转棚拍` : 'AI 转为棚拍图'
  }
  return '生成棚拍'
})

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
  aiSuggestedCategory.value = null
  aiMatchedTagIds.value = []
  suggestedNewTags.value = []
  checkedNewTagNames.value = []
}

async function runRecognize(source: Shot, photoGen: number) {
  abortRecognizeRequest()
  const controller = new AbortController()
  recognizeRequest = controller
  recognizeState.value = 'running'
  try {
    const jpeg = await source.jpeg
    if (controller.signal.aborted || preview.value.photoGen !== photoGen) return
    const result = await recognizeItem(jpeg, controller.signal)
    if (controller.signal.aborted || preview.value.photoGen !== photoGen) return
    aiSuggestedCategory.value = result.category
    aiMatchedTagIds.value = result.matchedTagIds
    // 剔除与衣橱中刚刚新建的标签重名的建议词
    const existingKeys = new Set(tags.value.map((tag) => tagNameKey(tag.name)))
    suggestedNewTags.value = result.suggestedNewTags.filter((name) => !existingKeys.has(tagNameKey(name)))
    recognizeState.value = 'done'
  } catch {
    if (controller.signal.aborted || preview.value.photoGen !== photoGen) return
    recognizeState.value = 'idle'
  } finally {
    if (recognizeRequest === controller) recognizeRequest = undefined
  }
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

async function dispatchAutoWorkForPhoto(source: Shot, gen: number, startWorkSeq: number) {
  const currentSettings = await settingsLoader.load()
  if (!currentSettings) return
  if (shot.value !== source || !canAutoDispatchPreview(preview.value, gen, startWorkSeq)) return

  if (effectiveAiStudioDefault(currentSettings)) {
    void runPreview('studio', source)
  } else if (currentSettings.cutoutEnabled) {
    void runPreview('cutout', source)
  } else {
    const failed = finishPreviewFailure(preview.value, gen, preview.value.workSeq, 'cutout')
    preview.value = failed.next
  }

  if (currentSettings.aiEnabled) {
    void runRecognize(source, gen)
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

async function setPhoto(file: Blob) {
  clearPhoto()
  const source: Shot = { url: URL.createObjectURL(file), jpeg: normalizeImage(file) }
  shot.value = source
  await dispatchAutoWorkForPhoto(source, preview.value.photoGen, preview.value.workSeq)
}

async function save(next: 'again' | 'done') {
  const source = shot.value
  if (!source || !canSave.value) return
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
    goBack()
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
