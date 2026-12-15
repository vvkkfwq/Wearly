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

    <view class="filter-bar">
      <CategoryTabs v-model="filter" :counts="categoryCounts" />
    </view>

    <EmptyState v-if="loadFailed" class="body" text="衣橱加载失败。" action="重试" @action="load" />
    <template v-else-if="items === null">
      <view class="meta-bar meta-bar-skeleton" aria-hidden="true">
        <view class="skel-meta-count" />
        <view class="meta-controls">
          <view class="skel-meta-pill" />
          <view class="skel-density-pill" />
        </view>
      </view>
      <SkeletonGrid
        class="body"
        :columns="columns"
        :count="columns === 3 ? 9 : 6"
        :show-labels="columns === 2"
      />
    </template>

    <EmptyState
      v-else-if="items.length === 0"
      class="body"
      text="还没有衣服。&#10;拍一件或从相册导入，快速整理成单品图。"
      action="录入第一件衣服"
      @action="onAdd"
    />

    <template v-else>
      <view class="meta-bar">
        <text class="meta-count">
          {{ activeFilterLabel }} · {{ visibleItems.length }} 件
        </text>
        <view class="meta-controls">
          <TagFilterButton
            :count="selectedTagIds.length"
            compact
            @click="tagPopupOpen = true"
          />
          <view class="density-toggle" role="group" aria-label="视图列数">
            <component
              :is="'button'"
              class="density-btn"
              :class="{ on: columns === 3 }"
              aria-label="三列视图"
              :aria-pressed="columns === 3"
              @click="columns = 3"
            >
              <image class="density-icon" src="/static/grid-3.svg" mode="aspectFit" aria-hidden="true" />
            </component>
            <component
              :is="'button'"
              class="density-btn"
              :class="{ on: columns === 2 }"
              aria-label="两列视图"
              :aria-pressed="columns === 2"
              @click="columns = 2"
            >
              <image class="density-icon" src="/static/grid-2.svg" mode="aspectFit" aria-hidden="true" />
            </component>
          </view>
        </view>
      </view>

      <ActiveTagStrip
        :selected-ids="selectedTagIds"
        :tags="tags"
        @remove="removeTagFilter"
        @clear="selectedTagIds = []"
      />

      <EmptyState
        v-if="visibleItems.length === 0 && selectedTagIds.length > 0"
        class="body"
        text="当前筛选下还没有单品。"
        action="清空标签筛选"
        ghost
        @action="selectedTagIds = []"
      />

      <EmptyState
        v-else-if="visibleItems.length === 0"
        class="body"
        :text="`${activeFilterLabel}品类还没有单品。`"
        action="录入一件"
        ghost
        @action="onAdd"
      />

      <template v-else>
        <ItemGrid
          class="grid-body"
          :items="renderedItems"
          :columns="columns"
          :show-labels="columns === 2"
          :eager-count="columns === 3 ? 9 : 6"
          @select="onSelect"
        />
        <ProgressiveSentinel
          v-if="visibleItems.length"
          ref="sentinelRef"
          :has-more="hasMore"
          :manual-fallback="manualFallback"
          bottom-clearance
          @load-more="loadMore"
        >
          <SkeletonGrid
            :class="columns === 2 ? 'more-skeleton-2' : 'more-skeleton-3'"
            :columns="columns"
            :count="moreSkeletonCount"
            :show-labels="columns === 2"
            aria-hidden="true"
          />
        </ProgressiveSentinel>
      </template>
    </template>

    <TabCenterAction v-show="!tagPopupOpen" label="录入单品" @click="onAdd" />

    <TagFilterPopup
      v-model:open="tagPopupOpen"
      :tags="tags"
      :selected-ids="selectedTagIds"
      scope="items"
      :load-failed="tagsFailed"
      :match-count="countMatchingItems"
      @apply="selectedTagIds = $event"
      @tags-changed="refreshTags"
      @tag-deleted="onTagDeleted"
      @retry-tags="refreshTags"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import ActiveTagStrip from '@/components/ActiveTagStrip.vue'
import CategoryTabs, { type CategoryFilter } from '@/components/CategoryTabs.vue'
import ItemGrid from '@/components/ItemGrid.vue'
import ProgressiveSentinel from '@/components/ProgressiveSentinel.vue'
import SkeletonGrid from '@/components/SkeletonGrid.vue'
import EmptyState from '@/components/EmptyState.vue'
import TabCenterAction from '@/components/TabCenterAction.vue'
import TagFilterButton from '@/components/TagFilterButton.vue'
import TagFilterPopup from '@/components/TagFilterPopup.vue'
import { isUnauthorizedError } from '@/api/http'
import { listItems } from '@/api/items'
import { listTags } from '@/api/tags'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { formatEditorialDate } from '@/domain/dateLabel'
import { remainingBatchPreviewCount } from '@/domain/progressiveList'
import { matchesAllTags } from '@/domain/tags'
import { useCutoutPolling } from '@/domain/useCutoutPolling'
import { useProgressiveList } from '@/domain/useProgressiveList'
import { loadWardrobeColumns, saveWardrobeColumns, type WardrobeColumns } from '@/api/wardrobeColumns'
import type { Item, Tag } from '@/domain/types'

const filter = ref<CategoryFilter>('all')
const columns = ref<WardrobeColumns>(loadWardrobeColumns())
watch(columns, (next) => saveWardrobeColumns(next))
const items = ref<Item[] | null>(null)
const tags = ref<Tag[]>([])
const tagsFailed = ref(false)
let tagsVersion = 0
const selectedTagIds = ref<string[]>([])
const tagPopupOpen = ref(false)
const loadFailed = ref(false)

const categoryCounts = computed<Partial<Record<CategoryFilter, number>>>(() => {
  if (!items.value) return {}
  const map: Partial<Record<CategoryFilter, number>> = { all: items.value.length }
  for (const def of CATEGORIES) map[def.key] = 0
  for (const item of items.value) {
    map[item.category] = (map[item.category] ?? 0) + 1
  }
  return map
})

const visibleItems = computed(() => {
  const all = items.value ?? []
  return all.filter((item) =>
    (filter.value === 'all' || item.category === filter.value) &&
    matchesAllTags(item.tagIds, selectedTagIds.value)
  )
})

const activeFilterLabel = computed(() =>
  filter.value === 'all' ? '全部单品' : categoryLabel(filter.value)
)
const todayLabel = ref(formatEditorialDate())

const batchSize = computed(() => (columns.value === 3 ? 18 : 12))
const {
  visibleItems: renderedItems,
  visibleCount: renderedCount,
  hasMore,
  manualFallback,
  sentinelRef,
  loadMore,
} = useProgressiveList({
  items: visibleItems,
  initialSize: batchSize,
  stepSize: batchSize,
  resetKey: computed(() => `${filter.value}|${columns.value}|${selectedTagIds.value.join(',')}`),
})
const moreSkeletonCount = computed(() =>
  remainingBatchPreviewCount(visibleItems.value.length, renderedCount.value, columns.value),
)

function countMatchingItems(draftIds: string[]) {
  const all = items.value ?? []
  return all.filter((item) =>
    (filter.value === 'all' || item.category === filter.value) &&
    matchesAllTags(item.tagIds, draftIds)
  ).length
}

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
  if (items.value) {
    items.value = items.value.map((item) =>
      item.tagIds.includes(tagId)
        ? { ...item, tagIds: item.tagIds.filter((id) => id !== tagId) }
        : item
    )
  }
}

async function load() {
  todayLabel.value = formatEditorialDate()
  loadFailed.value = false
  void refreshTags()
  try {
    items.value = await listItems()
    if (!items.value.length) filter.value = 'all'
  } catch (error) {
    if (!isUnauthorizedError(error)) loadFailed.value = true
  }
}

onShow(load)
useCutoutPolling(() => items.value?.some((item) => item.cutoutStatus === 'pending') ?? false, async (isCurrent) => {
  const before = items.value
  const fresh = await listItems()
  if (isCurrent() && items.value === before) items.value = fresh
})

function openSettings() {
  uni.navigateTo({ url: '/pages/settings/index' })
}

function onSelect(item: Item) {
  uni.navigateTo({ url: `/pages/item/detail?id=${item.id}` })
}

function onAdd() {
  uni.navigateTo({
    url: '/pages/capture/index',
    fail: () => uni.showToast({ title: '无法打开录入页，请重试', icon: 'none' }),
  })
}
</script>

<style lang="scss" scoped>
.filter-bar {
  position: sticky;
  top: var(--window-top, 0px);
  z-index: 5;
  margin-inline: calc(-1 * var(--gutter));
  padding: 2px var(--gutter) 6px;
  background: var(--glass);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
}

.meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 2px 10px;
}

.meta-controls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.meta-count {
  min-width: 0;
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.density-toggle {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--canvas);
}

.density-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--r-pill);
  background: transparent;
  opacity: 0.45;
  cursor: pointer;
  transition: background-color 0.18s ease, opacity 0.18s ease, box-shadow 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.density-btn.on {
  background: var(--surface);
  opacity: 1;
  box-shadow: var(--shadow-xs);
}

.density-icon {
  width: 14px;
  height: 14px;
}

.body {
  padding: 2px 0 var(--sp-8);
}

.grid-body {
  padding: 2px 0 0;
}

.skel-meta-count {
  width: 96px;
  height: 18px;
  border-radius: var(--r-pill);
  background: var(--canvas-2);
}

.skel-meta-pill {
  width: 64px;
  height: 32px;
  border-radius: var(--r-pill);
  background: var(--canvas);
}

.skel-density-pill {
  width: 68px;
  height: 34px;
  border-radius: var(--r-pill);
  background: var(--canvas);
}

.more-skeleton-3 {
  margin-top: 10px;
}

.more-skeleton-2 {
  margin-top: 16px;
}
</style>
