<template>
  <view class="login-page">
    <view class="login-shell">
      <header class="brand-head">
        <text class="catalog-wordmark wordmark">Wearly</text>
        <h1 class="heading">欢迎回来</h1>
        <text class="subtitle">输入共享口令进入衣橱</text>
      </header>

      <component :is="'form'" class="login-card" @submit.prevent="onSubmit">
        <view class="field-wrap">
          <component
            :is="'input'"
            class="passcode-input"
            :type="revealed ? 'text' : 'password'"
            :value="passcode"
            :disabled="submitting"
            placeholder="输入口令"
            autocomplete="current-password"
            enterkeyhint="go"
            @input="onPasscodeInput"
          />
          <component
            :is="'button'"
            type="button"
            class="reveal-btn"
            :aria-label="revealed ? '隐藏口令' : '显示口令'"
            @click="revealed = !revealed"
          >
            {{ revealed ? '隐藏' : '显示' }}
          </component>
        </view>

        <text v-if="displayedError" class="error-text" role="alert" aria-live="polite">{{ displayedError }}</text>

        <component
          :is="'button'"
          type="submit"
          class="catalog-action submit-btn"
          :disabled="submitting || lockRemainingSeconds > 0 || !passcode.trim()"
        >
          {{ submitting ? '验证中…' : (lockRemainingSeconds > 0 ? '请稍候重试' : '进入衣橱') }}
        </component>
      </component>

      <text class="footnote">登录成功后，当前设备将长期保持登录状态。</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { getSession, login } from '@/api/auth'
import { ApiError } from '@/api/http'

const passcode = ref('')
const revealed = ref(false)
const submitting = ref(false)
const errorMessage = ref('')
const lockedUntil = ref<number | null>(null)
const nowMs = ref(Date.now())
let countdownTimer: number | undefined

const lockRemainingSeconds = computed(() => {
  if (lockedUntil.value === null) return 0
  return Math.max(0, Math.ceil((lockedUntil.value - nowMs.value) / 1000))
})

const displayedError = computed(() => {
  if (lockRemainingSeconds.value > 0) {
    return `尝试次数过多，请 ${formatCountdown(lockRemainingSeconds.value)}后再试。`
  }
  return errorMessage.value
})

function stopCountdown() {
  if (countdownTimer !== undefined) {
    window.clearInterval(countdownTimer)
    countdownTimer = undefined
  }
}

function ensureCountdownRunning() {
  if (countdownTimer !== undefined || lockedUntil.value === null) return
  countdownTimer = window.setInterval(() => {
    nowMs.value = Date.now()
    if (lockedUntil.value !== null && nowMs.value >= lockedUntil.value) {
      lockedUntil.value = null
      stopCountdown()
    }
  }, 1000)
}

function startLockout(seconds: number | undefined) {
  const durationSeconds = Math.max(1, seconds ?? 60)
  nowMs.value = Date.now()
  lockedUntil.value = nowMs.value + durationSeconds * 1000
  errorMessage.value = ''
  stopCountdown()
  ensureCountdownRunning()
}

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  if (mins === 0) return `${secs} 秒`
  if (secs === 0) return `${mins} 分钟`
  return `${mins} 分 ${secs} 秒`
}

function enterApp() {
  stopCountdown()
  lockedUntil.value = null
  uni.switchTab({ url: '/pages/outfits/index' })
}

onShow(async () => {
  nowMs.value = Date.now()
  if (lockedUntil.value !== null) {
    if (nowMs.value >= lockedUntil.value) {
      lockedUntil.value = null
      stopCountdown()
    } else {
      ensureCountdownRunning()
    }
  }
  try {
    const session = await getSession()
    if (!session.required || session.authenticated) {
      enterApp()
    }
  } catch {
    // 会话检查失败时保持在登录页，允许用户重试登录
  }
})

onHide(stopCountdown)
onUnload(stopCountdown)

function onPasscodeInput(event: Event) {
  passcode.value = (event.target as HTMLInputElement | null)?.value ?? ''
  if (errorMessage.value) errorMessage.value = ''
}

async function onSubmit() {
  const value = passcode.value.trim()
  if (!value || submitting.value || lockRemainingSeconds.value > 0) return
  submitting.value = true
  errorMessage.value = ''
  try {
    await login(value)
    passcode.value = ''
    enterApp()
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 'too_many_attempts') {
        startLockout(error.details?.retryAfterSeconds)
      } else if (error.code === 'invalid_passcode') {
        const left = error.details?.remainingAttempts
        errorMessage.value = typeof left === 'number' && left > 0
          ? `口令不正确，还可尝试 ${left} 次。`
          : '口令不正确，请重试。'
      } else {
        errorMessage.value = '登录失败，请检查网络后重试。'
      }
    } else {
      errorMessage.value = '登录失败，请检查网络后重试。'
    }
  } finally {
    submitting.value = false
  }
}
</script>

<style lang="scss" scoped>
.login-page {
  display: flex;
  min-height: 100svh;
  align-items: center;
  justify-content: center;
  padding: var(--sp-6) var(--gutter) calc(var(--sp-8) + env(safe-area-inset-bottom, 0px));
  background: var(--bg);
}

.login-shell {
  width: 100%;
  max-width: 360px;
}

.brand-head {
  text-align: center;
  margin-bottom: var(--sp-6);
}

.wordmark {
  margin-bottom: 10px;
  font-size: 14px;
}

.heading {
  margin: 0;
  color: var(--ink);
  font: 600 28px/1.2 var(--font-display);
  letter-spacing: -0.03em;
}

.subtitle {
  display: block;
  margin-top: 8px;
  color: var(--ink-2);
  font-size: var(--fs-action);
}

.login-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 24px;
  background: var(--surface);
  box-shadow: var(--shadow-sm);
}

.field-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px 4px 16px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-pill);
  background: var(--bg);
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.field-wrap:focus-within {
  border-color: var(--brand);
  background: var(--surface);
}

.passcode-input {
  flex: 1;
  min-width: 0;
  height: 42px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: 400 var(--fs-body)/1.2 var(--font-display);
  outline: none;
}

.passcode-input::placeholder {
  color: var(--ink-3);
}

.reveal-btn {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink-2);
  font: 500 13px/1 var(--font-display);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.error-text {
  padding: 0 4px;
  color: var(--accent);
  font-size: var(--fs-label);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.submit-btn {
  width: 100%;
  min-height: 48px;
}

.submit-btn:disabled {
  opacity: 0.42;
  cursor: default;
}

.footnote {
  display: block;
  margin-top: 16px;
  color: var(--ink-3);
  font-size: var(--fs-label);
  text-align: center;
}
</style>
