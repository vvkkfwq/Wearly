import { describe, expect, it } from 'vitest'
import {
  adoptAiRecognition,
  beginPreviewWork,
  canAutoDispatchPreview,
  cancelPreviewWork,
  canSavePreview,
  createCaptureSettingsLoader,
  createInitialPreviewMachine,
  finishPreviewFailure,
  finishPreviewSuccess,
  getCaptureActionVisibility,
  getCaptureStripCopy,
  getSaveBlockedMessage,
  getUploadGuideSubtitle,
  isCurrentRequest,
  markPreviewExpired,
  pruneCreatedTagFromSuggestions,
  resolveAutoCapturePlan,
  shouldAbortBeforePhotoPick,
  startNewPhoto,
  toggleSuggestedNewTag,
  type CaptureSettingsSnapshot,
} from './captureState'
import { effectiveAiRecognizeDefault, effectiveAiStudioDefault, type WardrobeSettings } from './types'

describe('录入预览状态机与单调序号', () => {
  it('切换新照片或发起新任务时使旧请求失效，并只在替换成功时返回待释放的旧预览 URL', () => {
    let state = startNewPhoto(createInitialPreviewMachine())
    const photoGen1 = state.photoGen

    state = beginPreviewWork(state, 'cutout')
    const cutoutSeq = state.workSeq
    expect(isCurrentRequest(state, photoGen1, cutoutSeq)).toBe(true)

    const ok1 = finishPreviewSuccess(state, photoGen1, cutoutSeq, {
      url: 'blob:cutout-1',
      source: 'cutout',
      studioToken: null,
    })
    state = ok1.next
    expect(ok1.revokeUrl).toBeNull()
    expect(state.state).toBe('ready')
    expect(canSavePreview(state, false, false)).toBe(true)

    // 在已有 ready 预览上点击升级棚拍，旧请求序号立即失效
    state = beginPreviewWork(state, 'studio')
    const studioSeq = state.workSeq
    expect(isCurrentRequest(state, photoGen1, cutoutSeq)).toBe(false)
    expect(state.priorReady).toEqual({
      url: 'blob:cutout-1',
      source: 'cutout',
      studioToken: null,
    })
    expect(canSavePreview(state, false, false)).toBe(false)

    // 迟到的旧 cutout 结果被忽略，不覆盖状态
    const stale = finishPreviewSuccess(state, photoGen1, cutoutSeq, {
      url: 'blob:late-cutout',
      source: 'cutout',
      studioToken: null,
    })
    expect(stale.next).toBe(state)
    expect(stale.revokeUrl).toBe('blob:late-cutout')

    // 新棚拍成功时才返回旧 priorReady 的 blob URL 供调用方 revoke
    const ok2 = finishPreviewSuccess(state, photoGen1, studioSeq, {
      url: 'blob:studio-1',
      source: 'studio',
      studioToken: 'tok-1',
    })
    state = ok2.next
    expect(ok2.revokeUrl).toBe('blob:cutout-1')
    expect(state.state).toBe('ready')
    expect(state.source).toBe('studio')
    expect(state.studioToken).toBe('tok-1')
    expect(canSavePreview(state, false, false)).toBe(true)
  })

  it('取消进行中的棚拍时，有 priorReady 立刻恢复旧预览，无 priorReady 进入 cancelled 且禁用保存', () => {
    // 首次生成棚拍（无 priorReady）中途取消 -> cancelled，不可保存，且换新照片会重置回 idle
    let first = beginPreviewWork(startNewPhoto(createInitialPreviewMachine()), 'studio')
    first = cancelPreviewWork(first)
    expect(first.state).toBe('cancelled')
    expect(first.url).toBe('')
    expect(first.source).toBeNull()
    expect(first.activeWork).toBeNull()
    expect(canSavePreview(first, false, false)).toBe(false)

    const restarted = startNewPhoto(first)
    expect(restarted.state).toBe('idle')

    // 已有 ready 预览，再次重生成棚拍中途取消 -> 无损恢复 priorReady，可保存
    let second = beginPreviewWork(startNewPhoto(createInitialPreviewMachine()), 'cutout')
    second = finishPreviewSuccess(second, second.photoGen, second.workSeq, {
      url: 'blob:prior-cutout',
      source: 'cutout',
      studioToken: null,
    }).next
    second = beginPreviewWork(second, 'studio')
    second = cancelPreviewWork(second)
    expect(second.state).toBe('ready')
    expect(second.url).toBe('blob:prior-cutout')
    expect(second.source).toBe('cutout')
    expect(second.activeWork).toBeNull()
    expect(second.priorReady).toBeNull()
    expect(canSavePreview(second, false, false)).toBe(true)
  })

  it('失败与过期状态均禁用保存并清空失效令牌', () => {
    let state = beginPreviewWork(startNewPhoto(createInitialPreviewMachine()), 'studio')
    state = finishPreviewSuccess(state, state.photoGen, state.workSeq, {
      url: 'blob:studio-2',
      source: 'studio',
      studioToken: 'tok-2',
    }).next
    expect(canSavePreview(state, false, false)).toBe(true)
    expect(canSavePreview(state, true, false)).toBe(false)
    expect(canSavePreview(state, false, true)).toBe(false)

    const expired = markPreviewExpired(state)
    expect(expired.state).toBe('expired')
    expect(expired.studioToken).toBeNull()
    expect(canSavePreview(expired, false, false)).toBe(false)

    let failed = beginPreviewWork(startNewPhoto(createInitialPreviewMachine()), 'studio')
    failed = finishPreviewFailure(failed, failed.photoGen, failed.workSeq, 'studio').next
    expect(failed.state).toBe('error')
    expect(failed.errorKind).toBe('studio')
    expect(canSavePreview(failed, false, false)).toBe(false)
  })
})

describe('AI 识图一键采纳、手动新建裁剪与 30 标签上限', () => {
  it('一键采纳设置建议品类并合并存在的已有标签，绝不自动勾选新建议标签且遵守 30 上限', () => {
    const adopted = adoptAiRecognition({
      currentCategory: 'top',
      suggestedCategory: 'outer',
      selectedTagIds: ['t1', 't2'],
      checkedNewTagNames: ['手选新词'],
      matchedTagIds: ['t2', 't3', 'deleted-tag', 't4'],
      availableTagIds: new Set(['t1', 't2', 't3', 't4']),
      maxTags: 4,
    })
    // 已有 2 + 手选新词 1 = 3，上限 4，仅能再合入 1 个新匹配标签 t3（跳过重复 t2 与不存在的 deleted-tag）
    expect(adopted.category).toBe('outer')
    expect(adopted.selectedTagIds).toEqual(['t1', 't2', 't3'])
    expect(adopted.truncated).toBe(true)
  })

  it('手动新建标签命中 AI 待建词时从建议列表与勾选列表剔除，并保留该标签选中状态', () => {
    const pruned = pruneCreatedTagFromSuggestions(
      { id: 'tag-new', name: '法式' },
      {
        suggestedNewTags: ['法式', '叠穿'],
        checkedNewTagNames: ['  法式 ', '叠穿'],
        selectedTagIds: ['t1'],
      },
    )
    expect(pruned.suggestedNewTags).toEqual(['叠穿'])
    expect(pruned.checkedNewTagNames).toEqual(['叠穿'])
    expect(pruned.selectedTagIds).toEqual(['t1', 'tag-new'])
  })

  it('勾选/取消 AI 建议新标签遵守已有标签 + 新标签合计 30 上限', () => {
    const existing = Array.from({ length: 29 }, (_, idx) => `t${idx}`)
    const add1 = toggleSuggestedNewTag('法式', {
      selectedTagIds: existing,
      checkedNewTagNames: [],
    })
    expect(add1).toEqual({ nextChecked: ['法式'], limitReached: false })

    const add2 = toggleSuggestedNewTag('叠穿', {
      selectedTagIds: existing,
      checkedNewTagNames: add1.nextChecked,
    })
    expect(add2).toEqual({ nextChecked: ['法式'], limitReached: true })

    // 取消已勾选的新词始终允许
    const remove1 = toggleSuggestedNewTag('法式', {
      selectedTagIds: existing,
      checkedNewTagNames: add1.nextChecked,
    })
    expect(remove1).toEqual({ nextChecked: [], limitReached: false })
  })
})

describe('录入页设置单飞加载与自动分流代次守卫', () => {
  it('setup 与 onShow 共用同一个在途设置请求，首屏失败进入可重试 failed 态而非回退伪造默认值', async () => {
    let calls = 0
    let rejectFirst!: (err: Error) => void
    let resolveSecond!: (value: WardrobeSettings) => void
    const aiOnlySettings: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: false,
    }
    const snapshots: CaptureSettingsSnapshot[] = []

    const loader = createCaptureSettingsLoader(
      () => {
        calls += 1
        if (calls === 1) {
          return new Promise<WardrobeSettings>((_res, rej) => { rejectFirst = rej })
        }
        return new Promise<WardrobeSettings>((res) => { resolveSecond = res })
      },
      (snap) => snapshots.push({ ...snap }),
    )

    // 模拟 setup + onShow + setPhoto 并发等待设置：必须合并成 1 次请求
    const pA = loader.load()
    const pB = loader.load({ force: true })
    const pC = loader.load()
    expect(calls).toBe(1)
    expect(pA).toBe(pB)
    expect(pB).toBe(pC)

    // 首次请求失败：进入 failed，settings 保持 null（不伪造 cutoutEnabled=true / aiEnabled=false）
    rejectFirst(new Error('network_down'))
    expect(await pA).toBeNull()
    expect(loader.getSnapshot()).toEqual({ status: 'failed', settings: null })

    // 用户点击重试后重新请求并拿到真实仅 AI 设置
    const retryPromise = loader.load({ force: true })
    expect(calls).toBe(2)
    expect(loader.getSnapshot().status).toBe('loading')
    resolveSecond(aiOnlySettings)
    expect(await retryPromise).toEqual(aiOnlySettings)
    expect(loader.getSnapshot()).toEqual({ status: 'ready', settings: aiOnlySettings })
    expect(snapshots.at(-1)).toEqual({ status: 'ready', settings: aiOnlySettings })
  })

  it('用户在等待设置期间手动启动任务后，旧自动分流因 workSeq 推进而自动放弃', () => {
    let machine = startNewPhoto(createInitialPreviewMachine())
    const photoGen = machine.photoGen
    const initialWorkSeq = machine.workSeq
    expect(canAutoDispatchPreview(machine, photoGen, initialWorkSeq)).toBe(true)

    // 手动触发一次预览工作后 workSeq 前进，旧自动分流不得覆盖手动选择
    machine = beginPreviewWork(machine, 'cutout')
    expect(canAutoDispatchPreview(machine, photoGen, initialWorkSeq)).toBe(false)

    // 即使手动任务随后被取消至 cancelled，workSeq 已前进，旧自动分流同样不得重启
    machine = cancelPreviewWork(machine)
    expect(machine.state).toBe('cancelled')
    expect(canAutoDispatchPreview(machine, photoGen, initialWorkSeq)).toBe(false)
  })
})

describe('Stage 2.1 录入自动派发、文案区分与按钮可见性边界', () => {
  it('aiEnabled 为真时绝不自动运行本地 Cutout（含 cutoutEnabled=false），且两项偏好互不偷跑', () => {
    // 默认配置：aiStudioDefault=false, aiRecognizeDefault=true
    const defaultAi: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: true,
    }
    expect(effectiveAiStudioDefault(defaultAi)).toBe(false)
    expect(effectiveAiRecognizeDefault(defaultAi)).toBe(true)
    expect(resolveAutoCapturePlan(defaultAi)).toEqual({
      previewWork: null,
      previewError: null,
      runRecognize: true,
    })

    // 仅 AI、无本地抠图且关闭 aiStudioDefault：同样不被强制开启，也不报 cutout 错误
    const aiOnlyManual: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: false,
      cutoutEnabled: false,
    }
    expect(effectiveAiStudioDefault(aiOnlyManual)).toBe(false)
    expect(effectiveAiRecognizeDefault(aiOnlyManual)).toBe(false)
    expect(resolveAutoCapturePlan(aiOnlyManual)).toEqual({
      previewWork: null,
      previewError: null,
      runRecognize: false,
    })

    // 开启棚拍、关闭识图：仅跑 studio，绝不自动跑 recognize
    const studioOnly: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: true,
      aiRecognizeDefault: false,
      cutoutEnabled: true,
    }
    expect(resolveAutoCapturePlan(studioOnly)).toEqual({
      previewWork: 'studio',
      previewError: null,
      runRecognize: false,
    })

    // 未配 AI Key 的纯轨道 A：自动跑本地 cutout
    const trackA: WardrobeSettings = {
      aiEnabled: false,
      aiProvider: null,
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: true,
    }
    expect(effectiveAiStudioDefault(trackA)).toBe(false)
    expect(effectiveAiRecognizeDefault(trackA)).toBe(false)
    expect(resolveAutoCapturePlan(trackA)).toEqual({
      previewWork: 'cutout',
      previewError: null,
      runRecognize: false,
    })
  })

  it('区分初始待生成 idle 与中途取消 cancelled 文案，且按钮文案动态跟随所选品类', () => {
    const aiSettings: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: true,
    }
    const idle = startNewPhoto(createInitialPreviewMachine())
    const idleNoCat = getCaptureStripCopy({
      settingsStatus: 'ready',
      settings: aiSettings,
      preview: idle,
      categoryName: null,
    })
    expect(idleNoCat.title).toBe('待生成 AI 棚拍图')
    expect(idleNoCat.title).not.toContain('取消')
    expect(idleNoCat.studioButtonLabel).toBe('生成 AI 棚拍图')

    const idleWithBottom = getCaptureStripCopy({
      settingsStatus: 'ready',
      settings: aiSettings,
      preview: idle,
      categoryName: '下装',
    })
    expect(idleWithBottom.studioButtonLabel).toBe('按「下装」生成棚拍图')

    const processing = beginPreviewWork(idle, 'studio')
    const cancelled = cancelPreviewWork(processing)
    expect(cancelled.state).toBe('cancelled')
    const cancelledCopy = getCaptureStripCopy({
      settingsStatus: 'ready',
      settings: aiSettings,
      preview: cancelled,
      categoryName: '下装',
    })
    expect(cancelledCopy.title).toBe('已取消当前生成')
    expect(cancelledCopy.subtitle).not.toContain('本地抠图')
    expect(cancelledCopy.studioButtonLabel).toBe('按「下装」生成棚拍图')

    // 未选图引导卡片文案随组合变化
    expect(getUploadGuideSubtitle('ready', aiSettings)).toContain('自动识图建议')
    expect(getUploadGuideSubtitle('ready', { ...aiSettings, aiRecognizeDefault: false })).toContain('手动识图')
    expect(getUploadGuideSubtitle('ready', { ...aiSettings, aiStudioDefault: true })).toContain('自动生成 AI 棚拍图')
  })

  it('正常 AI 录入流隐藏本地抠图按钮，仅在棚拍失败且启用本地抠图时提供兜底', () => {
    const aiWithCutout: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: true,
    }
    const idle = startNewPhoto(createInitialPreviewMachine())
    expect(getCaptureActionVisibility(idle, aiWithCutout).showLocalCutoutFallback).toBe(false)

    const processingStudio = beginPreviewWork(idle, 'studio')
    expect(getCaptureActionVisibility(processingStudio, aiWithCutout)).toEqual({
      showCancelStudio: true,
      showLocalCutoutFallback: false,
      showLocalCutoutRetry: false,
      showStudioAction: false,
      showStudioDisabledHint: false,
    })

    const cancelled = cancelPreviewWork(processingStudio)
    expect(getCaptureActionVisibility(cancelled, aiWithCutout).showLocalCutoutFallback).toBe(false)

    const expired = markPreviewExpired(
      finishPreviewSuccess(processingStudio, processingStudio.photoGen, processingStudio.workSeq, {
        url: 'blob:studio',
        source: 'studio',
        studioToken: 'tok',
      }).next,
    )
    expect(getCaptureActionVisibility(expired, aiWithCutout).showLocalCutoutFallback).toBe(false)

    const studioFailed = finishPreviewFailure(
      processingStudio,
      processingStudio.photoGen,
      processingStudio.workSeq,
      'studio',
    ).next
    expect(getCaptureActionVisibility(studioFailed, aiWithCutout).showLocalCutoutFallback).toBe(true)
    expect(getCaptureActionVisibility(studioFailed, { ...aiWithCutout, cutoutEnabled: false }).showLocalCutoutFallback).toBe(false)
  })

  it('仅在 AI 棚拍图生成期间换一张才立即中止在途请求，本地抠图期间保留直到选中新图', () => {
    const idle = startNewPhoto(createInitialPreviewMachine())
    expect(shouldAbortBeforePhotoPick(idle)).toBe(false)

    const processingStudio = beginPreviewWork(idle, 'studio')
    expect(shouldAbortBeforePhotoPick(processingStudio)).toBe(true)

    const processingCutout = beginPreviewWork(idle, 'cutout')
    expect(shouldAbortBeforePhotoPick(processingCutout)).toBe(false)

    const readyCutout = finishPreviewSuccess(processingCutout, processingCutout.photoGen, processingCutout.workSeq, {
      url: 'blob:cutout',
      source: 'cutout',
      studioToken: null,
    }).next
    expect(shouldAbortBeforePhotoPick(readyCutout)).toBe(false)
  })

  it('未生成合法透明成图时返回清晰的保存阻止提示，就绪后返回 null', () => {
    const aiSettings: WardrobeSettings = {
      aiEnabled: true,
      aiProvider: 'ark',
      aiStudioDefault: false,
      aiRecognizeDefault: true,
      cutoutEnabled: true,
    }
    const trackASettings: WardrobeSettings = {
      ...aiSettings,
      aiEnabled: false,
    }
    const idle = startNewPhoto(createInitialPreviewMachine())
    expect(getSaveBlockedMessage(idle, aiSettings)).toBe('请先生成 AI 棚拍图后再保存')
    expect(getSaveBlockedMessage(idle, trackASettings)).toBe('请等待去背景完成后再保存')

    const processingStudio = beginPreviewWork(idle, 'studio')
    expect(getSaveBlockedMessage(processingStudio, aiSettings)).toBe('棚拍图生成中，请稍候完成后再保存')

    const processingCutout = beginPreviewWork(idle, 'cutout')
    expect(getSaveBlockedMessage(processingCutout, trackASettings)).toBe('正在去背景，请稍候完成后再保存')

    const cancelled = cancelPreviewWork(processingStudio)
    expect(getSaveBlockedMessage(cancelled, aiSettings)).toBe('请先生成 AI 棚拍图后再保存')

    const readyStudio = finishPreviewSuccess(processingStudio, processingStudio.photoGen, processingStudio.workSeq, {
      url: 'blob:studio',
      source: 'studio',
      studioToken: 'tok-1',
    }).next
    expect(getSaveBlockedMessage(readyStudio, aiSettings)).toBeNull()

    const expired = markPreviewExpired(readyStudio)
    expect(getSaveBlockedMessage(expired, aiSettings)).toBe('棚拍预览已过期，请重新生成后再保存')

    const studioErr = finishPreviewFailure(processingStudio, processingStudio.photoGen, processingStudio.workSeq, 'studio').next
    expect(getSaveBlockedMessage(studioErr, aiSettings)).toBe('棚拍图生成失败，请重试或改用本地抠图后再保存')
    expect(getSaveBlockedMessage(studioErr, { ...aiSettings, cutoutEnabled: false })).toBe('棚拍图生成失败，请重试后再保存')

    const cutoutErr = finishPreviewFailure(processingCutout, processingCutout.photoGen, processingCutout.workSeq, 'cutout').next
    expect(getSaveBlockedMessage(cutoutErr, trackASettings)).toBe('去背景失败，请重试或换一张照片后再保存')

    const photoErr = finishPreviewFailure(processingStudio, processingStudio.photoGen, processingStudio.workSeq, 'photo').next
    expect(getSaveBlockedMessage(photoErr, aiSettings)).toBe('无法读取这张照片，请换一张重试')
  })
})
