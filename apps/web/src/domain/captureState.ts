import { MAX_ENTITY_TAGS, tagNameKey } from './tags'
import {
  effectiveAiRecognizeDefault,
  effectiveAiStudioDefault,
  type Category,
  type ImageSource,
  type Tag,
  type WardrobeSettings,
} from './types'

export type PreviewState = 'idle' | 'processing' | 'ready' | 'error' | 'expired' | 'cancelled'
export type PreviewErrorKind = 'photo' | 'cutout' | 'studio'

export interface ReadyPreviewSnapshot {
  url: string
  source: ImageSource
  studioToken: string | null
}

export interface CapturePreviewMachine {
  photoGen: number
  workSeq: number
  state: PreviewState
  url: string
  source: ImageSource | null
  activeWork: ImageSource | null
  studioToken: string | null
  priorReady: ReadyPreviewSnapshot | null
  errorKind: PreviewErrorKind | null
}

export function createInitialPreviewMachine(): CapturePreviewMachine {
  return {
    photoGen: 0,
    workSeq: 0,
    state: 'idle',
    url: '',
    source: null,
    activeWork: null,
    studioToken: null,
    priorReady: null,
    errorKind: null,
  }
}

export function startNewPhoto(machine: CapturePreviewMachine): CapturePreviewMachine {
  return {
    photoGen: machine.photoGen + 1,
    workSeq: machine.workSeq + 1,
    state: 'idle',
    url: '',
    source: null,
    activeWork: null,
    studioToken: null,
    priorReady: null,
    errorKind: null,
  }
}

export function isCurrentRequest(
  machine: CapturePreviewMachine,
  photoGen: number,
  workSeq: number,
): boolean {
  return machine.photoGen === photoGen && machine.workSeq === workSeq
}

export function beginPreviewWork(
  machine: CapturePreviewMachine,
  kind: ImageSource,
): CapturePreviewMachine {
  const priorReady: ReadyPreviewSnapshot | null =
    machine.state === 'ready' && machine.url && machine.source
      ? { url: machine.url, source: machine.source, studioToken: machine.studioToken }
      : machine.priorReady

  return {
    ...machine,
    workSeq: machine.workSeq + 1,
    state: 'processing',
    activeWork: kind,
    priorReady,
    errorKind: null,
  }
}

export function finishPreviewSuccess(
  machine: CapturePreviewMachine,
  photoGen: number,
  workSeq: number,
  result: ReadyPreviewSnapshot,
): { next: CapturePreviewMachine; revokeUrl: string | null } {
  if (!isCurrentRequest(machine, photoGen, workSeq)) {
    return { next: machine, revokeUrl: result.url }
  }
  const previousUrl = machine.priorReady?.url ?? (machine.url && machine.url !== result.url ? machine.url : null)
  return {
    next: {
      ...machine,
      state: 'ready',
      url: result.url,
      source: result.source,
      activeWork: null,
      studioToken: result.studioToken,
      priorReady: null,
      errorKind: null,
    },
    revokeUrl: previousUrl && previousUrl !== result.url ? previousUrl : null,
  }
}

export function finishPreviewFailure(
  machine: CapturePreviewMachine,
  photoGen: number,
  workSeq: number,
  errorKind: PreviewErrorKind,
): { next: CapturePreviewMachine; revokeUrl: string | null } {
  if (!isCurrentRequest(machine, photoGen, workSeq)) {
    return { next: machine, revokeUrl: null }
  }
  const revokeUrl = machine.priorReady?.url ?? (machine.url || null)
  return {
    next: {
      ...machine,
      state: 'error',
      url: '',
      source: null,
      activeWork: null,
      studioToken: null,
      priorReady: null,
      errorKind,
    },
    revokeUrl,
  }
}

export function cancelPreviewWork(machine: CapturePreviewMachine): CapturePreviewMachine {
  if (machine.state !== 'processing') return machine
  if (machine.priorReady) {
    return {
      ...machine,
      workSeq: machine.workSeq + 1,
      state: 'ready',
      url: machine.priorReady.url,
      source: machine.priorReady.source,
      activeWork: null,
      studioToken: machine.priorReady.studioToken,
      priorReady: null,
      errorKind: null,
    }
  }
  return {
    ...machine,
    workSeq: machine.workSeq + 1,
    state: 'cancelled',
    url: '',
    source: null,
    activeWork: null,
    studioToken: null,
    priorReady: null,
    errorKind: null,
  }
}

export function markPreviewExpired(machine: CapturePreviewMachine): CapturePreviewMachine {
  return {
    ...machine,
    state: 'expired',
    activeWork: null,
    studioToken: null,
    priorReady: null,
    errorKind: null,
  }
}

export function canSavePreview(
  machine: CapturePreviewMachine,
  saving: boolean,
  creatingTag: boolean,
): boolean {
  if (saving || creatingTag) return false
  if (machine.state !== 'ready') return false
  if (machine.source === 'studio') return Boolean(machine.studioToken)
  return machine.source === 'cutout'
}

export function remainingTagCapacity(
  selectedTagIds: readonly string[],
  checkedNewTagNames: readonly string[],
  maxTags = MAX_ENTITY_TAGS,
): number {
  return Math.max(0, maxTags - selectedTagIds.length - checkedNewTagNames.length)
}

export function adoptAiRecognition(input: {
  currentCategory: Category | null
  suggestedCategory: Category | null
  selectedTagIds: readonly string[]
  checkedNewTagNames: readonly string[]
  matchedTagIds: readonly string[]
  availableTagIds: ReadonlySet<string>
  maxTags?: number
}): { category: Category | null; selectedTagIds: string[]; truncated: boolean } {
  const maxTags = input.maxTags ?? MAX_ENTITY_TAGS
  const nextIds = [...input.selectedTagIds]
  const seen = new Set(nextIds)
  let truncated = false

  for (const id of input.matchedTagIds) {
    if (!input.availableTagIds.has(id) || seen.has(id)) continue
    if (nextIds.length + input.checkedNewTagNames.length >= maxTags) {
      truncated = true
      break
    }
    seen.add(id)
    nextIds.push(id)
  }

  return {
    category: input.suggestedCategory ?? input.currentCategory,
    selectedTagIds: nextIds,
    truncated,
  }
}

export function toggleSuggestedNewTag(
  name: string,
  state: {
    selectedTagIds: readonly string[]
    checkedNewTagNames: readonly string[]
    maxTags?: number
  },
): { nextChecked: string[]; limitReached: boolean } {
  const key = tagNameKey(name)
  const exists = state.checkedNewTagNames.some((entry) => tagNameKey(entry) === key)
  if (exists) {
    return {
      nextChecked: state.checkedNewTagNames.filter((entry) => tagNameKey(entry) !== key),
      limitReached: false,
    }
  }
  const maxTags = state.maxTags ?? MAX_ENTITY_TAGS
  if (state.selectedTagIds.length + state.checkedNewTagNames.length >= maxTags) {
    return {
      nextChecked: [...state.checkedNewTagNames],
      limitReached: true,
    }
  }
  return {
    nextChecked: [...state.checkedNewTagNames, name],
    limitReached: false,
  }
}

export function pruneCreatedTagFromSuggestions(
  createdTag: Pick<Tag, 'id' | 'name'>,
  state: {
    suggestedNewTags: readonly string[]
    checkedNewTagNames: readonly string[]
    selectedTagIds: readonly string[]
    maxTags?: number
  },
): {
  suggestedNewTags: string[]
  checkedNewTagNames: string[]
  selectedTagIds: string[]
} {
  const key = tagNameKey(createdTag.name)
  const suggestedNewTags = state.suggestedNewTags.filter((entry) => tagNameKey(entry) !== key)
  const checkedNewTagNames = state.checkedNewTagNames.filter((entry) => tagNameKey(entry) !== key)
  const maxTags = state.maxTags ?? MAX_ENTITY_TAGS
  const selectedTagIds = state.selectedTagIds.includes(createdTag.id)
    ? [...state.selectedTagIds]
    : state.selectedTagIds.length + checkedNewTagNames.length < maxTags
      ? [...state.selectedTagIds, createdTag.id]
      : [...state.selectedTagIds]
  return { suggestedNewTags, checkedNewTagNames, selectedTagIds }
}

export type CaptureSettingsStatus = 'loading' | 'ready' | 'failed'

export interface CaptureSettingsSnapshot {
  status: CaptureSettingsStatus
  settings: WardrobeSettings | null
}

/**
 * 仅当照片代次与工作代次均未推进时允许自动分流，避免迟到的设置响应覆盖用户手动启动的预览或重跑任务。
 */
export function canAutoDispatchPreview(
  machine: CapturePreviewMachine,
  photoGen: number,
  initialWorkSeq: number,
): boolean {
  return isCurrentRequest(machine, photoGen, initialWorkSeq) && machine.state === 'idle'
}

/**
 * 首屏 setup 与 onShow 共用同一个在途设置请求，杜绝重叠 A/B 竞态；
 * 首次读取失败时显式进入 failed 状态而非伪造“本地可用、AI 关闭”默认值。
 */
export function createCaptureSettingsLoader(
  fetchSettings: () => Promise<WardrobeSettings>,
  onUpdate: (snapshot: CaptureSettingsSnapshot) => void,
) {
  let status: CaptureSettingsStatus = 'loading'
  let settings: WardrobeSettings | null = null
  let inFlight: Promise<WardrobeSettings | null> | null = null

  function emit() {
    onUpdate({ status, settings })
  }

  function load(options: { force?: boolean } = {}): Promise<WardrobeSettings | null> {
    if (inFlight) return inFlight
    if (!options.force && status === 'ready' && settings) {
      return Promise.resolve(settings)
    }
    if (!settings) {
      status = 'loading'
      emit()
    }
    const pending = fetchSettings().then(
      (fresh) => {
        settings = fresh
        status = 'ready'
        emit()
        return fresh
      },
      () => {
        if (!settings) {
          status = 'failed'
          emit()
        }
        return settings
      },
    ).finally(() => {
      if (inFlight === pending) inFlight = null
    })
    inFlight = pending
    return pending
  }

  return {
    load,
    getSnapshot(): CaptureSettingsSnapshot {
      return { status, settings }
    },
  }
}

export interface AutoCapturePlan {
  previewWork: ImageSource | null
  previewError: PreviewErrorKind | null
  runRecognize: boolean
}

/**
 * 计算选图回显后的自动派发计划：
 * - 只要 aiEnabled 为真，绝不自动启动本地 Cutout；
 * - aiStudioDefault 控制是否自动启动 Studio Shot，aiRecognizeDefault 控制是否自动识图。
 */
export function resolveAutoCapturePlan(settings: WardrobeSettings): AutoCapturePlan {
  if (settings.aiEnabled) {
    return {
      previewWork: effectiveAiStudioDefault(settings) ? 'studio' : null,
      previewError: null,
      runRecognize: effectiveAiRecognizeDefault(settings),
    }
  }
  return {
    previewWork: settings.cutoutEnabled ? 'cutout' : null,
    previewError: settings.cutoutEnabled ? null : 'cutout',
    runRecognize: false,
  }
}

/**
 * 未选图引导卡片的偏好提示文案，反映当前实际生效的 AI 棚拍与识图策略。
 */
export function getUploadGuideSubtitle(
  status: CaptureSettingsStatus,
  settings: WardrobeSettings,
): string {
  if (status === 'loading') return '正在读取衣橱设置…'
  if (status === 'failed') return '暂时无法读取衣橱设置，请重试后再录入'
  if (!settings.aiEnabled) {
    return settings.cutoutEnabled
      ? '确认照片后自动去背景，可同时选择品类与标签'
      : '未接入 AI 与本地抠图服务，请联系管理员配置'
  }
  const autoStudio = effectiveAiStudioDefault(settings)
  const autoRecognize = effectiveAiRecognizeDefault(settings)
  if (autoStudio && autoRecognize) {
    return '确认照片后自动生成 AI 棚拍图并识图建议（上身照也适用）'
  }
  if (autoStudio) {
    return '确认照片后自动生成 AI 棚拍图，也可手动识图'
  }
  if (autoRecognize) {
    return '确认照片后自动识图建议，选好品类再按需生成棚拍图'
  }
  return '确认照片后可手动识图，或选好品类再生成棚拍图'
}

export interface CaptureActionVisibility {
  showCancelStudio: boolean
  showLocalCutoutFallback: boolean
  showLocalCutoutRetry: boolean
  showStudioAction: boolean
  showStudioDisabledHint: boolean
}

/**
 * 正常录入流（含待生成、处理中、取消、过期）隐藏本地抠图切换；
 * 仅当 AI 棚拍失败且启用本地抠图时提供「改用本地抠图」兜底入口。
 */
export function getCaptureActionVisibility(
  preview: CapturePreviewMachine,
  settings: WardrobeSettings,
): CaptureActionVisibility {
  const isProcessing = preview.state === 'processing'
  return {
    showCancelStudio: isProcessing && preview.activeWork === 'studio',
    showLocalCutoutFallback:
      settings.aiEnabled &&
      settings.cutoutEnabled &&
      preview.state === 'error' &&
      preview.errorKind === 'studio',
    showLocalCutoutRetry:
      settings.cutoutEnabled &&
      preview.state === 'error' &&
      preview.errorKind === 'cutout',
    showStudioAction:
      settings.aiEnabled &&
      !isProcessing &&
      !(preview.state === 'error' && preview.errorKind === 'photo'),
    showStudioDisabledHint: !settings.aiEnabled && !isProcessing,
  }
}

/**
 * 仅在 AI 棚拍图生成进行中点击「换一张」时立即中止在途请求，避免继续占用上游生图配额与并发槽；
 * 本地抠图进行中若用户关闭选图器，应保留当前抠图继续完成，待确认选中新照片后再由 clearPhoto 中止。
 */
export function shouldAbortBeforePhotoPick(preview: CapturePreviewMachine): boolean {
  return preview.state === 'processing' && preview.activeWork === 'studio'
}

/**
 * 尚未就绪透明成图时，返回点击保存按钮应向用户展示的引导提示；就绪时返回 null。
 */
export function getSaveBlockedMessage(
  preview: CapturePreviewMachine,
  settings: WardrobeSettings,
): string | null {
  if (canSavePreview(preview, false, false)) return null
  if (preview.state === 'processing') {
    return preview.activeWork === 'studio'
      ? '棚拍图生成中，请稍候完成后再保存'
      : '正在去背景，请稍候完成后再保存'
  }
  if (preview.state === 'expired') {
    return '棚拍预览已过期，请重新生成后再保存'
  }
  if (preview.state === 'error') {
    if (preview.errorKind === 'photo') return '无法读取这张照片，请换一张重试'
    if (preview.errorKind === 'studio') {
      return settings.cutoutEnabled
        ? '棚拍图生成失败，请重试或改用本地抠图后再保存'
        : '棚拍图生成失败，请重试后再保存'
    }
    return '去背景失败，请重试或换一张照片后再保存'
  }
  return settings.aiEnabled ? '请先生成 AI 棚拍图后再保存' : '请等待去背景完成后再保存'
}

export interface CaptureStripCopy {
  title: string
  subtitle: string
  studioButtonLabel: string
}

/**
 * 生成画布下方操作条标题、说明与主按钮文案，明确区分初始待生成（idle）与中途取消（cancelled）。
 */
export function getCaptureStripCopy(input: {
  settingsStatus: CaptureSettingsStatus
  settings: WardrobeSettings
  preview: CapturePreviewMachine
  categoryName: string | null
}): CaptureStripCopy {
  const { settingsStatus, settings, preview, categoryName } = input
  if (settingsStatus === 'loading') {
    return {
      title: '正在读取衣橱设置',
      subtitle: '读取完成后将按您的衣橱偏好处理照片',
      studioButtonLabel: '读取中…',
    }
  }
  if (settingsStatus === 'failed') {
    return {
      title: '无法读取衣橱设置',
      subtitle: '暂未获取到 AI 与抠图服务状态，请点击右侧重试',
      studioButtonLabel: '重试设置',
    }
  }
  if (preview.state === 'processing') {
    if (preview.activeWork === 'studio') {
      return {
        title: '正在生成 AI 棚拍图',
        subtitle: preview.priorReady
          ? '可随时取消，不会覆盖已有预览'
          : '可随时取消，也可点击右上角换一张',
        studioButtonLabel: '生成中…',
      }
    }
    return {
      title: '正在本地去背景',
      subtitle: '免费本地抠图中，可同时选择品类与标签',
      studioButtonLabel: '处理中…',
    }
  }
  if (!settings.aiEnabled) {
    return {
      title: 'AI 棚拍图',
      subtitle: '当前使用免费本地实拍抠图 · 需服务端配置 AI Key',
      studioButtonLabel: 'AI 转为棚拍图',
    }
  }
  if (preview.state === 'idle') {
    return {
      title: '待生成 AI 棚拍图',
      subtitle: categoryName
        ? `将按所选品类「${categoryName}」定向提取（会消耗 AI 额度）`
        : '可先选品类再生成（更精准），或直接生成主体棚拍图（会消耗 AI 额度）',
      studioButtonLabel: categoryName ? `按「${categoryName}」生成棚拍图` : '生成 AI 棚拍图',
    }
  }
  if (preview.state === 'cancelled') {
    return {
      title: '已取消当前生成',
      subtitle: categoryName
        ? `可按「${categoryName}」重新生成棚拍图（会消耗 AI 额度）`
        : '可先选品类或重新生成棚拍图（会消耗 AI 额度）',
      studioButtonLabel: categoryName ? `按「${categoryName}」生成棚拍图` : '生成 AI 棚拍图',
    }
  }
  if (preview.state === 'expired') {
    return {
      title: '棚拍预览已过期',
      subtitle: categoryName
        ? `请按「${categoryName}」重新生成棚拍图后再保存（会消耗 AI 额度）`
        : '请重新生成棚拍图后再保存（会消耗 AI 额度）',
      studioButtonLabel: categoryName ? `按「${categoryName}」重生成` : '重新生成棚拍',
    }
  }
  if (preview.state === 'error') {
    if (preview.errorKind === 'photo') {
      return {
        title: '照片读取失败',
        subtitle: '请点击右上角「换一张」重新选择照片',
        studioButtonLabel: '生成 AI 棚拍图',
      }
    }
    if (preview.errorKind === 'cutout') {
      return {
        title: '本地抠图失败',
        subtitle: categoryName
          ? `可点击重试本地抠图，或按「${categoryName}」生成 AI 棚拍图`
          : '可点击重试本地抠图或生成 AI 棚拍图',
        studioButtonLabel: categoryName ? `按「${categoryName}」生成棚拍图` : '生成 AI 棚拍图',
      }
    }
    return {
      title: '棚拍图生成失败',
      subtitle: settings.cutoutEnabled
        ? '可点击重试，或在下方改用本地抠图兜底'
        : '请点击重试或换一张照片',
      studioButtonLabel: categoryName ? `按「${categoryName}」重试` : '重试棚拍',
    }
  }
  if (preview.state === 'ready' && preview.source === 'studio') {
    return {
      title: '上身照或同框提取有偏差？',
      subtitle: categoryName
        ? `将按所选品类「${categoryName}」定向提取（会消耗 AI 额度）`
        : '默认提取主体衣物，先选品类可定向提取（会消耗 AI 额度）',
      studioButtonLabel: categoryName ? `按「${categoryName}」重生成` : '重生成棚拍',
    }
  }
  return {
    title: '已使用本地抠图预览',
    subtitle: categoryName
      ? `如需棚拍效果，可按「${categoryName}」转为棚拍图（会消耗 AI 额度）`
      : '如需棚拍效果，可一键转为 AI 棚拍图（会消耗 AI 额度）',
    studioButtonLabel: categoryName ? `按「${categoryName}」转棚拍` : 'AI 转为棚拍图',
  }
}
