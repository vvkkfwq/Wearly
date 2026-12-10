import type { Category, Item, RecognizeResult } from '@/domain/types'
import { ApiError, ensureOk, readJson } from './http'

export interface StudioPreviewResult {
  blob: Blob
  studioToken: string
}

export async function previewStudioShot(
  jpeg: Blob,
  options: { category?: Category; signal: AbortSignal },
): Promise<StudioPreviewResult> {
  const form = new FormData()
  if (options.category) form.set('category', options.category)
  form.set('photo', jpeg, 'garment.jpg')
  const response = await fetch('/api/ai/studio-preview', {
    method: 'POST',
    body: form,
    signal: options.signal,
  })
  await ensureOk(response)
  const studioToken = response.headers.get('X-Wearly-Studio-Token')?.trim() ?? ''
  if (!studioToken) {
    throw new ApiError(502, 'ai_failed')
  }
  return { blob: await response.blob(), studioToken }
}

export async function recognizeItem(jpeg: Blob, signal: AbortSignal): Promise<RecognizeResult> {
  const form = new FormData()
  form.set('photo', jpeg, 'garment.jpg')
  return readJson<RecognizeResult>(
    await fetch('/api/ai/recognize', { method: 'POST', body: form, signal }),
  )
}

export async function generateItemStudio(id: string, signal: AbortSignal): Promise<Item> {
  return readJson<Item>(
    await fetch(`/api/items/${encodeURIComponent(id)}/studio`, { method: 'POST', signal }),
  )
}
