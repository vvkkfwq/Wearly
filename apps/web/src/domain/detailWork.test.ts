import { describe, expect, it } from 'vitest'
import { createDetailWorkController, type DetailWorkState } from './detailWork'
import type { Item } from './types'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    wardrobeId: 'local',
    category: 'top',
    originalUri: '/api/items/item-1/photo?v=orig-1.jpg',
    cutoutUri: '/api/items/item-1/cutout?v=cut-1.webp',
    cutoutStatus: 'done',
    imageSource: 'cutout',
    canRetryCutout: true,
    canGenerateStudio: true,
    archived: false,
    createdAt: 1,
    tagIds: [],
    ...overrides,
  }
}

describe('单品详情页棚拍与换照取消控制', () => {
  it('窗口 1：请求在 1 秒扫描动画内成功返回后立即合并结果并禁止取消，剩余动画与操作状态解耦', async () => {
    const before = makeItem()
    const after = makeItem({
      cutoutUri: '/api/items/item-1/cutout?v=studio-2.webp',
      imageSource: 'studio',
    })
    const taskGate = deferred<Item>()
    const animGate = deferred<void>()
    const stateHistory: DetailWorkState[] = []
    const merged: Item[] = []

    const controller = createDetailWorkController({
      now: () => 0,
      waitMinProgress: () => animGate.promise,
      isAbortError: (err) => err instanceof Error && err.name === 'AbortError',
      isUnauthorizedError: () => false,
      onStateChange: (next) => { stateHistory.push(next) },
    })

    const runPromise = controller.run({
      mode: 'studio',
      cancelMessage: '已取消，保留当前图片。',
      committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
      before,
      task: () => taskGate.promise,
      fetchItem: async () => before,
      onSuccess: (item) => merged.push(item),
      onFailure: () => { throw new Error('unexpected failure') },
    })

    expect(controller.getState().mode).toBe('studio')
    expect(controller.getState().canCancel).toBe(true)
    expect(controller.getState().overlayMode).toBe('studio')

    // 服务端在动画结束前成功返回：立即合并新图并关闭可取消态
    taskGate.resolve(after)
    await runPromise

    expect(merged).toEqual([after])
    expect(controller.getState().mode).toBe('idle')
    expect(controller.getState().canCancel).toBe(false)
    expect(controller.getState().overlayMode).toBe('studio')
    expect(controller.getState().cancelNotice).toBe('')

    // 在剩余扫描动画期间尝试点击取消 -> 必须被拒绝，不得丢弃结果或弹出取消文案
    expect(controller.cancel('已取消，保留当前图片。')).toBe(false)
    expect(controller.getState().cancelNotice).toBe('')
    expect(merged).toEqual([after])

    // 扫描动画完成后仅收起遮罩
    animGate.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.getState().overlayMode).toBeNull()
    expect(stateHistory.at(-1)?.overlayMode).toBeNull()
  })

  it('窗口 2A：响应前点击取消且服务端未提交时，重查确认保留旧图与取消提示', async () => {
    const before = makeItem()
    const taskGate = deferred<Item>()
    const fetchGate = deferred<Item | null>()
    const merged: Item[] = []
    let aborted = false

    const controller = createDetailWorkController({
      now: () => 0,
      waitMinProgress: async () => {},
      isAbortError: (err) => err instanceof Error && err.name === 'AbortError',
      isUnauthorizedError: () => false,
      onStateChange: () => {},
    })

    const runPromise = controller.run({
      mode: 'replacePhoto',
      cancelMessage: '已取消换照，保留原来的照片。',
      committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
      before,
      task: (signal) => {
        signal.addEventListener('abort', () => {
          aborted = true
          taskGate.reject(new DOMException('Aborted', 'AbortError'))
        })
        return taskGate.promise
      },
      fetchItem: () => fetchGate.promise,
      onSuccess: (item) => merged.push(item),
      onFailure: () => { throw new Error('unexpected failure') },
    })

    expect(controller.cancel('已取消换照，保留原来的照片。')).toBe(true)
    expect(aborted).toBe(true)
    expect(controller.getState().mode).toBe('idle')
    expect(controller.getState().overlayMode).toBeNull()
    expect(controller.getState().cancelNotice).toBe('已取消换照，保留原来的照片。')

    await runPromise
    fetchGate.resolve(before)
    await Promise.resolve()
    await Promise.resolve()

    expect(merged).toEqual([before])
    expect(controller.getState().cancelNotice).toBe('已取消换照，保留原来的照片。')
  })

  it('窗口 2B：响应前点击取消但服务端恰好已提交，重查单品后同步最新成图并更正提示', async () => {
    const before = makeItem()
    const committedOnServer = makeItem({
      originalUri: '/api/items/item-1/photo?v=orig-2.jpg',
      cutoutUri: '/api/items/item-1/cutout?v=studio-2.webp',
      imageSource: 'studio',
    })
    const taskGate = deferred<Item>()
    const fetchGate = deferred<Item | null>()
    const merged: Item[] = []

    const controller = createDetailWorkController({
      now: () => 0,
      waitMinProgress: async () => {},
      isAbortError: (err) => err instanceof Error && err.name === 'AbortError',
      isUnauthorizedError: () => false,
      onStateChange: () => {},
    })

    const runPromise = controller.run({
      mode: 'replacePhoto',
      cancelMessage: '已取消换照，保留原来的照片。',
      committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
      before,
      task: (signal) => {
        signal.addEventListener('abort', () => {
          taskGate.reject(new DOMException('Aborted', 'AbortError'))
        })
        return taskGate.promise
      },
      fetchItem: () => fetchGate.promise,
      onSuccess: (item) => merged.push(item),
      onFailure: () => { throw new Error('unexpected failure') },
    })

    expect(controller.cancel('已取消换照，保留原来的照片。')).toBe(true)
    await runPromise

    // 服务端在断连前已提交新图：重新读取后自动收敛到服务端真值并更新提示文案
    fetchGate.resolve(committedOnServer)
    await Promise.resolve()
    await Promise.resolve()

    expect(merged).toEqual([committedOnServer])
    expect(controller.getState().cancelNotice).toBe('取消晚于服务端保存，已同步最新成图。')
  })

  it('取消旧任务后立即开启新任务时，旧任务的迟到重查结果不得覆盖新任务状态', async () => {
    const before = makeItem()
    const staleReconcile = deferred<Item | null>()
    const secondTask = deferred<Item>()
    const merged: Item[] = []

    const controller = createDetailWorkController({
      now: () => 0,
      waitMinProgress: async () => {},
      isAbortError: (err) => err instanceof Error && err.name === 'AbortError',
      isUnauthorizedError: () => false,
      onStateChange: () => {},
    })

    const first = controller.run({
      mode: 'studio',
      cancelMessage: '已取消，保留当前图片。',
      committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
      before,
      task: (signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }),
      fetchItem: () => staleReconcile.promise,
      onSuccess: (item) => merged.push(item),
      onFailure: () => {},
    })

    controller.cancel('已取消，保留当前图片。')
    await first

    const second = controller.run({
      mode: 'studio',
      cancelMessage: '已取消，保留当前图片。',
      committedAfterCancelNotice: '取消晚于服务端保存，已同步最新成图。',
      before,
      task: () => secondTask.promise,
      fetchItem: async () => before,
      onSuccess: (item) => merged.push(item),
      onFailure: () => {},
    })

    // 旧重查此时才返回，必须被忽略
    staleReconcile.resolve(makeItem({ cutoutUri: '/api/items/item-1/cutout?v=stale.webp', imageSource: 'studio' }))
    await Promise.resolve()
    await Promise.resolve()
    expect(merged).toEqual([])
    expect(controller.getState().mode).toBe('studio')
    expect(controller.getState().cancelNotice).toBe('')

    const fresh = makeItem({ cutoutUri: '/api/items/item-1/cutout?v=fresh.webp', imageSource: 'studio' })
    secondTask.resolve(fresh)
    await second
    expect(merged).toEqual([fresh])
  })
})
