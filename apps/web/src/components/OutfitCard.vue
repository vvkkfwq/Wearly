<template>
  <view class="card-shell">
    <component
      :is="'button'"
      class="card garment-surface"
      :aria-label="ariaLabel || `${items.length} 件单品${favorite ? '，已收藏' : ''}`"
      @click="emit('select')"
    >
      <view class="puzzle-area">
        <OutfitPuzzle :items="items" dense />
      </view>
      <view v-if="showCount" class="piece-pill">
        <text>{{ items.length }} 件</text>
      </view>
    </component>

    <component
      v-if="canFavorite"
      :is="'button'"
      class="fav-btn"
      :class="{ on: favorite }"
      :aria-label="favorite ? '取消收藏' : '收藏搭配'"
      :aria-pressed="Boolean(favorite)"
      @click.stop="emit('toggle-favorite')"
    >
      <image
        class="fav-icon"
        :src="favorite ? '/static/heart-on.svg' : '/static/heart.svg'"
        mode="aspectFit"
        aria-hidden="true"
      />
    </component>
    <view v-else-if="favorite" class="fav-indicator" aria-hidden="true">
      <image class="fav-icon" src="/static/heart-on.svg" mode="aspectFit" />
    </view>
  </view>
</template>

<script setup lang="ts">
import OutfitPuzzle from './OutfitPuzzle.vue'
import type { Item } from '@/domain/types'

withDefaults(defineProps<{
  items: Item[]
  favorite?: boolean
  canFavorite?: boolean
  showCount?: boolean
  ariaLabel?: string
}>(), {
  favorite: false,
  canFavorite: false,
  showCount: true,
})

const emit = defineEmits<{ select: []; 'toggle-favorite': [] }>()
</script>

<style lang="scss" scoped>
.card-shell {
  position: relative;
  min-width: 0;
}

.card {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: var(--outfit-card-ratio);
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.2s var(--ease-out), box-shadow 0.2s ease;
  -webkit-tap-highlight-color: transparent;
}

.card:active {
  transform: scale(0.98);
}

.puzzle-area {
  position: absolute;
  inset: 9% 8% 12%;
}

.piece-pill {
  position: absolute;
  left: 10px;
  bottom: 10px;
  padding: 3px 9px;
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: var(--ink-2);
  font-size: var(--fs-tab);
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: 0.01em;
}

.fav-btn,
.fav-indicator {
  position: absolute;
  top: 9px;
  right: 9px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.76);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--shadow-xs);
}

.fav-btn {
  cursor: pointer;
  transition: transform 0.18s var(--ease-out), background-color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.fav-btn:active {
  transform: scale(0.86);
}

.fav-btn.on {
  background: rgba(255, 255, 255, 0.94);
}

.fav-icon {
  width: 15px;
  height: 15px;
}
</style>
