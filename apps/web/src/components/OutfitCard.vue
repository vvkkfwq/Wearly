<template>
  <view class="card-shell">
    <component
      :is="'button'"
      class="card garment-surface"
      :aria-label="ariaLabel || `${items.length} 件单品${favorite ? '，已收藏' : ''}`"
      @click="emit('select')"
    >
      <view class="puzzle-area">
        <OutfitPuzzle :items="items" dense :eager="eager" />
      </view>
    </component>

    <component
      v-if="canFavorite"
      :is="'button'"
      class="fav-btn"
      :class="{ on: favorite, 'pop-on': popState === 'on', 'pop-off': popState === 'off' }"
      :aria-label="favorite ? '取消收藏' : '收藏搭配'"
      :aria-pressed="Boolean(favorite)"
      @click.stop="emit('toggle-favorite')"
    >
      <image
        class="fav-icon"
        :src="favorite ? '/static/heart-on.svg' : '/static/heart.svg'"
        mode="aspectFit"
        aria-hidden="true"
        @animationend="clearPop"
      />
    </component>
    <view v-else-if="favorite" class="fav-indicator" aria-hidden="true">
      <image class="fav-icon" src="/static/heart-on.svg" mode="aspectFit" />
    </view>
  </view>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { prefersReducedMotion } from '@/domain/reducedMotion'
import OutfitPuzzle from './OutfitPuzzle.vue'
import type { Item } from '@/domain/types'

const props = withDefaults(defineProps<{
  items: Item[]
  favorite?: boolean
  canFavorite?: boolean
  eager?: boolean
  ariaLabel?: string
}>(), {
  favorite: false,
  canFavorite: false,
  eager: false,
})

const emit = defineEmits<{ select: []; 'toggle-favorite': [] }>()

const popState = ref<'on' | 'off' | null>(null)
let popTimer: ReturnType<typeof setTimeout> | null = null

function clearPop() {
  if (popTimer !== null) {
    clearTimeout(popTimer)
    popTimer = null
  }
  popState.value = null
}

watch(
  () => props.favorite,
  (next, prev) => {
    clearPop()
    if (next === prev || prefersReducedMotion()) return
    popState.value = next ? 'on' : 'off'
    popTimer = setTimeout(() => {
      popTimer = null
      popState.value = null
    }, 360)
  },
)

onBeforeUnmount(clearPop)
</script>

<style lang="scss" scoped>
.card-shell {
  position: relative;
  z-index: 0;
  min-width: 0;
  isolation: isolate;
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
  inset: 0;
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

/* 保持 32px 视觉尺寸不变；按钮含左右 1px 边框，padding-box 为 30px，各向外扩 7px 达到精确 44×44px 热区 */
.fav-btn::before {
  content: '';
  position: absolute;
  inset: -7px;
  border-radius: var(--r-pill);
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

.fav-btn.pop-on .fav-icon {
  animation: wearly-heart-pop 0.32s var(--ease-out);
}

.fav-btn.pop-off .fav-icon {
  animation: wearly-heart-unpop 0.2s ease-out;
}

@keyframes wearly-heart-pop {
  0% { transform: scale(0.78); }
  45% { transform: scale(1.24); }
  100% { transform: scale(1); }
}

@keyframes wearly-heart-unpop {
  0% { transform: scale(1.1); }
  100% { transform: scale(1); }
}

@media (prefers-reduced-motion: reduce) {
  .fav-btn.pop-on .fav-icon,
  .fav-btn.pop-off .fav-icon {
    animation: none;
  }
}
</style>
