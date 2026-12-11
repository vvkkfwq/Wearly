import type { DatabaseSync } from 'node:sqlite'
import type { Express } from 'express'
import type { AiProviderName } from './ai/index.ts'
import { LOCAL_WARDROBE_ID } from './db.ts'

export interface SettingsResponse {
  aiEnabled: boolean
  aiProvider: AiProviderName | null
  aiStudioDefault: boolean
  cutoutEnabled: boolean
}

export function createSettingsStore(db: DatabaseSync, getNow: () => number = () => Date.now()) {
  const findSetting = db.prepare(
    'SELECT ai_studio_default FROM wardrobe_settings WHERE wardrobe_id = ?',
  )
  const upsertSetting = db.prepare(`
    INSERT INTO wardrobe_settings (wardrobe_id, ai_studio_default, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(wardrobe_id) DO UPDATE SET
      ai_studio_default = excluded.ai_studio_default,
      updated_at = excluded.updated_at
  `)

  function getStoredAiStudioDefault(wardrobeId: string): boolean {
    const row = findSetting.get(wardrobeId) as { ai_studio_default: number } | undefined
    return row ? Boolean(row.ai_studio_default) : true
  }

  return {
    getStoredAiStudioDefault,
    shouldUseAiStudio(wardrobeId: string, options: { aiEnabled: boolean; cutoutEnabled: boolean }): boolean {
      return options.aiEnabled && (!options.cutoutEnabled || getStoredAiStudioDefault(wardrobeId))
    },
    setAiStudioDefault(wardrobeId: string, value: boolean): boolean {
      upsertSetting.run(wardrobeId, value ? 1 : 0, getNow())
      return value
    },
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
    const stored = store.getStoredAiStudioDefault(wardrobeId)
    return {
      aiEnabled: options.aiEnabled,
      aiProvider: options.aiEnabled ? options.aiProvider : null,
      aiStudioDefault: options.aiEnabled && !options.cutoutEnabled ? true : stored,
      cutoutEnabled: options.cutoutEnabled,
    }
  }

  app.get('/api/settings', (_req, res) => {
    res.json(readSettings(LOCAL_WARDROBE_ID))
  })

  app.patch('/api/settings', (req, res) => {
    const nextValue: unknown = req.body?.aiStudioDefault
    if (typeof nextValue !== 'boolean') {
      return res.status(400).json({ error: 'invalid_settings' })
    }
    if (!options.aiEnabled) {
      return res.status(409).json({ error: 'ai_unavailable' })
    }
    if (!nextValue && !options.cutoutEnabled) {
      return res.status(409).json({ error: 'cutout_unavailable' })
    }
    store.setAiStudioDefault(LOCAL_WARDROBE_ID, nextValue)
    res.json(readSettings(LOCAL_WARDROBE_ID))
  })
}
