import type { Item } from './types'

export type DetailWorkMode = 'idle' | 'studio' | 'replacePhoto'

export interface MediaFingerprint {
  originalUri: string
  cutoutUri: string | null
  imageSource?: Item['imageSource']
}

export interface DetailWorkState {
  mode: DetailWorkMode
  canCancel: boolean
  overlayMode: 'studio' | 'replacePhoto' | null
  studioError: boolean
  cancelNotice: string
}

export interface DetailWorkControllerOptions {
  now?: () => number
  waitMinProgress: (startedAt: number) => Promise<void>
  isAbortError: (error: unknown) => boolean
  isUnauthorizedError: (error: unknown) => boolean
  onStateChange: (state: DetailWorkState) => void
}

export interface RunDetailWorkInput {
  mode: 'studio' | 'replacePhoto'
  cancelMessage: string
  committedAfterCancelNotice: string
  before: MediaFingerprint
  task: (signal: AbortSignal) => Promise<Item>
  fetchItem: () => Promise<Item | null>
  onSuccess: (item: Item) => void
  onFailure: () => void
}

export function mediaChanged(before: MediaFingerprint, after: MediaFingerprint): boolean {
  return (
    before.originalUri !== after.originalUri
    || before.cutoutUri !== after.cutoutUri
    || before.imageSource !== after.imageSource
  )
}

export function createInitialDetailWorkState(): DetailWorkState {
  return {
    mode: 'idle',
    canCancel: false,
    overlayMode: null,
    studioError: false,
    cancelNotice: '',
  }
}

export function createDetailWorkController(options: DetailWorkControllerOptions) {
  const getNow = options.now ?? (() => performance.now())
  let state: DetailWorkState = createInitialDetailWorkState()
  let activeAbort: AbortController | undefined
  let activeRun: {
    seq: number
    before: MediaFingerprint
    committedAfterCancelNotice: string
    fetchItem: () => Promise<Item | null>
    onSuccess: (item: Item) => void
  } | undefined
  let runSeq = 0
  let overlaySeq = 0
  let disposed = false

  function emit(patch: Partial<DetailWorkState>) {
    if (disposed) return
    state = { ...state, ...patch }
    options.onStateChange({ ...state })
  }

  function scheduleOverlayClear(myOverlaySeq: number, startedAt: number) {
    void options.waitMinProgress(startedAt).then(() => {
      if (disposed || overlaySeq !== myOverlaySeq) return
      emit({ overlayMode: null })
    })
  }

  function reconcileAfterCancel(
    seq: number,
    before: MediaFingerprint,
    committedAfterCancelNotice: string,
    fetchItem: () => Promise<Item | null>,
    onSuccess: (item: Item) => void,
  ) {
    void fetchItem().then(
      (fresh) => {
        if (disposed || seq !== runSeq || state.mode !== 'idle' || !fresh) return
        onSuccess(fresh)
        if (mediaChanged(before, fresh)) {
          emit({ cancelNotice: committedAfterCancelNotice })
        }
      },
      () => {
        // 断网或服务端暂不可达时保留当前展示与取消提示，用户下次进入自动刷新。
      },
    )
  }

  return {
    getState(): DetailWorkState {
      return { ...state }
    },

    async run(input: RunDetailWorkInput): Promise<void> {
      if (disposed) return
      const seq = ++runSeq
      const myOverlaySeq = ++overlaySeq
      const controller = new AbortController()
      activeAbort = controller
      activeRun = {
        seq,
        before: input.before,
        committedAfterCancelNotice: input.committedAfterCancelNotice,
        fetchItem: input.fetchItem,
        onSuccess: input.onSuccess,
      }
      const startedAt = getNow()
      emit({
        mode: input.mode,
        canCancel: true,
        overlayMode: input.mode,
        studioError: false,
        cancelNotice: '',
      })

      try {
        const updated = await input.task(controller.signal)
        if (disposed || controller.signal.aborted || activeAbort !== controller) return
        // 服务端已提交成功：立即合并新图并结束可取消状态，剩余扫描动画与操作状态解耦。
        activeAbort = undefined
        activeRun = undefined
        input.onSuccess(updated)
        emit({ mode: 'idle', canCancel: false })
        scheduleOverlayClear(myOverlaySeq, startedAt)
      } catch (error) {
        if (disposed) return
        if (controller.signal.aborted || options.isAbortError(error)) {
          if (activeAbort === controller) {
            const runInfo = activeRun
            activeAbort = undefined
            activeRun = undefined
            overlaySeq += 1
            emit({
              mode: 'idle',
              canCancel: false,
              overlayMode: null,
              studioError: false,
              cancelNotice: input.cancelMessage,
            })
            if (runInfo) {
              reconcileAfterCancel(
                runInfo.seq,
                runInfo.before,
                runInfo.committedAfterCancelNotice,
                runInfo.fetchItem,
                runInfo.onSuccess,
              )
            }
          }
          return
        }
        if (activeAbort !== controller) return
        activeAbort = undefined
        activeRun = undefined
        emit({ mode: 'idle', canCancel: false })
        if (!options.isUnauthorizedError(error)) {
          input.onFailure()
        }
        scheduleOverlayClear(myOverlaySeq, startedAt)
      }
    },

    cancel(notice: string): boolean {
      if (disposed || !state.canCancel || !activeAbort) return false
      const controller = activeAbort
      const runInfo = activeRun
      activeAbort = undefined
      activeRun = undefined
      overlaySeq += 1
      controller.abort()
      emit({
        mode: 'idle',
        canCancel: false,
        overlayMode: null,
        studioError: false,
        cancelNotice: notice,
      })
      if (runInfo) {
        reconcileAfterCancel(
          runInfo.seq,
          runInfo.before,
          runInfo.committedAfterCancelNotice,
          runInfo.fetchItem,
          runInfo.onSuccess,
        )
      }
      return true
    },

    setStudioError(value: boolean) {
      emit({ studioError: value })
    },

    clearNotice() {
      emit({ studioError: false, cancelNotice: '' })
    },

    /**
     * 当外部媒体操作（如本地重新去背景）启动时调用，推进媒体代次并清掉旧提示，
     * 确保先前取消操作触发的迟到 GET 重查结果不会把刚写入的 pending 覆盖回旧态。
     */
    beginExternalMediaWork() {
      runSeq += 1
      emit({ studioError: false, cancelNotice: '' })
    },

    dispose() {
      disposed = true
      runSeq += 1
      overlaySeq += 1
      activeAbort?.abort()
      activeAbort = undefined
      activeRun = undefined
    },
  }
}
