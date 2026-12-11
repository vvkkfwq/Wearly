import type { DatabaseSync } from 'node:sqlite'
import type { Express } from 'express'
import type { AiProviderName } from './ai/index.ts'
import { LOCAL_WARDROBE_ID, transaction } from './db.ts'

export interface SettingsResponse {
  aiEnabled: boolean
  aiProvider: AiProviderName | null
  aiStudioDefault: boolean
  aiRecognizeDefault: boolean
  cutoutEnabled: boolean
}

export interface StoredSettings {
  aiStudioDefault: boolean
  aiRecognizeDefault: boolean
}

export interface SettingsPatch {
  aiStudioDefault?: boolean
  aiRecognizeDefault?: boolean
}

const DEFAULT_SETTINGS: StoredSettings = {
  aiStudioDefault: false,
  aiRecognizeDefault: true,
}

export function createSettingsStore(db: DatabaseSync, getNow: () => number = () => Date.now()) {
  const findSetting = db.prepare(
    'SELECT ai_studio_default, ai_recognize_default FROM wardrobe_settings WHERE wardrobe_id = ?',
  )
  const upsertSetting = db.prepare(`
    INSERT INTO wardrobe_settings (wardrobe_id, ai_studio_default, ai_recognize_default, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(wardrobe_id) DO UPDATE SET
      ai_studio_default = excluded.ai_studio_default,
      ai_recognize_default = excluded.ai_recognize_default,
      updated_at = excluded.updated_at
  `)

  function getStoredSettings(wardrobeId: string): StoredSettings {
    const row = findSetting.get(wardrobeId) as
      | { ai_studio_default: number; ai_recognize_default: number }
      | undefined
    if (!row) return { ...DEFAULT_SETTINGS }
    return {
      aiStudioDefault: Boolean(row.ai_studio_default),
      aiRecognizeDefault: Boolean(row.ai_recognize_default),
    }
  }

  function updateStoredSettings(wardrobeId: string, patch: SettingsPatch): StoredSettings {
    return transaction(db, () => {
      const current = getStoredSettings(wardrobeId)
      const next: StoredSettings = {
        aiStudioDefault: patch.aiStudioDefault ?? current.aiStudioDefault,
        aiRecognizeDefault: patch.aiRecognizeDefault ?? current.aiRecognizeDefault,
      }
      upsertSetting.run(
        wardrobeId,
        next.aiStudioDefault ? 1 : 0,
        next.aiRecognizeDefault ? 1 : 0,
        getNow(),
      )
      return next
    })
  }

  return {
    getStoredSettings,
    updateStoredSettings,
  }
}

export type SettingsStore = ReturnType<typeof createSettingsStore>

export function registerSettings(
  app: Express,
  store: SettingsStore,
  options: {
    aiEnabled: boolean
    aiProvider: AiProviderName | null
    cutoutEnabled: boolean
  },
) {
  function readSettings(wardrobeId: string): SettingsResponse {
    const stored = store.getStoredSettings(wardrobeId)
    return {
      aiEnabled: options.aiEnabled,
      aiProvider: options.aiEnabled ? options.aiProvider : null,
      aiStudioDefault: stored.aiStudioDefault,
      aiRecognizeDefault: stored.aiRecognizeDefault,
      cutoutEnabled: options.cutoutEnabled,
    }
  }

  app.get('/api/settings', (_req, res) => {
    res.json(readSettings(LOCAL_WARDROBE_ID))
  })

  app.patch('/api/settings', (req, res) => {
    const body: unknown = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'invalid_settings' })
    }
    const { aiStudioDefault, aiRecognizeDefault } = body as Record<string, unknown>
    if (aiStudioDefault === undefined && aiRecognizeDefault === undefined) {
      return res.status(400).json({ error: 'invalid_settings' })
    }
    if (
      (aiStudioDefault !== undefined && typeof aiStudioDefault !== 'boolean') ||
      (aiRecognizeDefault !== undefined && typeof aiRecognizeDefault !== 'boolean')
    ) {
      return res.status(400).json({ error: 'invalid_settings' })
    }
    if (!options.aiEnabled) {
      return res.status(409).json({ error: 'ai_unavailable' })
    }

    const patch: SettingsPatch = {}
    if (aiStudioDefault !== undefined) patch.aiStudioDefault = aiStudioDefault
    if (aiRecognizeDefault !== undefined) patch.aiRecognizeDefault = aiRecognizeDefault
    store.updateStoredSettings(LOCAL_WARDROBE_ID, patch)
    res.json(readSettings(LOCAL_WARDROBE_ID))
  })
}
