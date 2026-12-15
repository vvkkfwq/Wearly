<template>
  <view class="catalog-page item-page">
    <CatalogPageHeader
      title="单品"
      :menu-label="item && !item.archived ? '单品操作' : undefined"
      :menu-disabled="isBusy"
      @back="goBack"
      @menu="openMenu"
    />

    <template v-if="item">
      <view class="hero garment-surface">
        <view
          v-if="heroShimmerActive"
          class="shimmer-overlay hero-shimmer"
          :class="{ done: heroSettled }"
          aria-hidden="true"
        />
        <view class="hero-pad">
          <GarmentImage :item="item" eager @settled="onItemSettled" />
        </view>
        <CutoutProgress v-if="showProgress" :label="progressLabel" />
        <view v-if="item.archived" class="archived-pill">已移出衣橱</view>
      </view>

      <!-- 方案 C：主图下方紧凑棚拍操作条（未归档且有 .jpg 原图时展示） -->
      <view v-if="item.canGenerateStudio" class="guided-strip">
        <view class="guided-copy">
          <text class="guided-title">
            {{ item.imageSource === 'studio' ? '当前展示 AI 棚拍图' : '当前展示本地实拍抠图' }}
          </text>
          <text v-if="!settings.aiEnabled" class="guided-sub">
            请先在服务端配置 AI Key 以生成棚拍图
          </text>
          <text v-else-if="workState.canCancel && workState.mode === 'studio'" class="guided-sub">
            正在按「{{ categoryLabel(item.category) }}」生成棚拍图，可随时取消
          </text>
          <text v-else-if="item.imageSource !== 'studio'" class="guided-sub">
            将按「{{ categoryLabel(item.category) }}」生成（会消耗 AI 额度）
          </text>
        </view>
        <component
          v-if="workState.canCancel && workState.mode === 'studio'"
          :is="'button'"
          type="button"
          class="strip-btn"
          @click="cancelActiveWork('已取消，保留当前图片。')"
        >
          取消
        </component>
        <component
          v-else
          :is="'button'"
          type="button"
          class="strip-btn"
          :class="{ primary: settings.aiEnabled, muted: !settings.aiEnabled }"
          :disabled="isBusy"
          @click="onGenerateStudio"
        >
          {{ item.imageSource === 'studio' ? '重生成棚拍' : '转为棚拍图' }}
        </component>
      </view>

      <view v-if="workState.studioError" class="error-banner" role="alert">
        <text class="error-text">棚拍图生成失败，已保留原有成图，可随时重试。</text>
      </view>
      <view v-else-if="workState.cancelNotice" class="notice-banner" role="status">
        <text class="notice-text">{{ workState.cancelNotice }}</text>
      </view>

      <view class="action-row">
        <component
          v-if="!item.archived"
          :is="'button'"
          type="button"
          class="catalog-action primary-cta"
          :disabled="isBusy"
          @click="styleWithItem"
        >
          <image class="action-icon" src="/static/sparkles.svg" mode="aspectFit" aria-hidden="true" />
          用这件搭配
        </component>
        <component
          v-if="workState.canCancel && workState.mode === 'replacePhoto'"
          :is="'button'"
          type="button"
          class="secondary-cta"
          :class="{ full: item.archived }"
          @click="cancelActiveWork('已取消换照，保留原来的照片。')"
        >
          取消换照
        </component>
        <component
          v-else
          :is="'button'"
          type="button"
          class="secondary-cta"
          :class="{ full: item.archived }"
          :disabled="isBusy"
          @click="changePhoto"
        >
          <image class="secondary-icon" src="/static/camera.svg" mode="aspectFit" aria-hidden="true" />
          换照片
        </component>
      </view>

      <view class="info-card">
        <component :is="'button'" type="button" class="info-row" :disabled="isBusy" @click="changeCategory">
          <span class="info-label">品类</span>
          <span class="info-value">{{ categoryLabel(item.category) }}</span>
        </component>

        <component
          v-if="!item.archived"
          :is="'button'"
          type="button"
          class="info-row tag-row"
          @click="tagsFailed ? refreshTags() : openTagPicker()"
        >
          <span class="info-label">标签</span>
          <span class="info-value tag-value">
            <span v-if="tagsFailed" class="tag-placeholder">标签加载失败，点此重试</span>
            <span v-else-if="itemTags.length" class="tag-chips">
              <span v-for="tag in itemTags" :key="tag.id" class="tag-chip">{{ tag.name }}</span>
            </span>
            <span v-else class="tag-placeholder">添加标签</span>
          </span>
        </component>
        <view v-else class="info-row tag-row readonly">
          <span class="info-label">标签</span>
          <span class="tag-chips">
            <span v-if="tagsFailed" class="tag-placeholder">标签暂不可用</span>
            <span v-else-if="itemTags.length" v-for="tag in itemTags" :key="tag.id" class="tag-chip">{{ tag.name }}</span>
            <span v-else class="tag-placeholder">无标签</span>
          </span>
        </view>
      </view>

      <section class="linked-section" aria-labelledby="linked-outfits-heading">
        <view class="section-head">
          <h2 id="linked-outfits-heading">关联搭配</h2>
          <text class="section-count">{{ usedInRows.length }} 套</text>
        </view>

        <template v-if="usedInRows.length">
          <view class="linked-grid">
            <OutfitCard
              v-for="(row, index) in renderedUsedInRows"
              :key="row.outfit.id"
              :items="row.items"
              :favorite="row.outfit.favorite"
              :eager="index < 4"
              @select="openOutfit(row.outfit.id)"
            />
          </view>
          <ProgressiveSentinel
            ref="linkedSentinelRef"
            :has-more="hasMoreUsedIn"
            :manual-fallback="manualFallback"
            @load-more="loadMoreUsedIn"
          >
            <SkeletonCards class="more-linked" :count="moreLinkedCount" compact aria-hidden="true" />
          </ProgressiveSentinel>
        </template>
        <view v-else class="linked-empty">
          <text class="t-label">还没有包含这件单品的搭配</text>
        </view>
      </section>
    </template>

    <view v-else class="detail-skeleton" aria-hidden="true">
      <view class="hero garment-surface">
        <view class="shimmer-overlay" />
      </view>
      <view class="skel-actions">
        <view class="skel-btn primary" />
        <view class="skel-btn secondary" />
      </view>
      <view class="skel-info-card">
        <view class="shimmer-overlay" />
      </view>
    </view>

    <CatalogPopup
      v-model:open="popupOpen"
      :title="popupTitle"
      :confirm-label="popupConfirmLabel"
      :message="popupMessage"
      :busy="archiving || localRetryBusy"
      @confirm="onPopupConfirm"
    >
      <div v-if="panel === 'category'" class="popup-choices categories">
        <component
          :is="'button'"
          v-for="def in CATEGORIES"
          :key="def.key"
          type="button"
          class="popup-choice"
          :aria-pressed="def.key === item?.category"
          @click="selectCategory(def.key)"
        >{{ def.label }}</component>
      </div>
      <div v-else-if="panel === 'menu'" class="popup-choices">
        <component :is="'button'" type="button" class="popup-choice" @click="panel = 'category'">修改品类</component>
        <component :is="'button'" type="button" class="popup-choice" @click="openTagPickerFromMenu">编辑标签</component>
        <component
          v-if="item?.canRetryCutout"
          :is="'button'"
          type="button"
          class="popup-choice"
          @click="panel = 'retryCutout'"
        >
          {{ item.imageSource === 'studio' ? '改用本地重新去背景' : '重新本地去背景' }}
        </component>
        <component :is="'button'" type="button" class="popup-choice destructive" @click="panel = 'archive'">移出衣橱</component>
      </div>
    </CatalogPopup>

    <TagPickerPopup
      v-model:open="tagPickerOpen"
      title="单品标签"
      :tags="tags"
      :model-value="item?.tagIds ?? []"
      :auto-close="false"
      :busy="savingTags"
      :load-failed="tagsFailed"
      @update:model-value="saveItemTags"
      @tag-created="onTagCreated"
      @retry="refreshTags"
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
import { computed, ref, watch } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import { generateItemStudio } from '@/api/ai'
import { isAbortError, isUnauthorizedError } from '@/api/http'
import { getItem, listItems, replaceItemPhoto, retryItemCutout, updateItem } from '@/api/items'
import { listOutfits } from '@/api/outfits'
import { getSettings } from '@/api/settings'
import { listTags } from '@/api/tags'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { waitForMinimumCutoutProgress } from '@/domain/cutoutProgress'
import {
  createDetailWorkController,
  createInitialDetailWorkState,
  type DetailWorkState,
} from '@/domain/detailWork'
import { createBrowserLeaveGuardEnv, createLeaveGuard, getDetailLeavePrompt } from '@/domain/leaveGuard'
import { remainingBatchPreviewCount } from '@/domain/progressiveList'
import { resolveTags } from '@/domain/tags'
import { useCutoutPolling } from '@/domain/useCutoutPolling'
import { useItemImageLoading } from '@/domain/useImageLoading'
import { useProgressiveList } from '@/domain/useProgressiveList'
import CatalogPopup from '@/components/CatalogPopup.vue'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CutoutProgress from '@/components/CutoutProgress.vue'
import GarmentImage from '@/components/GarmentImage.vue'
import OutfitCard from '@/components/OutfitCard.vue'
import ProgressiveSentinel from '@/components/ProgressiveSentinel.vue'
import SkeletonCards from '@/components/SkeletonCards.vue'
import TagPickerPopup from '@/components/TagPickerPopup.vue'
import type { Category, Item, Outfit, Tag, WardrobeSettings } from '@/domain/types'

const id = ref('')
const item = ref<Item | null>(null)
const settings = ref<WardrobeSettings>({
  aiEnabled: false,
  aiProvider: null,
  aiStudioDefault: false,
  aiRecognizeDefault: true,
  cutoutEnabled: true,
})
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const tagPickerOpen = ref(false)
const savingTags = ref(false)
const workState = ref<DetailWorkState>(createInitialDetailWorkState())
const localRetryBusy = ref(false)
const workController = createDetailWorkController({
  waitMinProgress: waitForMinimumCutoutProgress,
  isAbortError,
  isUnauthorizedError,
  onStateChange: (next) => {
    workState.value = next
  },
})

const usedIn = ref<Outfit[]>([])
const itemsById = ref(new Map<string, Item>())
const popupOpen = ref(false)
const confirmLeaveOpen = ref(false)
const panel = ref<'menu' | 'category' | 'regenerateStudio' | 'retryCutout' | 'archive'>('category')
const archiving = ref(false)

const leavePrompt = computed(() =>
  getDetailLeavePrompt({
    mode: workState.value.mode,
    aiEnabled: settings.value.aiEnabled,
  }),
)
const leaveGuard = createLeaveGuard({
  env: createBrowserLeaveGuardEnv(() => getCurrentPages().length > 1),
  onLeaveAttempt: () => {
    popupOpen.value = false
    tagPickerOpen.value = false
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

const showProgress = computed(() =>
  workState.value.overlayMode !== null || localRetryBusy.value || item.value?.cutoutStatus === 'pending',
)

const isBusy = computed(() =>
  workState.value.mode !== 'idle' || showProgress.value,
)

const progressLabel = computed(() => {
  if (workState.value.overlayMode === 'studio') return '正在生成 AI 棚拍图…'
  if (workState.value.overlayMode === 'replacePhoto' && settings.value.aiEnabled) {
    return '正在生成 AI 棚拍图…'
  }
  return '正在本地去背景…'
})

const tagsById = computed(() => new Map(tags.value.map((tag) => [tag.id, tag])))
const itemTags = computed(() => resolveTags(item.value?.tagIds, tagsById.value))

const usedInRows = computed(() =>
  usedIn.value.map((outfit) => ({
    outfit,
    items: outfit.itemIds
      .map((itemId) => itemsById.value.get(itemId))
      .filter((entry): entry is Item => Boolean(entry)),
  }))
)

const {
  allSettled: heroSettled,
  shimmerActive: heroShimmerActive,
  onItemSettled,
} = useItemImageLoading(() => (item.value ? [item.value] : []))

const {
  visibleItems: renderedUsedInRows,
  visibleCount: renderedUsedInCount,
  hasMore: hasMoreUsedIn,
  manualFallback,
  sentinelRef: linkedSentinelRef,
  loadMore: loadMoreUsedIn,
} = useProgressiveList({
  items: usedInRows,
  initialSize: 8,
  stepSize: 8,
})
const moreLinkedCount = computed(() =>
  remainingBatchPreviewCount(usedInRows.value.length, renderedUsedInCount.value, 2),
)

const archiveMessage = computed(() => usedIn.value.length
  ? `这件衣服用在 ${usedIn.value.length} 套搭配里，移出后仍会显示在那些搭配中。`
  : '这件单品将从衣橱和新建搭配的列表中移除。'
)

const retryCutoutMessage = computed(() => item.value?.imageSource === 'studio'
  ? '将用本地实拍抠图覆盖当前的 AI 棚拍图。若原图是上身穿着照，本地抠图可能无法单独提取衣物，需重新生成棚拍图。'
  : '将基于原图重新执行本地去背景，并覆盖当前成图。'
)

const regenerateStudioMessage = computed(() => item.value
  ? `将按当前品类「${categoryLabel(item.value.category)}」重新生成 AI 棚拍图并覆盖当前成图，会消耗 AI 额度（失败仍保留旧图）。`
  : ''
)

const popupTitle = computed(() => {
  if (panel.value === 'archive') return '移出衣橱？'
  if (panel.value === 'regenerateStudio') return '重生成棚拍图？'
  if (panel.value === 'retryCutout') return item.value?.imageSource === 'studio' ? '改用本地抠图？' : '重新去背景？'
  if (panel.value === 'category') return '选择品类'
  return '单品操作'
})

const popupConfirmLabel = computed(() => {
  if (panel.value === 'archive') return '移出衣橱'
  if (panel.value === 'regenerateStudio') return '重生成棚拍'
  if (panel.value === 'retryCutout') return item.value?.imageSource === 'studio' ? '改用本地抠图' : '重新去背景'
  return undefined
})

const popupMessage = computed(() => {
  if (panel.value === 'archive') return archiveMessage.value
  if (panel.value === 'regenerateStudio') return regenerateStudioMessage.value
  if (panel.value === 'retryCutout') return retryCutoutMessage.value
  return undefined
})

function mergeItemMedia(fresh: Item) {
  if (!item.value || item.value.id !== fresh.id) return
  const merged: Item = {
    ...item.value,
    originalUri: fresh.originalUri,
    cutoutUri: fresh.cutoutUri,
    cutoutStatus: fresh.cutoutStatus,
    imageSource: fresh.imageSource,
    canRetryCutout: fresh.canRetryCutout,
    canGenerateStudio: fresh.canGenerateStudio,
  }
  item.value = merged
  const nextMap = new Map(itemsById.value)
  nextMap.set(merged.id, merged)
  itemsById.value = nextMap
}

onLoad((query) => {
  id.value = (query?.id as string) ?? ''
})

onShow(load)

onUnload(() => {
  leaveGuard.dispose()
  workController.dispose()
})

useCutoutPolling(() => item.value?.cutoutStatus === 'pending', async (isCurrent) => {
  const beforeUri = item.value?.originalUri
  const fresh = await getItem(id.value)
  if (fresh && isCurrent() && item.value && item.value.originalUri === beforeUri) {
    mergeItemMedia(fresh)
  }
})

async function refreshTags() {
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

async function refreshSettings() {
  try {
    settings.value = await getSettings()
  } catch {
    // 保留上次设置状态，不阻塞单品页加载
  }
}

async function load() {
  if (!id.value) {
    leaveGuard.leaveImmediately(performLeave)
    return
  }
  void refreshTags()
  void refreshSettings()
  try {
    const [found, outfits, allItems] = await Promise.all([
      getItem(id.value),
      listOutfits(),
      listItems({ includeArchived: true }),
    ])
    if (!found) {
      leaveGuard.leaveImmediately(performLeave)
      return
    }
    item.value = found
    itemsById.value = new Map(allItems.map((entry) => [entry.id, entry]))
    usedIn.value = outfits.filter((o) => o.itemIds.includes(found.id))
  } catch (error) {
    if (isUnauthorizedError(error)) return
    uni.showToast({ title: '单品加载失败，请重试', icon: 'none' })
    leaveGuard.leaveImmediately(performLeave)
  }
}

function performLeave() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/wardrobe/index' })
  }
}

function goBack() {
  if (leavePrompt.value) {
    popupOpen.value = false
    tagPickerOpen.value = false
    confirmLeaveOpen.value = true
    return
  }
  leaveGuard.leaveImmediately(performLeave)
}

function confirmLeave() {
  confirmLeaveOpen.value = false
  workController.dispose()
  leaveGuard.leaveImmediately(performLeave)
}

function styleWithItem() {
  if (!item.value || isBusy.value) return
  uni.navigateTo({ url: `/pages/outfits/create?itemId=${item.value.id}` })
}

function openOutfit(outfitId: string) {
  uni.navigateTo({ url: `/pages/outfits/detail?id=${outfitId}` })
}

function openMenu() {
  if (isBusy.value) return
  panel.value = 'menu'
  popupOpen.value = true
}

function changeCategory() {
  if (isBusy.value) return
  panel.value = 'category'
  popupOpen.value = true
}

function openTagPicker() {
  if (!item.value || item.value.archived) return
  tagPickerOpen.value = true
}

function openTagPickerFromMenu() {
  popupOpen.value = false
  openTagPicker()
}

function onTagCreated(tag: Tag) {
  tagsVersion += 1
  tagsFailed.value = false
  if (!tags.value.some((entry) => entry.id === tag.id)) {
    tags.value = [...tags.value, tag]
  }
}

async function saveItemTags(nextTagIds: string[]) {
  if (!item.value || savingTags.value) return
  const itemId = item.value.id
  const previousTagIds = item.value.tagIds
  item.value = { ...item.value, tagIds: nextTagIds }
  savingTags.value = true
  try {
    const updated = await updateItem(itemId, { tagIds: nextTagIds })
    if (item.value?.id === updated.id) {
      item.value = { ...item.value, tagIds: updated.tagIds }
    }
    tagPickerOpen.value = false
  } catch {
    if (item.value?.id === itemId) {
      item.value = { ...item.value, tagIds: previousTagIds }
    }
    uni.showToast({ title: '标签保存失败，请重试', icon: 'none' })
  } finally {
    savingTags.value = false
  }
}

async function selectCategory(category: Category) {
  popupOpen.value = false
  if (!item.value || isBusy.value || item.value.category === category) return

  const itemId = item.value.id
  try {
    const updated = await updateItem(itemId, { category })
    if (item.value?.id === updated.id) {
      item.value = { ...item.value, category: updated.category }
      const nextMap = new Map(itemsById.value)
      nextMap.set(updated.id, { ...(nextMap.get(updated.id) ?? updated), category: updated.category })
      itemsById.value = nextMap
    }
  } catch {
    uni.showToast({ title: '品类修改失败，请重试', icon: 'none' })
  }
}

function runAbortableWork(
  mode: 'studio' | 'replacePhoto',
  cancelMessage: string,
  task: (signal: AbortSignal) => Promise<Item>,
  onFailure: () => void,
) {
  const current = item.value
  if (!current) return
  const itemId = current.id
  void workController.run({
    mode,
    cancelMessage,
    committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
    before: {
      originalUri: current.originalUri,
      cutoutUri: current.cutoutUri,
      imageSource: current.imageSource,
    },
    task,
    fetchItem: () => getItem(itemId),
    onSuccess: (updated) => mergeItemMedia(updated),
    onFailure,
  })
}

function cancelActiveWork(notice: string) {
  workController.cancel(notice)
}

function startGenerateStudio() {
  if (!item.value || isBusy.value) return
  const itemId = item.value.id
  runAbortableWork(
    'studio',
    '已取消，保留当前图片。',
    (signal) => generateItemStudio(itemId, signal),
    () => { workController.setStudioError(true) },
  )
}

function onGenerateStudio() {
  if (!item.value || isBusy.value) return
  if (!settings.value.aiEnabled) {
    uni.showToast({ title: '请先在服务端配置 AI Key', icon: 'none' })
    return
  }
  if (item.value.imageSource === 'studio') {
    panel.value = 'regenerateStudio'
    popupOpen.value = true
    return
  }
  startGenerateStudio()
}

function changePhoto() {
  if (!item.value || isBusy.value) return
  uni.chooseImage({
    count: 1,
    sourceType: ['camera', 'album'],
    success: (res) => {
      const file = (res.tempFiles as unknown as File[])[0]
      if (!file || !item.value || isBusy.value) return
      const itemId = item.value.id
      void runAbortableWork(
        'replacePhoto',
        '已取消换照，保留原来的照片。',
        (signal) => replaceItemPhoto(itemId, file, signal),
        () => uni.showToast({ title: '换照失败，已保留原来的照片', icon: 'none' }),
      )
    },
  })
}

async function retryCutout() {
  if (!item.value || isBusy.value) return
  const startedAt = performance.now()
  localRetryBusy.value = true
  workController.beginExternalMediaWork()
  const before = item.value
  try {
    const fresh = await retryItemCutout(before.id)
    if (item.value?.id === fresh.id && item.value.originalUri === fresh.originalUri) {
      mergeItemMedia(fresh)
    }
  } catch (error) {
    if (!isUnauthorizedError(error)) {
      uni.showToast({ title: '无法重新去背景，请重试', icon: 'none' })
    }
  } finally {
    await waitForMinimumCutoutProgress(startedAt)
    localRetryBusy.value = false
  }
}

function onPopupConfirm() {
  if (panel.value === 'archive') {
    void archive()
    return
  }
  if (panel.value === 'regenerateStudio') {
    popupOpen.value = false
    startGenerateStudio()
    return
  }
  if (panel.value === 'retryCutout') {
    popupOpen.value = false
    void retryCutout()
  }
}

async function archive() {
  if (!item.value || archiving.value || isBusy.value) return
  archiving.value = true
  try {
    await updateItem(item.value.id, { archived: true })
    popupOpen.value = false
    leaveGuard.leaveImmediately(performLeave)
  } catch {
    uni.showToast({ title: '移出失败，请重试', icon: 'none' })
  } finally {
    archiving.value = false
  }
}
</script>

<style lang="scss" scoped>
.item-page {
  max-width: 540px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom, 0px));
}

.hero {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  max-height: 46svh;
  margin-top: 6px;
  border: 1px solid var(--line);
  border-radius: 24px;
  background-color: var(--canvas);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}

.hero-pad {
  position: absolute;
  inset: 9%;
  z-index: 1;
}

.hero-shimmer {
  z-index: 0;
}

.archived-pill {
  position: absolute;
  left: 14px;
  bottom: 14px;
  z-index: 3;
  padding: 5px 12px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.76);
  color: var(--on-brand);
  font-size: var(--fs-label);
  font-weight: 500;
}

.guided-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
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

.strip-btn {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 0 14px;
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

.error-banner {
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

.action-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: var(--sp-4);
}

.primary-cta {
  flex: 1.35;
  min-height: 48px;
}

.secondary-cta {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 48px;
  padding: 0 16px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.secondary-cta.full {
  flex: 1;
}

.secondary-cta:active:not(:disabled) {
  transform: scale(0.97);
  background: var(--canvas);
}

.secondary-cta:disabled,
.primary-cta:disabled {
  opacity: 0.45;
  cursor: default;
}

.secondary-icon {
  width: 15px;
  height: 15px;
}

.info-card {
  margin-top: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--surface);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
}

.info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.info-row:active:not(:disabled) {
  background: var(--bg);
}

.tag-row {
  border-top: 1px solid var(--line);
  min-height: 52px;
  padding-block: 11px;
  align-items: flex-start;
  gap: 12px;
}

.tag-row .info-label {
  flex: 0 0 auto;
  padding-top: 3px;
}

.tag-row.readonly {
  cursor: default;
}

.tag-value {
  flex: 1;
  justify-content: flex-end;
  min-width: 0;
}

.tag-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 0 10px;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink);
  font-size: var(--fs-label);
  font-weight: 500;
}

.tag-placeholder {
  color: var(--ink-3);
  font-size: var(--fs-action);
  line-height: 26px;
}

.info-row:disabled {
  opacity: 0.5;
  cursor: default;
}

.info-label {
  font-size: var(--fs-body);
  font-weight: 500;
}

.info-value {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-action);
}

.info-value::after {
  width: 6px;
  height: 6px;
  border: solid currentColor;
  border-width: 1.5px 1.5px 0 0;
  transform: rotate(45deg);
  opacity: 0.55;
  content: "";
}

.linked-section {
  margin-top: var(--sp-6);
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: var(--sp-3);
}

.section-head h2 {
  margin: 0;
  font: 600 16px/1.3 var(--font-display);
  letter-spacing: -0.015em;
}

.section-count {
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-variant-numeric: tabular-nums;
}

.linked-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.linked-empty {
  padding: var(--sp-5);
  border: 1px dashed var(--line-strong);
  border-radius: 18px;
  text-align: center;
}

.more-linked {
  margin-top: 12px;
}

.skel-actions {
  display: flex;
  gap: 10px;
  margin-top: var(--sp-4);
}

.skel-btn {
  height: 48px;
  border-radius: var(--r-pill);
  background: var(--canvas);
  border: 1px solid var(--line);
}

.skel-btn.primary {
  flex: 1.35;
}

.skel-btn.secondary {
  flex: 1;
}

.skel-info-card {
  position: relative;
  height: 105px;
  margin-top: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--canvas);
  overflow: hidden;
}
</style>
