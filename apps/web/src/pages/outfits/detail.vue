<template>
  <view class="catalog-page lookbook-page">
    <CatalogPageHeader
      title="搭配"
      :menu-label="outfit ? '搭配操作' : undefined"
      :menu-disabled="deleting"
      @back="goBack"
      @menu="openMenu"
    >
      <template v-if="outfit" #right>
        <component
          :is="'button'"
          class="header-fav"
          :class="{ on: outfit.favorite }"
          :aria-label="outfit.favorite ? '取消收藏' : '收藏搭配'"
          :aria-pressed="outfit.favorite"
          @click="toggleFavorite"
        >
          <image
            class="header-fav-icon"
            :src="outfit.favorite ? '/static/heart-on.svg' : '/static/heart.svg'"
            mode="aspectFit"
            aria-hidden="true"
          />
        </component>
      </template>
    </CatalogPageHeader>

    <EmptyState v-if="loadFailed" text="搭配加载失败。" action="重试" @action="load" />

    <template v-else-if="outfit">
      <view class="stage garment-surface">
        <OutfitPuzzle :items="items" />
      </view>

      <section class="pieces" aria-labelledby="pieces-heading">
        <view class="pieces-head">
          <h2 id="pieces-heading">包含单品</h2>
          <text class="pieces-count">{{ items.length }} 件</text>
        </view>
        <view class="pieces-grid">
          <component
            :is="'button'"
            v-for="item in items"
            :key="item.id"
            class="piece-card"
            @click="openItem(item.id)"
          >
            <view class="piece-thumb garment-surface">
              <GarmentImage :item="item" />
              <text v-if="item.archived" class="archived-tag">已移出</text>
            </view>
            <text class="piece-label">{{ categoryLabel(item.category) }}</text>
          </component>
        </view>
      </section>

      <aside class="dock">
        <view class="dock-pill">
          <component
            :is="'button'"
            class="dock-fav"
            :class="{ on: outfit.favorite }"
            :aria-pressed="outfit.favorite"
            @click="toggleFavorite"
          >
            <image
              class="dock-icon"
              :src="outfit.favorite ? '/static/heart-on.svg' : '/static/heart.svg'"
              mode="aspectFit"
              aria-hidden="true"
            />
            <span>{{ outfit.favorite ? '已收藏' : '收藏' }}</span>
          </component>
          <component :is="'button'" class="catalog-action dock-edit" @click="goEdit">
            <image class="action-icon" src="/static/edit.svg" mode="aspectFit" aria-hidden="true" />
            编辑搭配
          </component>
        </view>
      </aside>
    </template>

    <CatalogPopup
      v-model:open="popupOpen"
      :title="confirmingDelete ? '删除这套搭配？' : '搭配操作'"
      :confirm-label="confirmingDelete ? '删除搭配' : undefined"
      message="衣服还在衣橱里。这套搭配会从列表中删除。"
      :busy="deleting"
      @confirm="removeOutfit"
    >
      <div v-if="!confirmingDelete" class="popup-choices">
        <component :is="'button'" class="popup-choice" @click="goEditFromMenu">
          编辑搭配
        </component>
        <component :is="'button'" class="popup-choice" @click="toggleFavoriteFromMenu">
          {{ outfit?.favorite ? '取消收藏' : '收藏搭配' }}
        </component>
        <component :is="'button'" class="popup-choice destructive" @click="confirmingDelete = true">
          删除搭配
        </component>
      </div>
    </CatalogPopup>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CatalogPopup from '@/components/CatalogPopup.vue'
import EmptyState from '@/components/EmptyState.vue'
import GarmentImage from '@/components/GarmentImage.vue'
import OutfitPuzzle from '@/components/OutfitPuzzle.vue'
import { listItems } from '@/api/items'
import { deleteOutfit, getOutfit, updateOutfit } from '@/api/outfits'
import { categoryLabel } from '@/domain/categories'
import type { Item, Outfit } from '@/domain/types'

const id = ref('')
const outfit = ref<Outfit | null>(null)
const items = ref<Item[]>([])
const loadFailed = ref(false)
const popupOpen = ref(false)
const confirmingDelete = ref(false)
const deleting = ref(false)
const toggling = ref(false)

onLoad((query) => {
  id.value = (query?.id as string) ?? ''
})

onShow(load)

async function load() {
  if (!id.value) {
    goBack()
    return
  }
  loadFailed.value = false
  try {
    const [found, all] = await Promise.all([
      getOutfit(id.value),
      listItems({ includeArchived: true }),
    ])
    if (!found) {
      uni.showToast({ title: '找不到这套搭配', icon: 'none' })
      goBack()
      return
    }
    outfit.value = found
    const byId = new Map(all.map((entry) => [entry.id, entry]))
    items.value = found.itemIds
      .map((itemId) => byId.get(itemId))
      .filter((entry): entry is Item => Boolean(entry))
  } catch {
    loadFailed.value = true
  }
}

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/outfits/index' })
  }
}

function openMenu() {
  confirmingDelete.value = false
  popupOpen.value = true
}

function openItem(itemId: string) {
  uni.navigateTo({ url: `/pages/item/detail?id=${itemId}` })
}

function goEdit() {
  if (!outfit.value) return
  uni.navigateTo({ url: `/pages/outfits/create?id=${outfit.value.id}` })
}

function goEditFromMenu() {
  popupOpen.value = false
  goEdit()
}

async function toggleFavorite() {
  if (!outfit.value || toggling.value) return
  toggling.value = true
  const previous = outfit.value
  const next = !previous.favorite
  outfit.value = { ...previous, favorite: next }
  try {
    outfit.value = await updateOutfit(previous.id, { favorite: next })
  } catch {
    outfit.value = previous
    uni.showToast({ title: '操作失败，请重试', icon: 'none' })
  } finally {
    toggling.value = false
  }
}

async function toggleFavoriteFromMenu() {
  popupOpen.value = false
  await toggleFavorite()
}

async function removeOutfit() {
  if (!outfit.value || deleting.value) return
  deleting.value = true
  try {
    await deleteOutfit(outfit.value.id)
    popupOpen.value = false
    goBack()
  } catch {
    uni.showToast({ title: '删除失败，请重试', icon: 'none' })
  } finally {
    deleting.value = false
  }
}
</script>

<style lang="scss" scoped>
.lookbook-page {
  max-width: 540px;
  padding-bottom: calc(104px + env(safe-area-inset-bottom, 0px));
}

.header-fav {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--surface);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.18s var(--ease-out);
  -webkit-tap-highlight-color: transparent;
}

.header-fav:active {
  transform: scale(0.9);
}

.header-fav-icon {
  width: 17px;
  height: 17px;
}

.stage {
  aspect-ratio: 4 / 5;
  max-height: 54svh;
  margin-top: 6px;
  padding: 8% 9%;
  border: 1px solid var(--line);
  border-radius: 24px;
  box-shadow: var(--shadow-sm);
}

.pieces {
  margin-top: var(--sp-6);
}

.pieces-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: var(--sp-3);
}

.pieces-head h2 {
  margin: 0;
  font: 600 16px/1.3 var(--font-display);
  letter-spacing: -0.015em;
}

.pieces-count {
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-variant-numeric: tabular-nums;
}

.pieces-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 10px;
}

.piece-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.piece-card:active .piece-thumb {
  transform: scale(0.96);
}

.piece-thumb {
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  padding: 10%;
  border: 1px solid var(--line);
  border-radius: var(--r-tile);
  overflow: hidden;
  transition: transform 0.18s var(--ease-out);
}

.archived-tag {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 2px 6px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.7);
  color: var(--on-brand);
  font-size: 10px;
  line-height: 1.3;
}

.piece-label {
  padding-inline: 2px;
  color: var(--ink-2);
  font-size: var(--fs-label);
  font-weight: 500;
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
  gap: 10px;
  max-width: calc(540px - 2 * var(--gutter));
  margin-inline: auto;
  padding: 7px 7px 7px 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow: var(--shadow-float);
  pointer-events: auto;
}

.dock-fav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink);
  font: 500 var(--fs-action)/1 var(--font-display);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease, color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.dock-fav:active {
  transform: scale(0.96);
}

.dock-fav.on {
  background: var(--accent-soft);
  color: var(--accent);
}

.dock-icon {
  width: 16px;
  height: 16px;
}

.dock-edit {
  flex: 1;
  box-shadow: none;
}
</style>
