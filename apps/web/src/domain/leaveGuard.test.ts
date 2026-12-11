import { describe, expect, it, vi } from 'vitest'
import {
  beginPreviewWork,
  cancelPreviewWork,
  createInitialPreviewMachine,
  finishPreviewSuccess,
  startNewPhoto,
} from './captureState'
import {
  createLeaveGuard,
  getCaptureLeavePrompt,
  getDetailLeavePrompt,
  type LeaveGuardEnv,
} from './leaveGuard'

function createFakeHistoryEnv(canGoBackValue = true) {
  type Entry = { state: Record<string, unknown>; url: string }
  const stack: Entry[] = [
    { state: { position: 0, current: '/pages/wardrobe/index' }, url: 'https://example.com/' },
    { state: { position: 1, back: '/pages/wardrobe/index', current: '/pages/capture/index' }, url: 'https://example.com/#/pages/capture/index' },
  ]
  let index = 1
  const popListeners = new Set<(event: { state?: unknown }) => void>()
  const beforeUnloadListeners = new Set<(event: { preventDefault: () => void; returnValue?: string }) => void>()
  const pendingTimers: Array<() => void> = []

  const env: LeaveGuardEnv = {
    getHistoryState: () => stack[index]?.state,
    getCurrentUrl: () => stack[index]?.url ?? '',
    pushState(state, url) {
      stack.splice(index + 1)
      stack.push({ state: { ...state }, url })
      index = stack.length - 1
    },
    historyGo(delta) {
      pendingTimers.push(() => {
        index = Math.max(0, Math.min(stack.length - 1, index + delta))
        const state = stack[index]?.state
        for (const fn of [...popListeners]) fn({ state })
      })
    },
    canGoBack: () => canGoBackValue,
    addPopStateListener: (fn) => { popListeners.add(fn) },
    removePopStateListener: (fn) => { popListeners.delete(fn) },
    addBeforeUnloadListener: (fn) => { beforeUnloadListeners.add(fn) },
    removeBeforeUnloadListener: (fn) => { beforeUnloadListeners.delete(fn) },
  }

  return {
    env,
    stack,
    currentIndex: () => index,
    popListenerCount: () => popListeners.size,
    beforeUnloadCount: () => beforeUnloadListeners.size,
    replaceCurrentUrl(url: string) {
      stack[index] = { ...stack[index], url }
    },
    flushHistory() {
      while (pendingTimers.length) {
        const next = pendingTimers.shift()!
        next()
      }
    },
    simulateBrowserBack() {
      index = Math.max(0, index - 1)
      const state = stack[index]?.state
      for (const fn of [...popListeners]) fn({ state })
    },
    simulateBeforeUnload() {
      const event = {
        prevented: false,
        returnValue: undefined as string | undefined,
        preventDefault() {
          this.prevented = true
        },
      }
      for (const fn of [...beforeUnloadListeners]) fn(event)
      return event
    },
  }
}

describe('轻量防误退守卫与历史哨兵', () => {
  it('开启守卫后压入保留 vue-router position 的哨兵并绑定 beforeunload，后退时重压哨兵并触发确认回调', () => {
    const fake = createFakeHistoryEnv(true)
    const onLeaveAttempt = vi.fn()
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt, guardId: 'g1' })

    guard.sync(true)
    expect(fake.stack.length).toBe(3)
    expect(fake.currentIndex()).toBe(2)
    expect(fake.stack[2].state).toEqual({
      position: 1,
      back: '/pages/wardrobe/index',
      current: '/pages/capture/index',
      __wearlyLeaveGuard: { id: 'g1', url: fake.stack[1].url },
    })
    expect(fake.beforeUnloadCount()).toBe(1)
    expect(fake.simulateBeforeUnload().prevented).toBe(true)

    // 模拟浏览器后退（或手势返回）：弹出哨兵后立刻补回并通知展示确认弹窗
    fake.simulateBrowserBack()
    expect(onLeaveAttempt).toHaveBeenCalledTimes(1)
    expect(fake.currentIndex()).toBe(2)
    expect(fake.stack[2].state.__wearlyLeaveGuard).toEqual({ id: 'g1', url: fake.stack[1].url })
    expect(fake.stack[2].state.position).toBe(1)
  })

  it('取消守卫后自动收回哨兵，且不误触发离开确认；快速 开关开 仍可正确重设哨兵', () => {
    const fake = createFakeHistoryEnv(true)
    const onLeaveAttempt = vi.fn()
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt, guardId: 'g2' })

    guard.sync(true)
    expect(fake.currentIndex()).toBe(2)

    guard.sync(false)
    expect(fake.beforeUnloadCount()).toBe(0)
    fake.flushHistory()
    expect(fake.currentIndex()).toBe(1)
    expect(onLeaveAttempt).not.toHaveBeenCalled()

    // 连续 arm -> disarm -> re-arm 在 popstate 到达前完成：pop 完成后必须自动补回哨兵
    guard.sync(true)
    guard.sync(false)
    guard.sync(true)
    fake.flushHistory()
    expect(fake.currentIndex()).toBe(2)
    expect(fake.stack[2].state.__wearlyLeaveGuard).toEqual({ id: 'g2', url: fake.stack[1].url })
    expect(onLeaveAttempt).not.toHaveBeenCalled()
  })

  it('刷新后的守卫复用同页哨兵，即使本次页面生成了不同的实例编号', () => {
    const fake = createFakeHistoryEnv()
    const beforeReload = createLeaveGuard({ env: fake.env, onLeaveAttempt: vi.fn(), guardId: 'old' })
    beforeReload.sync(true)
    beforeReload.dispose()

    const onLeaveAttempt = vi.fn()
    const afterReload = createLeaveGuard({ env: fake.env, onLeaveAttempt, guardId: 'new' })
    afterReload.sync(true)
    expect(fake.currentIndex()).toBe(2)
    expect(fake.stack).toHaveLength(3)

    fake.simulateBrowserBack()
    expect(onLeaveAttempt).toHaveBeenCalledOnce()
    expect(fake.currentIndex()).toBe(2)
  })

  it('从关联页面返回时不提示，继续后退才触发确认', () => {
    const fake = createFakeHistoryEnv()
    const onLeaveAttempt = vi.fn()
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt })
    guard.sync(true)
    fake.env.pushState({ position: 2 }, 'https://example.com/#/pages/outfits/detail?id=1')
    fake.env.pushState({ position: 3 }, 'https://example.com/#/pages/outfits/detail?id=2')

    fake.simulateBrowserBack()
    expect(fake.currentIndex()).toBe(3)
    fake.simulateBrowserBack()
    expect(fake.currentIndex()).toBe(2)
    expect(onLeaveAttempt).not.toHaveBeenCalled()

    fake.simulateBrowserBack()
    expect(fake.currentIndex()).toBe(2)
    expect(onLeaveAttempt).toHaveBeenCalledOnce()
  })

  it('关联页面打开时工作结束，返回后收回哨兵，下一次后退直接离页', () => {
    const fake = createFakeHistoryEnv()
    const onLeaveAttempt = vi.fn()
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt })
    guard.sync(true)
    fake.env.pushState({ position: 2 }, 'https://example.com/#/pages/outfits/detail?id=1')

    guard.sync(false)
    fake.flushHistory()
    expect(fake.currentIndex()).toBe(3)

    fake.simulateBrowserBack()
    fake.flushHistory()
    expect(fake.currentIndex()).toBe(1)
    fake.simulateBrowserBack()
    expect(fake.currentIndex()).toBe(0)
    expect(onLeaveAttempt).not.toHaveBeenCalled()
  })

  it('leaveImmediately 在可返回时一步退回上一页 (-2) 并解绑监听', () => {
    const fakeBack = createFakeHistoryEnv(true)
    const fallback1 = vi.fn()
    const g1 = createLeaveGuard({ env: fakeBack.env, onLeaveAttempt: vi.fn(), guardId: 'g3' })
    g1.sync(true)
    g1.leaveImmediately(fallback1)
    expect(fallback1).not.toHaveBeenCalled()
    expect(fakeBack.popListenerCount()).toBe(0)
    expect(fakeBack.beforeUnloadCount()).toBe(0)
    fakeBack.flushHistory()
    expect(fakeBack.currentIndex()).toBe(0)
  })

  it.each([false, true])('直接打开的页面先收回哨兵，再替换当前页（已开始退栈：%s）', (alreadyPopping) => {
    const fake = createFakeHistoryEnv(false)
    const wardrobeUrl = 'https://example.com/#/pages/wardrobe/index'
    const fallback = vi.fn(() => fake.replaceCurrentUrl(wardrobeUrl))
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt: vi.fn() })
    guard.sync(true)
    if (alreadyPopping) guard.sync(false)

    guard.leaveImmediately(fallback)
    guard.leaveImmediately(fallback)
    expect(fallback).not.toHaveBeenCalled()
    expect(fake.beforeUnloadCount()).toBe(0)
    fake.flushHistory()

    expect(fallback).toHaveBeenCalledOnce()
    expect(fake.currentIndex()).toBe(1)
    expect(fake.env.getCurrentUrl()).toBe(wardrobeUrl)
    expect(fake.popListenerCount()).toBe(0)
    fake.simulateBrowserBack()
    expect(fake.currentIndex()).toBe(0)
    expect(fake.env.getCurrentUrl()).toBe('https://example.com/')
  })

  it('dispose 在页面卸载时解绑监听且不主动篡改历史栈', () => {
    const fake = createFakeHistoryEnv(true)
    const guard = createLeaveGuard({ env: fake.env, onLeaveAttempt: vi.fn(), guardId: 'g5' })
    guard.sync(true)
    guard.dispose()
    expect(fake.popListenerCount()).toBe(0)
    expect(fake.beforeUnloadCount()).toBe(0)
    expect(fake.currentIndex()).toBe(2)
  })
})

describe('录入页与详情页防误退提示规则', () => {
  it('录入页仅在保存中、生成/识图中或已有未保存棚拍图时提示，原图待生成与本地抠图就绪直接放行', () => {
    const idle = startNewPhoto(createInitialPreviewMachine())
    expect(getCaptureLeavePrompt({ saving: false, preview: idle, recognizeRunning: false })).toBeNull()

    expect(getCaptureLeavePrompt({ saving: false, preview: idle, recognizeRunning: true })?.title).toBe('正在 AI 识图')

    const procStudio = beginPreviewWork(idle, 'studio')
    expect(getCaptureLeavePrompt({ saving: false, preview: procStudio, recognizeRunning: false })?.title).toBe('棚拍图正在生成中')

    const cancelled = cancelPreviewWork(procStudio)
    expect(getCaptureLeavePrompt({ saving: false, preview: cancelled, recognizeRunning: false })).toBeNull()

    const procCutout = beginPreviewWork(idle, 'cutout')
    expect(getCaptureLeavePrompt({ saving: false, preview: procCutout, recognizeRunning: false })?.title).toBe('正在去背景')

    const readyCutout = finishPreviewSuccess(procCutout, procCutout.photoGen, procCutout.workSeq, {
      url: 'blob:cutout',
      source: 'cutout',
      studioToken: null,
    }).next
    expect(getCaptureLeavePrompt({ saving: false, preview: readyCutout, recognizeRunning: false })).toBeNull()

    const readyStudio = finishPreviewSuccess(procStudio, procStudio.photoGen, procStudio.workSeq, {
      url: 'blob:studio',
      source: 'studio',
      studioToken: 'tok-1',
    }).next
    expect(getCaptureLeavePrompt({ saving: false, preview: readyStudio, recognizeRunning: false })?.title).toBe('放弃未保存的棚拍图？')

    expect(getCaptureLeavePrompt({ saving: true, preview: readyStudio, recognizeRunning: false })?.title).toBe('正在保存单品')
  })

  it('详情页在生成棚拍或换照进行中提示，idle 状态放行', () => {
    expect(getDetailLeavePrompt({ mode: 'idle', aiEnabled: true })).toBeNull()
    expect(getDetailLeavePrompt({ mode: 'studio', aiEnabled: true })?.title).toBe('棚拍图正在生成中')
    const replaceAi = getDetailLeavePrompt({ mode: 'replacePhoto', aiEnabled: true })
    expect(replaceAi?.title).toBe('正在更换照片')
    expect(replaceAi?.message).toContain('AI 额度')
    const replaceLocal = getDetailLeavePrompt({ mode: 'replacePhoto', aiEnabled: false })
    expect(replaceLocal?.message).toContain('保留原图')
  })
})
