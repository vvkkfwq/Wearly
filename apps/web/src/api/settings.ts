import type { WardrobeSettings } from '@/domain/types'
import { jsonBody, readJson } from './http'

export interface SettingsPatch {
  aiStudioDefault?: boolean
  aiRecognizeDefault?: boolean
}

export async function getSettings(): Promise<WardrobeSettings> {
  return readJson<WardrobeSettings>(await fetch('/api/settings'))
}

export async function updateSettings(patch: SettingsPatch): Promise<WardrobeSettings> {
  return readJson<WardrobeSettings>(await fetch('/api/settings', jsonBody('PATCH', patch)))
}
