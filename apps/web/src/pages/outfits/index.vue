<template>
  <view class="catalog-page">
    <header class="catalog-header">
      <view class="catalog-brand">
        <h1 class="catalog-heading">Wearly</h1>
        <text class="catalog-sub">{{ todayLabel }}</text>
      </view>
      <component :is="'button'" type="button" class="settings-icon-btn" aria-label="设置" @click="openSettings">
        <image class="settings-icon" src="/static/settings.svg" mode="aspectFit" aria-hidden="true" />
      </component>
    </header>

    <EmptyState v-if="loadFailed" text="搭配加载失败。" action="重试" @action="load" />
    <SkeletonCards v-else-if="outfits === null" />

    <EmptyState
      v-else-if="outfits.length === 0"
      :text="`衣橱里有 ${itemCount} 件衣服。\n挑几件配一套试试。`"
      action="配一套"
      @action="goCreate"
    />

    <template v-else>
      <view class="toolbar">
        <view class="segments" role="tablist" aria-label="搭配筛选">
          <component
            :is="'button'"
            class="seg"
            :class="{ on: viewFilter === 'all' }"
            :aria-pressed="viewFilter === 'all'"
            @click="viewFilter = 'all'"
          >
            全部
            <span class="seg-count">{{ outfits.length }}</span>
          </component>
          <component
            :is="'button'"
            class="seg"
            :class="{ on: viewFilter === 'favorites' }"
            :aria-pressed="viewFilter === 'favorites'"
            @click="viewFilter = 'favorites'"
          >
            收藏
            <span class="seg-count">{{ favoriteCount }}</span>
          </component>
        </view>

        <view class="toolbar-actions">
          <TagFilterButton
            :count="selectedTagIds.length"
            @click="tagPopupOpen = true"
          />
          <component
            :is="'button'"
            class="shuffle-btn"
            :class="{ spinning }"
            aria-label="随机排序搭配"
            @click="shuffle"
          >
            <image class="shuffle-icon" src="/static/shuffle.svg" mode="aspectFit" aria-hidden="true" />
            <span>换一批</span>
          </component>
        </view>
      </view>

      <ActiveTagStrip
        :selected-ids="selectedTagIds"
        :tags="tags"
        @remove="removeTagFilter"
        @clear="selectedTagIds = []"
      />

      <EmptyState
        v-if="visibleRows.length === 0 && selectedTagIds.length > 0"
        text="当前筛选下还没有搭配。"
        action="清空标签筛选"
        ghost
        @action="selectedTagIds = []"
      />

      <EmptyState
        v-else-if="visibleRows.length === 0"
        text="还没有收藏的搭配。&#10;点卡片右上角心形即可收藏。"
        action="查看全部搭配"
        ghost
        @action="viewFilter = 'all'"
      />

      <template v-else>
        <view class="grid">
          <OutfitCard
            v-for="(row, index) in renderedRows"
            :key="row.outfit.id"
            :items="row.items"
            :favorite="row.outfit.favorite"
            can-favorite
            :eager="index < 6"
            :aria-label="`第 ${index + 1} 套搭配，${row.items.length} 件单品${row.outfit.favorite ? '，已收藏' : ''}`"
            @select="open(row.outfit.id)"
            @toggle-favorite="toggleFavorite(row.outfit)"
          />
        </view>
        <ProgressiveSentinel
          ref="sentinelRef"
          :has-more="hasMore"
          :manual-fallback="manualFallback"
          bottom-clearance
          @load-more="loadMore"
        >
          <SkeletonCards class="more-cards" :count="moreSkeletonCount" compact aria-hidden="true" />
        </ProgressiveSentinel>
      </template>
    </template>

    <TabCenterAction v-show="!tagPopupOpen" label="新建搭配" @click="goCreate" />

    <TagFilterPopup
      v-model:open="tagPopupOpen"
      :tags="tags"
      :selected-ids="selectedTagIds"
      scope="outfits"
      :load-failed="tagsFailed"
      :match-count="countMatchingOutfits"
      @apply="selectedTagIds = $event"
      @tags-changed="refreshTags"
      @tag-deleted="onTagDeleted"
      @retry-tags="refreshTags"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import ActiveTagStrip from '@/components/ActiveTagStrip.vue'
import OutfitCard from '@/components/OutfitCard.vue'
import ProgressiveSentinel from '@/components/ProgressiveSentinel.vue'
import EmptyState from '@/components/EmptyState.vue'
import SkeletonCards from '@/components/SkeletonCards.vue'
import TabCenterAction from '@/components/TabCenterAction.vue'
import TagFilterButton from '@/components/TagFilterButton.vue'
import TagFilterPopup from '@/components/TagFilterPopup.vue'
import { isUnauthorizedError } from '@/api/http'
import { listItems } from '@/api/items'
import { listOutfits, updateOutfit } from '@/api/outfits'
import { listTags } from '@/api/tags'
import { formatEditorialDate } from '@/domain/dateLabel'
import { orderedOutfits, resetOrder } from '@/domain/outfitOrder'
import { remainingBatchPreviewCount } from '@/domain/progressiveList'
import { prefersReducedMotion } from '@/domain/reducedMotion'
import { matchesAllTags } from '@/domain/tags'
import { useProgressiveList } from '@/domain/useProgressiveList'
import type { Item, Outfit, Tag } from '@/domain/types'

const outfits = ref<Outfit[] | null>(null)
const itemsById = ref(new Map<string, Item>())
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const selectedTagIds = ref<string[]>([])
const tagPopupOpen = ref(false)
const itemCount = ref(0)
const loadFailed = ref(false)
const viewFilter = ref<'all' | 'favorites'>('all')
const spinning = ref(false)
const shuffleVersion = ref(0)
const pendingFavorites = new Set<string>()
const cachedRowItems = new Map<string, Item[]>()
const leavingFavoriteIds = ref<Set<string>>(new Set())
const leavingTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearLeavingFavorite(outfitId: string) {
  const timer = leavingTimers.get(outfitId)
  if (timer !== undefined) {
    clearTimeout(timer)
    leavingTimers.delete(outfitId)
  }
  if (!leavingFavoriteIds.value.has(outfitId)) return
  const next = new Set(leavingFavoriteIds.value)
  next.delete(outfitId)
  leavingFavoriteIds.value = next
}

function clearAllLeavingFavorites() {
  for (const timer of leavingTimers.values()) clearTimeout(timer)
  leavingTimers.clear()
  if (leavingFavoriteIds.value.size > 0) leavingFavoriteIds.value = new Set()
}

watch(viewFilter, clearAllLeavingFavorites)
onBeforeUnmount(clearAllLeavingFavorites)

async function load() {
  todayLabel.value = formatEditorialDate()
  loadFailed.value = false
  void refreshTags()
  try {
    const [items, list] = await Promise.all([
      listItems({ includeArchived: true }),
      listOutfits(),
    ])
    itemsById.value = new Map(items.map((i) => [i.id, i]))
    itemCount.value = items.filter((i) => !i.archived).length

    if (list.length === 0 && itemCount.value === 0) {
      uni.switchTab({ url: '/pages/wardrobe/index' })
      return
    }
    outfits.value = orderedOutfits(list)
  } catch (error) {
    if (!isUnauthorizedError(error)) loadFailed.value = true
  }
}

onShow(load)

function removeTagFilter(id: string) {
  selectedTagIds.value = selectedTagIds.value.filter((entry) => entry !== id)
}

async function refreshTags() {
  const version = ++tagsVersion
  try {
    const freshTags = await listTags()
    if (version !== tagsVersion) return
    tags.value = freshTags
    tagsFailed.value = false
    const valid = new Set(freshTags.map((tag) => tag.id))
    selectedTagIds.value = selectedTagIds.value.filter((id) => valid.has(id))
  } catch {
    if (version !== tagsVersion) return
    tagsFailed.value = true
  }
}

function onTagDeleted(tagId: string) {
  tagsVersion += 1
  selectedTagIds.value = selectedTagIds.value.filter((id) => id !== tagId)
  if (outfits.value) {
    outfits.value = outfits.value.map((entry) =>
      entry.tagIds.includes(tagId)
        ? { ...entry, tagIds: entry.tagIds.filter((id) => id !== tagId) }
        : entry
    )
  }
}

function countMatchingOutfits(draftIds: string[]) {
  return rows.value.filter((row) =>
    (viewFilter.value !== 'favorites' || row.outfit.favorite) &&
    matchesAllTags(row.outfit.tagIds, draftIds)
  ).length
}

async function shuffle() {
  spinning.value = true
  shuffleVersion.value += 1
  resetOrder()
  await load()
  window.setTimeout(() => { spinning.value = false }, 260)
}

async function toggleFavorite(outfit: Outfit) {
  if (pendingFavorites.has(outfit.id) || !outfits.value) return
  const next = !outfit.favorite
  clearLeavingFavorite(outfit.id)
  if (viewFilter.value === 'favorites' && !next && !prefersReducedMotion()) {
    const nextLeaving = new Set(leavingFavoriteIds.value)
    nextLeaving.add(outfit.id)
    leavingFavoriteIds.value = nextLeaving
    leavingTimers.set(
      outfit.id,
      setTimeout(() => clearLeavingFavorite(outfit.id), 220),
    )
  }
  pendingFavorites.add(outfit.id)
  outfits.value = outfits.value.map((entry) =>
    entry.id === outfit.id ? { ...entry, favorite: next } : entry
  )
  try {
    const updated = await updateOutfit(outfit.id, { favorite: next })
    if (updated.favorite) clearLeavingFavorite(updated.id)
    outfits.value = outfits.value.map((entry) =>
      entry.id === updated.id ? updated : entry
    )
  } catch {
    if (!next) clearLeavingFavorite(outfit.id)
    outfits.value = outfits.value.map((entry) =>
      entry.id === outfit.id ? { ...entry, favorite: !next } : entry
    )
    uni.showToast({ title: '操作失败，请重试', icon: 'none' })
  } finally {
    pendingFavorites.delete(outfit.id)
  }
}

const favoriteCount = computed(() =>
  (outfits.value ?? []).filter((outfit) => outfit.favorite).length
)
const todayLabel = ref(formatEditorialDate())

const rows = computed(() => {
  const byId = itemsById.value
  const list = outfits.value ?? []
  const nextCache = new Map<string, Item[]>()
  const result = list.map((outfit) => {
    const resolved = outfit.itemIds
      .map((id) => byId.get(id))
      .filter((i): i is Item => !!i)
    const prev = cachedRowItems.get(outfit.id)
    // 收藏切换只更新 outfit 字段，保持单品数组引用稳定，避免整页重算拼图布局
    const stable = prev &&
      prev.length === resolved.length &&
      prev.every((entry, idx) => entry === resolved[idx])
      ? prev
      : resolved
    nextCache.set(outfit.id, stable)
    return { outfit, items: stable }
  })
  cachedRowItems.clear()
  for (const [key, val] of nextCache) cachedRowItems.set(key, val)
  return result
})

const visibleRows = computed(() =>
  rows.value.filter((row) =>
    (viewFilter.value !== 'favorites' || row.outfit.favorite || leavingFavoriteIds.value.has(row.outfit.id)) &&
    matchesAllTags(row.outfit.tagIds, selectedTagIds.value)
  )
)

const {
  visibleItems: renderedRows,
  visibleCount: renderedCount,
  hasMore,
  manualFallback,
  sentinelRef,
  loadMore,
} = useProgressiveList({
  items: visibleRows,
  initialSize: 10,
  stepSize: 8,
  resetKey: computed(() => `${viewFilter.value}|${selectedTagIds.value.join(',')}|${shuffleVersion.value}`),
})
const moreSkeletonCount = computed(() =>
  remainingBatchPreviewCount(visibleRows.value.length, renderedCount.value, 2),
)

function openSettings() {
  uni.navigateTo({ url: '/pages/settings/index' })
}

function open(id: string) {
  uni.navigateTo({ url: `/pages/outfits/detail?id=${id}` })
}

function goCreate() {
  uni.navigateTo({ url: '/pages/outfits/create' })
}
</script>

<style lang="scss" scoped>
.toolbar {
  position: sticky;
  top: var(--window-top, 0px);
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-inline: calc(-1 * var(--gutter));
  padding: 6px var(--gutter) 12px;
  background: var(--glass);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
}

.segments {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--canvas);
}

.seg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 0 13px;
  border: 0;
  border-radius: var(--r-pill);
  background: transparent;
  color: var(--ink-2);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  transition: background-color 0.2s var(--ease-out), color 0.18s ease, box-shadow 0.2s ease;
  -webkit-tap-highlight-color: transparent;
}

.seg.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-xs);
}

.seg-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.6;
}

.toolbar-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.shuffle-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink-2);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.shuffle-btn:active {
  transform: scale(0.95);
  background: var(--canvas);
}

.shuffle-icon {
  width: 14px;
  height: 14px;
  transition: transform 0.26s var(--ease-out);
}

.shuffle-btn.spinning .shuffle-icon {
  transform: rotate(180deg);
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 12px;
  padding: 4px 0 0;
}

.more-cards {
  margin-top: 14px;
}
</style>
