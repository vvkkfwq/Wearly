<script lang="ts">
import { setUnauthorizedHandler } from '@/api/http'
import { clearLoadedUris } from '@/domain/imageLoadCache'

let redirectingToLogin = false

function redirectToLogin() {
  if (redirectingToLogin) return
  clearLoadedUris()
  const pages = getCurrentPages()
  const current = pages[pages.length - 1]?.route
  if (current === 'pages/login/index') return
  redirectingToLogin = true
  uni.reLaunch({
    url: '/pages/login/index',
    complete: () => {
      window.setTimeout(() => {
        redirectingToLogin = false
      }, 300)
    },
  })
}

export default {
  onLaunch() {
    setUnauthorizedHandler(redirectToLogin)
  },
}
</script>

<style lang="scss">
uni-view,
uni-scroll-view,
uni-swiper,
uni-swiper-item,
uni-button,
uni-input,
uni-textarea,
uni-image,
uni-text {
  box-sizing: border-box;
}

html,
body,
page {
  scrollbar-width: none;
  -ms-overflow-style: none;
  background: var(--bg);
}

html::-webkit-scrollbar,
body::-webkit-scrollbar,
page::-webkit-scrollbar {
  display: none;
}

page {
  background: var(--bg);
  color: var(--ink);
  font-family: $font-stack;
  font-size: var(--fs-body);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* H5 底部原生 tabBar 细节美化 */
.uni-tabbar {
  background: rgba(250, 249, 246, 0.92) !important;
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
}

.uni-tabbar-border {
  background-color: rgba(24, 24, 27, 0.07) !important;
}

/* uni-tabbar 层级为 998，uni-popup 移动端默认 99 会被底栏遮挡；
   提升至 999 压过底栏，同时因 DOM 位于系统 uni-toast(999) 之前仍不遮挡提示 */
.uni-popup {
  z-index: 999 !important;
}

.t-title  { font-size: var(--fs-title);  font-weight: 600; line-height: 1.3; letter-spacing: -0.02em; }
.t-body   { font-size: var(--fs-body);   font-weight: 400; }
.t-action { font-size: var(--fs-action); font-weight: 500; }
.t-label  { font-size: var(--fs-label);  font-weight: 400; color: var(--ink-2); }
.t-tab    { font-size: var(--fs-tab);    font-weight: 500; }

.page-body { padding: var(--sp-4); }

/* 影棚柔光浅石膏底，确保浅色与大地色衣物均有清晰边界 */
.garment-surface {
  background-color: var(--canvas);
  background-image: radial-gradient(circle at 50% 32%, #F7F6F2 0%, #EFECE6 100%);
}

/* 统一暖石膏微扫光加载层，供骨架屏与卡片图片加载复用 */
.shimmer-overlay {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.22s ease;
}

.shimmer-overlay.done {
  opacity: 0;
}

.shimmer-overlay::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    105deg,
    rgba(255, 255, 255, 0) 28%,
    rgba(255, 255, 255, 0.58) 50%,
    rgba(255, 255, 255, 0) 72%
  );
  animation: wearly-shimmer-sweep 1.45s linear infinite;
}

.shimmer-overlay.done::after {
  animation: none;
}

@keyframes wearly-shimmer-sweep {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

@media (prefers-reduced-motion: reduce) {
  .shimmer-overlay::after {
    animation: none;
  }
}

.catalog-page {
  max-width: var(--content-width);
  padding-inline: var(--gutter);
  margin-inline: auto;
}

.catalog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: calc(18px + env(safe-area-inset-top, 0px)) 0 14px;
}

.catalog-brand {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.catalog-heading {
  margin: 0;
  color: var(--ink);
  font: 500 30px/1.1 var(--font-serif);
  letter-spacing: 0.02em;
}

.catalog-sub {
  color: var(--ink-3);
  font: 500 var(--fs-label)/1.3 var(--font-display);
  letter-spacing: 0.08em;
  font-variant-numeric: tabular-nums;
}

.catalog-action,
.text-action {
  min-height: 44px;
  border: 0;
  border-radius: var(--r-pill);
  padding: 0 18px;
  font: 500 var(--fs-action)/1.2 #{$font-stack};
  cursor: pointer;
  transition: transform 0.18s var(--ease-out), background-color 0.18s ease, opacity 0.18s ease, box-shadow 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.catalog-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 0 0 auto;
  background: var(--brand);
  color: var(--on-brand);
  box-shadow: var(--shadow-sm);
}

.catalog-action:active:not(:disabled) {
  transform: scale(0.97);
}

.catalog-action.header-pill {
  min-height: 38px;
  padding: 0 15px;
  font-size: 13px;
}

.settings-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.16s var(--ease-out), background-color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}

.settings-icon-btn:active {
  transform: scale(0.93);
  background: var(--canvas);
}

.settings-icon {
  width: 19px;
  height: 19px;
}

.action-icon {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
}

.text-action {
  min-height: 36px;
  padding: 0 10px;
  background: transparent;
  color: var(--ink-2);
}

.text-action:active:not(:disabled) {
  opacity: 0.65;
}

button:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 3px;
}

@media (min-width: 680px) {
  .catalog-header { padding-top: 28px; }
}
</style>
