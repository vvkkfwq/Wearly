<template>
  <view class="wrap">
    <image
      v-if="!failed"
      class="img"
      :class="{ cutout: item.cutoutUri }"
      :src="displayUri(item)"
      mode="aspectFit"
      @error="failed = true"
    />
    <text v-else class="fallback">{{ categoryLabel(item.category) }}</text>
  </view>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { categoryLabel } from '@/domain/categories'
import { displayUri, type Item } from '@/domain/types'

const props = defineProps<{ item: Item }>()
const failed = ref(false)

watch(() => displayUri(props.item), () => { failed.value = false })
</script>

<style lang="scss" scoped>
.wrap {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.img {
  display: block;
  width: 100%;
  height: 100%;
}

.cutout {
  filter: drop-shadow(0 6px 12px rgba(24, 24, 27, 0.10)) drop-shadow(0 1px 2px rgba(24, 24, 27, 0.06));
}

.fallback {
  font-size: var(--fs-label);
  color: var(--ink-3);
  text-align: center;
}
</style>
