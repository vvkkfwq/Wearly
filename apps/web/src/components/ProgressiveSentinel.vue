<template>
  <div class="load-sentinel" :class="{ 'with-tab-clearance': bottomClearance }">
    <component
      v-if="hasMore && manualFallback"
      :is="'button'"
      type="button"
      class="load-more-btn"
      @click="emit('load-more')"
    >
      加载更多
    </component>
    <slot v-else-if="hasMore" />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  hasMore: boolean
  manualFallback: boolean
  bottomClearance?: boolean
}>(), {
  bottomClearance: false,
})

const emit = defineEmits<{ 'load-more': [] }>()
</script>

<style lang="scss" scoped>
.load-sentinel {
  display: flex;
  flex-direction: column;
  min-height: 1px;
}

.load-sentinel.with-tab-clearance {
  padding-bottom: calc(60px + env(safe-area-inset-bottom, 0px));
}

.load-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  min-height: 38px;
  margin-top: 16px;
  padding: 0 18px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink-2);
  font: 500 var(--fs-action)/1 var(--font-display);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
}

.load-more-btn:active {
  background: var(--canvas);
}
</style>
