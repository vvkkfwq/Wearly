<template>
  <view class="catalog-page composer">
    <CatalogPageHeader
      :title="editingId ? '编辑搭配' : '新建搭配'"
      :menu-label="editingId ? '搭配操作' : undefined"
      :menu-disabled="!initialLoaded || saving"
      @back="goBack"
      @menu="openMenu"
    />

    <view class="preview garment-surface" :class="{ empty: !selected.length }">
      <OutfitPuzzle v-if="selected.length" :items="selected" />
      <view v-else class="preview-empty">
        <text class="empty-title">搭配画布</text>
        <text class="empty-sub">在下方轻点单品即可实时预览</text>
      </view>
    </view>

    <scroll-view v-if="selected.length" class="selected-tray" scroll-x :show-scrollbar="false">
      <view class="tray-row">
        <view v-for="item in selected" :key="item.id" class="tray-chip">
          <view class="tray-thumb garment-surface">
            <GarmentImage :item="item" />
          </view>
          <component
            :is="'button'"
            class="tray-remove"
            :aria-label="`移除${categoryLabel(item.category)}`"
            @click="onToggle(item)"
          >
            <image class="tray-remove-icon" src="/static/close-sm.svg" mode="aspectFit" aria-hidden="true" />
          </component>
        </view>
      </view>
    </scroll-view>

    <section class="picker" aria-labelledby="picker-heading">
      <view class="picker-head">
        <h2 id="picker-heading">选择单品</h2>
        <text v-if="allItems" class="picker-hint">{{ pickerItems.length }} 件可选</text>
      </view>
      <view class="picker-tabs">
        <CategoryTabs v-model="filter" :counts="categoryCounts" />
      </view>

      <text v-if="!initialLoaded" class="t-label picker-message">正在加载搭配…</text>
      <EmptyState v-else-if="loadFailed" text="衣橱加载失败。" action="重试" @action="loadWardrobe" />
      <SkeletonGrid v-else-if="allItems === null" :columns="3" :count="6" />
      <text v-else-if="!pickerItems.length" class="t-label picker-message">这个品类还没有单品</text>
      <ItemGrid
        v-else
        :items="pickerItems"
        :selected-ids="selectedIds"
        :columns="3"
        @select="onToggle"
      />
    </section>

    <aside class="dock">
      <view class="dock-pill">
        <view class="dock-meta">
          <text class="dock-count" aria-live="polite">已选 {{ selected.length }} 件</text>
          <component
            v-if="selected.length > 0 && !saving"
            :is="'button'"
            class="clear-btn"
            @click="clearSelection"
          >清空</component>
        </view>
        <component
          :is="'button'"
          class="catalog-action save"
          :disabled="!initialLoaded || !selected.length || saving"
          @click="onSave"
        >
          {{ saving ? '保存中…' : '保存搭配' }}
        </component>
      </view>
    </aside>

    <CatalogPopup
      v-model:open="popupOpen"
      :title="confirmingDelete ? '删除这套搭配？' : '搭配操作'"
      :confirm-label="confirmingDelete ? '删除搭配' : undefined"
      message="衣服还在衣橱里。这套搭配会从列表中删除。"
      :busy="deleting"
      @confirm="removeOutfit"
    >
      <div v-if="!confirmingDelete" class="popup-choices">
        <component :is="'button'" class="popup-choice" @click="toggleFavorite">
          {{ favorite ? '取消收藏' : '收藏搭配' }}
        </component>
        <component :is="'button'" class="popup-choice destructive" @click="confirmingDelete = true">
          删除搭配
        </component>
      </div>
    </CatalogPopup>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import CatalogPopup from '@/components/CatalogPopup.vue'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CategoryTabs, { type CategoryFilter } from '@/components/CategoryTabs.vue'
import EmptyState from '@/components/EmptyState.vue'
import GarmentImage from '@/components/GarmentImage.vue'
import ItemGrid from '@/components/ItemGrid.vue'
import OutfitPuzzle from '@/components/OutfitPuzzle.vue'
import SkeletonGrid from '@/components/SkeletonGrid.vue'
import { listItems } from '@/api/items'
import { createOutfit, deleteOutfit, getOutfit, updateOutfit } from '@/api/outfits'
import { CATEGORIES, categoryLabel } from '@/domain/categories'
import { toggleSelection } from '@/domain/outfitSelection'
import type { Item } from '@/domain/types'

const filter = ref<CategoryFilter>('all')
const allItems = ref<Item[] | null>(null)
const loadFailed = ref(false)
const selected = ref<Item[]>([])
const initialLoaded = ref(false)
const saving = ref(false)
const editingId = ref('')
const favorite = ref(false)
const popupOpen = ref(false)
const confirmingDelete = ref(false)
const deleting = ref(false)

async function loadWardrobe() {
  loadFailed.value = false
  try {
    allItems.value = await listItems()
  } catch {
    loadFailed.value = true
  }
}

onLoad(async (query) => {
  editingId.value = (query?.id as string) ?? ''
  const preselectId = (query?.itemId as string) ?? ''
  uni.setNavigationBarTitle({ title: editingId.value ? '编辑搭配' : '新建搭配' })

  if (!editingId.value) {
    await loadWardrobe()
    if (preselectId && allItems.value) {
      const target = allItems.value.find((entry) => entry.id === preselectId)
      if (target) selected.value = [target]
    }
    initialLoaded.value = true
    return
  }

  try {
    const [outfit, all] = await Promise.all([
      getOutfit(editingId.value),
      listItems({ includeArchived: true }),
    ])
    if (!outfit) {
      uni.showToast({ title: '找不到这套搭配', icon: 'none' })
      goBack()
      return
    }
    allItems.value = all.filter((entry) => !entry.archived)
    favorite.value = outfit.favorite
    const byId = new Map(all.map((i) => [i.id, i]))
    selected.value = outfit.itemIds.map((x) => byId.get(x)).filter((i): i is Item => !!i)
    initialLoaded.value = true
  } catch {
    uni.showToast({ title: '搭配加载失败，请重试', icon: 'none' })
    goBack()
  }
})

const selectedIds = computed(() => selected.value.map((item) => item.id))

const categoryCounts = computed<Partial<Record<CategoryFilter, number>>>(() => {
  if (!allItems.value) return {}
  const map: Partial<Record<CategoryFilter, number>> = { all: allItems.value.length }
  for (const def of CATEGORIES) map[def.key] = 0
  for (const item of allItems.value) {
    map[item.category] = (map[item.category] ?? 0) + 1
  }
  return map
})

const pickerItems = computed(() => {
  const available = allItems.value ?? []
  if (filter.value !== 'all') {
    const matching = available.filter((item) => item.category === filter.value)
    const archived = selected.value.filter((item) => item.archived && item.category === filter.value)
    return [...archived, ...matching]
  }
  return [...selected.value, ...available.filter((item) => !selectedIds.value.includes(item.id))]
})

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/outfits/index' })
  }
}

function onToggle(item: Item) {
  const previous = selected.value
  selected.value = toggleSelection(previous, item)

  if (!previous.some((entry) => entry.id === item.id)) {
    const removed = previous.filter((entry) => !selectedIds.value.includes(entry.id))
    if (removed.length) {
      const categories = [...new Set(removed.map((entry) => categoryLabel(entry.category)))]
      uni.showToast({ title: `已替换${categories.join('、')}`, icon: 'none' })
    }
  }
}

function clearSelection() {
  selected.value = []
}

function openMenu() {
  confirmingDelete.value = false
  popupOpen.value = true
}

async function toggleFavorite() {
  popupOpen.value = false
  try {
    const updated = await updateOutfit(editingId.value, { favorite: !favorite.value })
    favorite.value = updated.favorite
    uni.showToast({ title: favorite.value ? '已收藏' : '已取消收藏', icon: 'none' })
  } catch {
    uni.showToast({ title: '操作失败，请重试', icon: 'none' })
  }
}

async function removeOutfit() {
  if (!editingId.value || deleting.value) return
  deleting.value = true
  try {
    await deleteOutfit(editingId.value)
    popupOpen.value = false
    uni.switchTab({ url: '/pages/outfits/index' })
  } catch {
    uni.showToast({ title: '删除失败，请重试', icon: 'none' })
  } finally {
    deleting.value = false
  }
}

async function onSave() {
  if (!initialLoaded.value || !selected.value.length || saving.value) return
  saving.value = true
  try {
    if (editingId.value) {
      await updateOutfit(editingId.value, { itemIds: selectedIds.value })
    } else {
      await createOutfit(selectedIds.value)
    }
    goBack()
  } catch {
    uni.showToast({ title: '保存失败，请重试', icon: 'none' })
  } finally {
    saving.value = false
  }
}
</script>

<style lang="scss" scoped>
.composer {
  max-width: 540px;
  padding-bottom: calc(108px + env(safe-area-inset-bottom, 0px));
}

.preview {
  position: relative;
  height: clamp(204px, min(calc(100svh - 370px), calc((100vw - 2 * var(--gutter)) / 1.15)), 376px);
  margin-top: 4px;
  padding: 7% 9%;
  border: 1px solid var(--line);
  border-radius: 24px;
  box-shadow: var(--shadow-sm);
}

.preview.empty {
  border-style: dashed;
  border-color: var(--line-strong);
  box-shadow: none;
}

.preview-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  text-align: center;
}

.empty-title {
  color: var(--ink-2);
  font-size: var(--fs-body);
  font-weight: 500;
}

.empty-sub {
  color: var(--ink-3);
  font-size: var(--fs-label);
}

.selected-tray {
  margin-top: 12px;
  white-space: nowrap;
}

.tray-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 6px 4px 2px;
}

.tray-chip {
  position: relative;
  flex: 0 0 auto;
  width: 52px;
  height: 52px;
}

.tray-thumb {
  width: 100%;
  height: 100%;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 14px;
  overflow: hidden;
}

.tray-remove {
  position: absolute;
  top: -4px;
  right: -4px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
}

.tray-remove-icon {
  width: 11px;
  height: 11px;
}

.picker {
  margin-top: 16px;
}

.picker-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
}

.picker h2 {
  margin: 0;
  font: 600 16px/1.3 var(--font-display);
  letter-spacing: -0.015em;
}

.picker-hint {
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-variant-numeric: tabular-nums;
}

.picker-tabs {
  margin-bottom: 10px;
}

.picker-message {
  display: block;
  padding: var(--sp-6) 0;
  text-align: center;
}

.dock {
  position: fixed;
  inset: auto 0 calc(14px + env(safe-area-inset-bottom, 0px));
  z-index: 10;
  padding-inline: var(--gutter);
  pointer-events: none;
}

.dock-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  max-width: calc(540px - 2 * var(--gutter));
  margin-inline: auto;
  padding: 7px 7px 7px 18px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow: var(--shadow-float);
  pointer-events: auto;
}

.dock-meta {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dock-count {
  color: var(--ink);
  font-size: var(--fs-action);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.clear-btn {
  padding: 4px 8px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink-2);
  font: 500 12px/1.2 var(--font-display);
  cursor: pointer;
}

.save {
  min-width: 118px;
  box-shadow: none;
}

.save:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
