<template>
  <view class="catalog-page item-page">
    <CatalogPageHeader
      title="单品"
      :menu-label="item && !item.archived ? '单品操作' : undefined"
      :menu-disabled="replacing"
      @back="goBack"
      @menu="openMenu"
    />

    <template v-if="item">
      <view class="hero" :class="{ 'garment-surface': item.cutoutUri }">
        <view class="hero-pad">
          <GarmentImage :item="item" />
        </view>
        <CutoutProgress v-if="replacing || retrying || item.cutoutStatus === 'pending'" />
        <view v-if="item.archived" class="archived-pill">已移出衣橱</view>
      </view>

      <view class="action-row">
        <component
          v-if="!item.archived"
          :is="'button'"
          class="catalog-action primary-cta"
          :disabled="replacing"
          @click="styleWithItem"
        >
          <image class="action-icon" src="/static/sparkles.svg" mode="aspectFit" aria-hidden="true" />
          用这件搭配
        </component>
        <component
          :is="'button'"
          class="secondary-cta"
          :class="{ full: item.archived }"
          :disabled="replacing"
          @click="changePhoto"
        >
          <image class="secondary-icon" src="/static/camera.svg" mode="aspectFit" aria-hidden="true" />
          {{ replacing ? '正在换照…' : '换照片' }}
        </component>
      </view>

      <view class="info-card">
        <component :is="'button'" class="info-row" @click="changeCategory">
          <span class="info-label">品类</span>
          <span class="info-value">{{ categoryLabel(item.category) }}</span>
        </component>

        <component
          v-if="!item.archived"
          :is="'button'"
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

        <component
          v-if="item.canRetryCutout"
          :is="'button'"
          class="info-row retry-row"
          :disabled="retrying || replacing || item.cutoutStatus === 'pending'"
          @click="retryCutout"
        >
          <span class="info-label">背景处理</span>
          <span class="info-value accent">{{ retrying ? '正在重新去背景…' : '重新去背景' }}</span>
        </component>
      </view>

      <section class="linked-section" aria-labelledby="linked-outfits-heading">
        <view class="section-head">
          <h2 id="linked-outfits-heading">关联搭配</h2>
          <text class="section-count">{{ usedInRows.length }} 套</text>
        </view>

        <view v-if="usedInRows.length" class="linked-grid">
          <OutfitCard
            v-for="row in usedInRows"
            :key="row.outfit.id"
            :items="row.items"
            :favorite="row.outfit.favorite"
            @select="openOutfit(row.outfit.id)"
          />
        </view>
        <view v-else class="linked-empty">
          <text class="t-label">还没有包含这件单品的搭配</text>
        </view>
      </section>
    </template>

    <CatalogPopup
      v-model:open="popupOpen"
      :title="panel === 'archive' ? '移出衣橱？' : panel === 'category' ? '选择品类' : '单品操作'"
      :confirm-label="panel === 'archive' ? '移出衣橱' : undefined"
      :message="archiveMessage"
      :busy="archiving"
      @confirm="archive"
    >
      <div v-if="panel === 'category'" class="popup-choices categories">
        <component
          :is="'button'"
          v-for="def in CATEGORIES"
          :key="def.key"
          class="popup-choice"
          :aria-pressed="def.key === item?.category"
          @click="selectCategory(def.key)"
        >{{ def.label }}</component>
      </div>
      <div v-else-if="panel === 'menu'" class="popup-choices">
        <component :is="'button'" class="popup-choice" @click="panel = 'category'">修改品类</component>
        <component :is="'button'" class="popup-choice" @click="openTagPickerFromMenu">编辑标签</component>
        <component :is="'button'" class="popup-choice destructive" @click="panel = 'archive'">移出衣橱</component>
      </div>
    </CatalogPopup>

    <TagPickerPopup
      v-model:open="tagPickerOpen"
      title="单品标签"
      :tags="tags"
      :model-value="item?.tagIds ?? []"
      :busy="savingTags"
      :load-failed="tagsFailed"
      @update:model-value="saveItemTags"
      @tag-created="onTagCreated"
      @retry="refreshTags"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { isUnauthorizedError } from '@/api/http'
import { getItem, listItems, replaceItemPhoto, retryItemCutout, updateItem } from '@/api/items'
import { listOutfits } from '@/api/outfits'
import { listTags } from '@/api/tags'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { waitForMinimumCutoutProgress } from '@/domain/cutoutProgress'
import { resolveTags } from '@/domain/tags'
import { useCutoutPolling } from '@/domain/useCutoutPolling'
import CatalogPopup from '@/components/CatalogPopup.vue'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CutoutProgress from '@/components/CutoutProgress.vue'
import GarmentImage from '@/components/GarmentImage.vue'
import OutfitCard from '@/components/OutfitCard.vue'
import TagPickerPopup from '@/components/TagPickerPopup.vue'
import type { Category, Item, Outfit, Tag } from '@/domain/types'

const id = ref('')
const item = ref<Item | null>(null)
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const tagPickerOpen = ref(false)
const savingTags = ref(false)
const replacing = ref(false)
const retrying = ref(false)
const usedIn = ref<Outfit[]>([])
const itemsById = ref(new Map<string, Item>())
const popupOpen = ref(false)
const panel = ref<'menu' | 'category' | 'archive'>('category')
const archiving = ref(false)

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

const archiveMessage = computed(() => usedIn.value.length
  ? `这件衣服用在 ${usedIn.value.length} 套搭配里，移出后仍会显示在那些搭配中。`
  : '这件单品将从衣橱和新建搭配的列表中移除。'
)

onLoad((query) => {
  id.value = (query?.id as string) ?? ''
})

onShow(load)
useCutoutPolling(() => item.value?.cutoutStatus === 'pending', async (isCurrent) => {
  const beforeUri = item.value?.originalUri
  const fresh = await getItem(id.value)
  if (fresh && isCurrent() && item.value && item.value.originalUri === beforeUri) {
    item.value = {
      ...item.value,
      cutoutUri: fresh.cutoutUri,
      cutoutStatus: fresh.cutoutStatus,
      canRetryCutout: fresh.canRetryCutout,
    }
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

async function load() {
  if (!id.value) {
    goBack()
    return
  }
  void refreshTags()
  try {
    const [found, outfits, allItems] = await Promise.all([
      getItem(id.value),
      listOutfits(),
      listItems({ includeArchived: true }),
    ])
    if (!found) {
      goBack()
      return
    }
    item.value = found
    itemsById.value = new Map(allItems.map((entry) => [entry.id, entry]))
    usedIn.value = outfits.filter((o) => o.itemIds.includes(found.id))
  } catch (error) {
    if (isUnauthorizedError(error)) return
    uni.showToast({ title: '单品加载失败，请重试', icon: 'none' })
    goBack()
  }
}

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/wardrobe/index' })
  }
}

function styleWithItem() {
  if (!item.value) return
  uni.navigateTo({ url: `/pages/outfits/create?itemId=${item.value.id}` })
}

function openOutfit(outfitId: string) {
  uni.navigateTo({ url: `/pages/outfits/detail?id=${outfitId}` })
}

function openMenu() {
  panel.value = 'menu'
  popupOpen.value = true
}

function changeCategory() {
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
  if (!item.value || item.value.category === category) return

  const itemId = item.value.id
  try {
    const updated = await updateItem(itemId, { category })
    if (item.value?.id === updated.id) {
      item.value = { ...item.value, category: updated.category }
    }
  } catch {
    uni.showToast({ title: '品类修改失败，请重试', icon: 'none' })
  }
}

function changePhoto() {
  uni.chooseImage({
    count: 1,
    sourceType: ['camera', 'album'],
    success: async (res) => {
      const file = (res.tempFiles as unknown as File[])[0]
      if (!file || !item.value || replacing.value) return
      const itemId = item.value.id
      const startedAt = performance.now()
      replacing.value = true
      try {
        const next = await replaceItemPhoto(itemId, file)
        await waitForMinimumCutoutProgress(startedAt)
        if (item.value?.id === next.id) {
          item.value = {
            ...item.value,
            originalUri: next.originalUri,
            cutoutUri: next.cutoutUri,
            cutoutStatus: next.cutoutStatus,
            canRetryCutout: next.canRetryCutout,
          }
        }
      } catch {
        uni.showToast({ title: '换照失败，已保留原来的照片', icon: 'none' })
      } finally {
        await waitForMinimumCutoutProgress(startedAt)
        replacing.value = false
      }
    },
  })
}

async function retryCutout() {
  if (!item.value || retrying.value || replacing.value) return
  const startedAt = performance.now()
  retrying.value = true
  const before = item.value
  try {
    const fresh = await retryItemCutout(before.id)
    if (item.value?.id === fresh.id && item.value.originalUri === fresh.originalUri) {
      item.value = {
        ...item.value,
        cutoutUri: fresh.cutoutUri,
        cutoutStatus: fresh.cutoutStatus,
        canRetryCutout: fresh.canRetryCutout,
      }
    }
  } catch {
    uni.showToast({ title: '无法重新去背景，请重试', icon: 'none' })
  } finally {
    await waitForMinimumCutoutProgress(startedAt)
    retrying.value = false
  }
}

async function archive() {
  if (!item.value || archiving.value) return
  archiving.value = true
  try {
    await updateItem(item.value.id, { archived: true })
    popupOpen.value = false
    goBack()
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
}

.archived-pill {
  position: absolute;
  left: 14px;
  bottom: 14px;
  padding: 5px 12px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.76);
  color: var(--on-brand);
  font-size: 12px;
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

.retry-row {
  border-top: 1px solid var(--line);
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

.info-value.accent {
  color: var(--ink);
  font-weight: 500;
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
</style>
