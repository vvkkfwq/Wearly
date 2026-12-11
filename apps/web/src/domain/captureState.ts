import { MAX_ENTITY_TAGS, tagNameKey } from './tags'
import type { Category, ImageSource, Tag, WardrobeSettings } from './types'

export type PreviewState = 'idle' | 'processing' | 'ready' | 'error' | 'expired'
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
    state: 'idle',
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
