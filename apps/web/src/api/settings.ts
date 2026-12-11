import type { WardrobeSettings } from '@/domain/types'
import { jsonBody, readJson } from './http'

export async function getSettings(): Promise<WardrobeSettings> {
  return readJson<WardrobeSettings>(await fetch('/api/settings'))
}

export async function updateSettings(patch: { aiStudioDefault: boolean }): Promise<WardrobeSettings> {
  return readJson<WardrobeSettings>(await fetch('/api/settings', jsonBody('PATCH', patch)))
}
