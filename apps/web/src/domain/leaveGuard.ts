import type { CapturePreviewMachine } from './captureState'
import type { DetailWorkMode } from './detailWork'

const SENTINEL_KEY = '__wearlyLeaveGuard'

export interface LeavePrompt {
  title: string
  message: string
  confirmLabel: string
}

export interface LeaveGuardEnv {
  getHistoryState: () => unknown
  getCurrentUrl: () => string
  pushState: (state: Record<string, unknown>, url: string) => void
  historyGo: (delta: number) => void
  canGoBack: () => boolean
  addPopStateListener: (fn: (event: { state?: unknown }) => void) => void
  removePopStateListener: (fn: (event: { state?: unknown }) => void) => void
  addBeforeUnloadListener: (fn: (event: { preventDefault: () => void; returnValue?: string }) => void) => void
  removeBeforeUnloadListener: (fn: (event: { preventDefault: () => void; returnValue?: string }) => void) => void
}

let nextGuardSeq = 0

export function createBrowserLeaveGuardEnv(canGoBack: () => boolean): LeaveGuardEnv | null {
  if (typeof window === 'undefined') return null
  return {
    getHistoryState: () => window.history.state,
    getCurrentUrl: () => window.location.href,
    pushState: (state, url) => window.history.pushState(state, '', url),
    historyGo: (delta) => window.history.go(delta),
    canGoBack,
    addPopStateListener: (fn) => window.addEventListener('popstate', fn),
    removePopStateListener: (fn) => window.removeEventListener('popstate', fn),
    addBeforeUnloadListener: (fn) => window.addEventListener('beforeunload', fn),
    removeBeforeUnloadListener: (fn) => window.removeEventListener('beforeunload', fn),
  }
}

/**
 * 轻量防误退守卫：
 * - 受保护期间注册 `beforeunload` 拦截误刷新/关闭标签页；
 * - 向浏览器历史栈压入保留原 `vue-router` `position` 的同页哨兵，拦截浏览器后退并回调 `onLeaveAttempt`；
 * - 退出受保护状态或确认离开时负责清理哨兵与监听，避免在正常返回路径多按一次返回。
 */
export function createLeaveGuard(options: {
  env: LeaveGuardEnv | null
  onLeaveAttempt: () => void
  guardId?: string
}) {
  const { env, onLeaveAttempt } = options
  let guardId = options.guardId ?? `wearly-guard-${++nextGuardSeq}`

  let sentinelState: 'idle' | 'armed' | 'popping' = 'idle'
  let guardedUrl: string | null = null
  let leaveAfterPop: (() => void) | undefined
  let desiredActive = false
  let disposed = false
  let beforeUnloadBound = false
  let popStateBound = false

  function readSentinelId(): string | undefined {
    if (!env) return
    const state = env.getHistoryState()
    if (!state || typeof state !== 'object') return
    const marker = (state as Record<string, unknown>)[SENTINEL_KEY]
    if (!marker || typeof marker !== 'object') return
    const { id, url } = marker as { id?: unknown; url?: unknown }
    if (url === env.getCurrentUrl() && typeof id === 'string') return id
  }

  function hasSentinelOnTop(): boolean {
    return readSentinelId() === guardId
  }

  function pushSentinel() {
    if (!env) return
    const current = env.getHistoryState()
    const base = current && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const url = env.getCurrentUrl()
    guardedUrl = url
    env.pushState({ ...base, [SENTINEL_KEY]: { id: guardId, url } }, url)
  }

  function popSentinel() {
    if (!env) return
    sentinelState = 'popping'
    env.historyGo(-1)
  }

  function onBeforeUnload(event: { preventDefault: () => void; returnValue?: string }) {
    if (disposed || !desiredActive) return
    event.preventDefault()
    event.returnValue = ''
  }

  function onPopState() {
    if (disposed || !env) return
    if (sentinelState === 'popping') {
      if (leaveAfterPop) {
        const navigate = leaveAfterPop
        dispose()
        navigate()
        return
      }
      sentinelState = 'idle'
      if (desiredActive && env.getCurrentUrl() === guardedUrl) {
        pushSentinel()
        sentinelState = 'armed'
      }
      return
    }
    // 从关联页面返回会落在哨兵上。若工作已结束，此时才能收回哨兵。
    if (hasSentinelOnTop()) {
      if (desiredActive) sentinelState = 'armed'
      else if (sentinelState === 'armed') popSentinel()
      return
    }
    if (sentinelState === 'armed' && desiredActive && env.getCurrentUrl() === guardedUrl) {
      pushSentinel()
      onLeaveAttempt()
    }
  }

  function syncListeners(active: boolean) {
    if (!env) return
    if (!popStateBound) {
      env.addPopStateListener(onPopState)
      popStateBound = true
    }
    if (active && !beforeUnloadBound) {
      env.addBeforeUnloadListener(onBeforeUnload)
      beforeUnloadBound = true
    } else if (!active && beforeUnloadBound) {
      env.removeBeforeUnloadListener(onBeforeUnload)
      beforeUnloadBound = false
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    desiredActive = false
    sentinelState = 'idle'
    leaveAfterPop = undefined
    if (!env) return
    if (beforeUnloadBound) {
      env.removeBeforeUnloadListener(onBeforeUnload)
      beforeUnloadBound = false
    }
    if (popStateBound) {
      env.removePopStateListener(onPopState)
      popStateBound = false
    }
  }

  return {
    sync(active: boolean) {
      if (disposed || !env || leaveAfterPop) return
      desiredActive = active
      syncListeners(active)
      if (active) {
        if (sentinelState === 'idle') {
          guardedUrl = env.getCurrentUrl()
          const existingId = readSentinelId()
          if (existingId) guardId = existingId
          else pushSentinel()
          sentinelState = 'armed'
        }
        return
      }
      if (sentinelState === 'armed' && hasSentinelOnTop()) popSentinel()
    },

    leaveImmediately(fallbackNavigate: () => void) {
      if (disposed || leaveAfterPop) return
      const existingId = readSentinelId()
      if (env && existingId && (existingId === guardId || sentinelState === 'idle')) {
        if (sentinelState !== 'popping' && env.canGoBack()) {
          dispose()
          env.historyGo(-2)
          return
        }
        // switchTab 会替换当前历史项，须先退回原页面项。
        desiredActive = false
        syncListeners(false)
        leaveAfterPop = fallbackNavigate
        if (sentinelState !== 'popping') popSentinel()
        return
      }
      dispose()
      fallbackNavigate()
    },

    dispose,
  }
}

export function getCaptureLeavePrompt(input: {
  saving: boolean
  preview: CapturePreviewMachine
  recognizeRunning: boolean
}): LeavePrompt | null {
  if (input.saving) {
    return {
      title: '正在保存单品',
      message: '正在将单品存入衣橱，离开可能导致保存中断。确定仍要离开吗？',
      confirmLabel: '仍要离开',
    }
  }
  if (input.preview.state === 'processing') {
    if (input.preview.activeWork === 'studio') {
      return {
        title: '棚拍图正在生成中',
        message: '离开将中止本次生成，已发往云端的请求仍可能消耗 AI 额度。确定离开吗？',
        confirmLabel: '仍要离开',
      }
    }
    return {
      title: '正在去背景',
      message: '离开将中止当前去背景，已选品类与标签也不会保留。确定离开吗？',
      confirmLabel: '仍要离开',
    }
  }
  if (input.recognizeRunning) {
    return {
      title: '正在 AI 识图',
      message: '离开将中止当前识图，已发往云端的请求仍可能消耗 AI 额度。确定离开吗？',
      confirmLabel: '仍要离开',
    }
  }
  if (input.preview.state === 'ready' && input.preview.source === 'studio') {
    return {
      title: '放弃未保存的棚拍图？',
      message: '已生成的 AI 棚拍图尚未存入衣橱，离开将丢失本次成图并需重新生成。',
      confirmLabel: '放弃并离开',
    }
  }
  return null
}

export function getDetailLeavePrompt(input: {
  mode: DetailWorkMode
  aiEnabled: boolean
}): LeavePrompt | null {
  if (input.mode === 'studio') {
    return {
      title: '棚拍图正在生成中',
      message: '离开将中止本次生成（已发往云端的请求仍可能消耗 AI 额度），原有图片会保留。确定离开吗？',
      confirmLabel: '仍要离开',
    }
  }
  if (input.mode === 'replacePhoto') {
    return {
      title: '正在更换照片',
      message: input.aiEnabled
        ? '正在生成新照片的 AI 棚拍图，离开将中止本次换照（已发往云端的请求仍可能消耗 AI 额度）。确定离开吗？'
        : '正在处理新照片，离开将中止本次换照并保留原图。确定离开吗？',
      confirmLabel: '仍要离开',
    }
  }
  return null
}
