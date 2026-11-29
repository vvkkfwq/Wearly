<template>
  <view class="catalog-page">
    <header class="catalog-header">
      <view>
        <text class="catalog-wordmark">Wearly</text>
        <h1 class="catalog-heading">搭配</h1>
      </view>
      <component :is="'button'" class="catalog-action header-pill" @click="goCreate">
        <image class="action-icon" src="/static/plus.svg" mode="aspectFit" aria-hidden="true" />
        新建搭配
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

      <EmptyState
        v-if="visibleRows.length === 0"
        text="还没有收藏的搭配。&#10;点卡片右上角心形即可收藏。"
        action="查看全部搭配"
        ghost
        @action="viewFilter = 'all'"
      />

      <view v-else class="grid">
        <OutfitCard
          v-for="(row, index) in visibleRows"
          :key="row.outfit.id"
          :items="row.items"
          :favorite="row.outfit.favorite"
          can-favorite
          :aria-label="`第 ${index + 1} 套搭配，${row.items.length} 件单品${row.outfit.favorite ? '，已收藏' : ''}`"
          @select="open(row.outfit.id)"
          @toggle-favorite="toggleFavorite(row.outfit)"
        />
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import OutfitCard from '@/components/OutfitCard.vue'
import EmptyState from '@/components/EmptyState.vue'
import SkeletonCards from '@/components/SkeletonCards.vue'
import { listItems } from '@/api/items'
import { listOutfits, updateOutfit } from '@/api/outfits'
import { orderedOutfits, resetOrder } from '@/domain/outfitOrder'
import type { Item, Outfit } from '@/domain/types'

const outfits = ref<Outfit[] | null>(null)
const itemsById = ref(new Map<string, Item>())
const itemCount = ref(0)
const loadFailed = ref(false)
const viewFilter = ref<'all' | 'favorites'>('all')
const spinning = ref(false)
const pendingFavorites = new Set<string>()

async function load() {
  loadFailed.value = false
  try {
    const [items, list] = await Promise.all([listItems({ includeArchived: true }), listOutfits()])
    itemsById.value = new Map(items.map((i) => [i.id, i]))
    itemCount.value = items.filter((i) => !i.archived).length

    if (list.length === 0 && itemCount.value === 0) {
      uni.switchTab({ url: '/pages/wardrobe/index' })
      return
    }
    outfits.value = orderedOutfits(list)
  } catch {
    loadFailed.value = true
  }
}

onShow(load)

async function shuffle() {
  spinning.value = true
  resetOrder()
  await load()
  window.setTimeout(() => { spinning.value = false }, 260)
}

async function toggleFavorite(outfit: Outfit) {
  if (pendingFavorites.has(outfit.id) || !outfits.value) return
  const next = !outfit.favorite
  pendingFavorites.add(outfit.id)
  outfits.value = outfits.value.map((entry) =>
    entry.id === outfit.id ? { ...entry, favorite: next } : entry
  )
  try {
    const updated = await updateOutfit(outfit.id, { favorite: next })
    outfits.value = outfits.value.map((entry) =>
      entry.id === updated.id ? updated : entry
    )
  } catch {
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

const rows = computed(() =>
  (outfits.value ?? []).map((outfit) => ({
    outfit,
    items: outfit.itemIds.map((id) => itemsById.value.get(id)).filter((i): i is Item => !!i),
  }))
)

const visibleRows = computed(() =>
  viewFilter.value === 'favorites'
    ? rows.value.filter((row) => row.outfit.favorite)
    : rows.value
)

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
  padding: 4px 0 var(--sp-8);
}
</style>
