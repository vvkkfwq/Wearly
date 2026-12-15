<template>
  <view class="catalog-page settings-page">
    <CatalogPageHeader title="设置" @back="goBack" />

    <EmptyState
      v-if="loadFailed"
      class="state-box"
      text="设置加载失败。"
      action="重试"
      @action="load"
    />

    <template v-else-if="settings">
      <section class="settings-section" aria-labelledby="settings-ai-heading">
        <h2 id="settings-ai-heading" class="section-caption">AI 增强</h2>
        <view class="settings-card">
          <view class="setting-row static">
            <view class="setting-copy">
              <text class="setting-title">AI 服务</text>
              <text class="setting-sub">
                {{
                  settings.aiEnabled
                    ? '支持棚拍成图与自动识别'
                    : '暂未接入，当前使用免费本地抠图'
                }}
              </text>
            </view>
            <span class="status-pill" :class="{ ready: settings.aiEnabled }">
              <span class="status-dot" aria-hidden="true" />
              {{ statusBadgeText }}
            </span>
          </view>

          <component
            :is="'button'"
            type="button"
            class="setting-row border-top"
            :class="{ disabled: !canToggleAi || saving }"
            :aria-disabled="!canToggleAi || saving"
            :aria-pressed="effectiveStudioOn"
            @click="onToggleSetting('aiStudioDefault')"
          >
            <view class="setting-copy">
              <text class="setting-title">录入自动生成棚拍图</text>
              <text class="setting-sub">{{ studioSubtitle }}</text>
            </view>
            <span class="switch-track" :class="{ on: effectiveStudioOn }">
              <span class="switch-thumb" />
            </span>
          </component>

          <component
            :is="'button'"
            type="button"
            class="setting-row border-top"
            :class="{ disabled: !canToggleAi || saving }"
            :aria-disabled="!canToggleAi || saving"
            :aria-pressed="effectiveRecognizeOn"
            @click="onToggleSetting('aiRecognizeDefault')"
          >
            <view class="setting-copy">
              <text class="setting-title">录入自动 AI 识图建议</text>
              <text class="setting-sub">{{ recognizeSubtitle }}</text>
            </view>
            <span class="switch-track" :class="{ on: effectiveRecognizeOn }">
              <span class="switch-thumb" />
            </span>
          </component>
        </view>
      </section>

      <section class="settings-section" aria-labelledby="settings-account-heading">
        <h2 id="settings-account-heading" class="section-caption">空间与账号</h2>
        <view class="settings-card">
          <view class="setting-row compact static">
            <text class="setting-title">当前衣橱</text>
            <text class="setting-value">个人衣橱</text>
          </view>

          <component
            v-if="session?.required"
            :is="'button'"
            type="button"
            class="setting-row compact border-top"
            :disabled="loggingOut"
            @click="confirmLogoutOpen = true"
          >
            <text class="setting-title danger-text">
              {{ loggingOut ? '正在退出…' : '退出登录' }}
            </text>
          </component>
          <view v-else-if="session && !session.required" class="setting-row compact border-top static">
            <text class="setting-title">访问保护</text>
            <text class="setting-value">本地免口令</text>
          </view>
        </view>
      </section>
    </template>

    <CatalogPopup
      v-model:open="confirmLogoutOpen"
      title="退出登录？"
      confirm-label="退出登录"
      message="退出后需要重新输入访问口令进入衣橱。"
      :busy="loggingOut"
      @confirm="onLogout"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import CatalogPageHeader from '@/components/CatalogPageHeader.vue'
import CatalogPopup from '@/components/CatalogPopup.vue'
import EmptyState from '@/components/EmptyState.vue'
import { getSession, logout, type AuthSession } from '@/api/auth'
import { ApiError, isUnauthorizedError } from '@/api/http'
import { getSettings, updateSettings } from '@/api/settings'
import { clearLoadedUris } from '@/domain/imageLoadCache'
import { effectiveAiRecognizeDefault, effectiveAiStudioDefault, type WardrobeSettings } from '@/domain/types'

const settings = ref<WardrobeSettings | null>(null)
const session = ref<AuthSession | null>(null)
const loadFailed = ref(false)
const saving = ref(false)
const loggingOut = ref(false)
const confirmLogoutOpen = ref(false)

const providerDisplayName = computed(() => {
  if (!settings.value?.aiEnabled) return null
  if (settings.value.aiProvider === 'ark') return '火山方舟'
  return settings.value.aiProvider
})

const statusBadgeText = computed(() => {
  if (!settings.value?.aiEnabled) return '未配置'
  return providerDisplayName.value ? `已就绪 · ${providerDisplayName.value}` : '已就绪'
})

const canToggleAi = computed(() => Boolean(settings.value?.aiEnabled))

const effectiveStudioOn = computed(() =>
  settings.value ? effectiveAiStudioDefault(settings.value) : false,
)

const effectiveRecognizeOn = computed(() =>
  settings.value ? effectiveAiRecognizeDefault(settings.value) : false,
)

const studioSubtitle = computed(() => {
  if (!settings.value) return ''
  if (!settings.value.aiEnabled) {
    return '接入 AI 服务后即可开启'
  }
  return settings.value.aiStudioDefault
    ? '选图后自动生成 AI 棚拍图，会消耗 AI 额度'
    : '选图后停留在原图，选好品类再手动生成棚拍图'
})

const recognizeSubtitle = computed(() => {
  if (!settings.value) return ''
  if (!settings.value.aiEnabled) {
    return '接入 AI 服务后即可开启'
  }
  return settings.value.aiRecognizeDefault
    ? '选图后自动识别品类与标签，会消耗 AI 额度'
    : '选图后不自动识图，可在录入页手动点击「开始识图」'
})

async function load() {
  loadFailed.value = false
  try {
    const [freshSettings, freshSession] = await Promise.all([
      getSettings(),
      getSession(),
    ])
    settings.value = freshSettings
    session.value = freshSession
  } catch (error) {
    if (!isUnauthorizedError(error)) loadFailed.value = true
  }
}

onShow(load)

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/wardrobe/index' })
  }
}

async function onToggleSetting(key: 'aiStudioDefault' | 'aiRecognizeDefault') {
  if (!settings.value || saving.value) return
  if (!settings.value.aiEnabled) {
    uni.showToast({ title: '请先在服务端接入 AI 服务', icon: 'none' })
    return
  }

  const next = !settings.value[key]
  saving.value = true
  try {
    settings.value = await updateSettings({ [key]: next })
  } catch (error) {
    if (isUnauthorizedError(error)) return
    if (error instanceof ApiError && error.code === 'ai_unavailable') {
      uni.showToast({ title: 'AI 服务暂不可用', icon: 'none' })
    } else {
      uni.showToast({ title: '保存失败，请重试', icon: 'none' })
    }
    void load()
  } finally {
    saving.value = false
  }
}

async function onLogout() {
  if (loggingOut.value) return
  loggingOut.value = true
  try {
    await logout()
    clearLoadedUris()
    confirmLogoutOpen.value = false
    uni.reLaunch({ url: '/pages/login/index' })
  } catch (error) {
    if (!isUnauthorizedError(error)) {
      uni.showToast({ title: '退出失败，请重试', icon: 'none' })
    }
  } finally {
    loggingOut.value = false
  }
}
</script>

<style lang="scss" scoped>
.settings-page {
  max-width: 540px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom, 0px));
}

.state-box {
  margin-top: var(--sp-6);
}

.settings-section {
  margin-top: var(--sp-5);
}

.section-caption {
  margin: 0 0 8px 4px;
  color: var(--ink-3);
  font: 500 var(--fs-label)/1.3 var(--font-display);
}

.settings-card {
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--surface);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  width: 100%;
  min-height: 62px;
  padding: 14px 16px;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.setting-row.compact {
  min-height: 54px;
}

.setting-row:active:not(.static):not(.disabled):not(:disabled) {
  background: var(--bg);
}

.setting-row.static {
  cursor: default;
}

.setting-row.disabled {
  opacity: 0.62;
}

.border-top {
  border-top: 1px solid var(--line);
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.setting-title {
  color: var(--ink);
  font-size: var(--fs-body);
  font-weight: 500;
}

.setting-sub {
  color: var(--ink-2);
  font-size: var(--fs-label);
  line-height: 1.45;
}

.setting-value {
  color: var(--ink-2);
  font-size: var(--fs-action);
  white-space: nowrap;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 5px 11px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--bg);
  color: var(--ink-3);
  font-size: var(--fs-label);
  font-weight: 500;
  white-space: nowrap;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ink-3);
}

.status-pill.ready {
  border-color: var(--line-strong);
  background: var(--canvas);
  color: var(--ink);
}

.status-pill.ready .status-dot {
  background: #2E7D5B;
}

.switch-track {
  position: relative;
  flex: 0 0 auto;
  width: 46px;
  height: 28px;
  border-radius: var(--r-pill);
  background: var(--canvas-2);
  transition: background-color 0.18s ease;
}

.switch-track.on {
  background: var(--brand);
}

.switch-thumb {
  position: absolute;
  left: 3px;
  top: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: var(--shadow-xs);
  transition: transform 0.18s var(--ease-out);
}

.switch-track.on .switch-thumb {
  transform: translateX(18px);
}

.danger-text {
  color: var(--accent);
}
</style>
