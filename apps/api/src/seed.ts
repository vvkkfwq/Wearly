import { constants, copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOCAL_WARDROBE_ID, openDatabase, transaction } from './db.ts'
import { prepareDataDirectory } from './data-paths.ts'
import { normalizeTagName } from './tags.ts'

interface DemoManifest {
  createdAt: string
  items: [id: string, category: string][]
  outfits: [id: string, itemIds: string[], favorite: boolean][]
  tags?: [id: string, name: string][]
  itemTags?: Record<string, string[]>
  outfitTags?: Record<string, string[]>
}

const seedDirectory = fileURLToPath(new URL('../seed', import.meta.url))

export function seedDemo(directory: string): boolean {
  const { database, photos } = prepareDataDirectory(directory)
  const db = openDatabase(database, 'demo')
  try {
    return transaction(db, () => {
      // 用整批导入标记保留用户的删除操作，已删除的种子搭配不会被补回。
      if (db.prepare("SELECT 1 FROM app_metadata WHERE key = 'demo_seed_v1'").get()) return false

      const manifest: DemoManifest = JSON.parse(readFileSync(join(seedDirectory, 'demo.json'), 'utf8'))
      const createdAt = Date.parse(manifest.createdAt)
      const hasItem = db.prepare('SELECT 1 FROM items WHERE wardrobe_id = ? AND id = ?')
      const insertItem = db.prepare(`
        INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, cutout_status, created_at)
        VALUES (?, ?, ?, ?, ?, 'done', ?)
      `)
      manifest.items.forEach(([id, category], i) => {
        if (hasItem.get(LOCAL_WARDROBE_ID, id)) return
        const source = join(seedDirectory, 'photos', `${id}.webp`)
        const key = `seed-${id}.webp`
        const target = join(photos, key)
        try {
          copyFileSync(source, target, constants.COPYFILE_EXCL)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' ||
              !readFileSync(source).equals(readFileSync(target))) throw error
        }
        insertItem.run(id, LOCAL_WARDROBE_ID, category, key, key, createdAt + i * 60_000)
      })

      const insertOutfit = db.prepare(`
        INSERT INTO outfits (id, wardrobe_id, favorite, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `)
      const insertMember = db.prepare(
        'INSERT INTO outfit_items (wardrobe_id, outfit_id, item_id, position) VALUES (?, ?, ?, ?)',
      )
      manifest.outfits.forEach(([id, itemIds, favorite], i) => {
        const inserted = insertOutfit.run(id, LOCAL_WARDROBE_ID, Number(favorite), createdAt + i * 3_600_000)
        if (!inserted.changes) return
        itemIds.forEach((itemId, position) => insertMember.run(LOCAL_WARDROBE_ID, id, itemId, position))
      })

      const findTagByNorm = db.prepare('SELECT id FROM tags WHERE wardrobe_id = ? AND name_norm = ?')
      const findTagById = db.prepare('SELECT id FROM tags WHERE wardrobe_id = ? AND id = ?')
      const insertTag = db.prepare(`
        INSERT INTO tags (id, wardrobe_id, name, name_norm, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      const insertItemTag = db.prepare(
        'INSERT OR IGNORE INTO item_tags (wardrobe_id, item_id, tag_id) VALUES (?, ?, ?)',
      )
      const insertOutfitTag = db.prepare(
        'INSERT OR IGNORE INTO outfit_tags (wardrobe_id, outfit_id, tag_id) VALUES (?, ?, ?)',
      )
      const resolvedTagIds = new Map<string, string>()
      ;(manifest.tags ?? []).forEach(([id, rawName], i) => {
        const parsed = normalizeTagName(rawName)
        if (!parsed) return
        const byNorm = findTagByNorm.get(LOCAL_WARDROBE_ID, parsed.norm) as { id: string } | undefined
        if (byNorm) {
          resolvedTagIds.set(id, byNorm.id)
          return
        }
        const byId = findTagById.get(LOCAL_WARDROBE_ID, id) as { id: string } | undefined
        if (byId) {
          resolvedTagIds.set(id, byId.id)
          return
        }
        insertTag.run(id, LOCAL_WARDROBE_ID, parsed.name, parsed.norm, createdAt + i * 60_000)
        resolvedTagIds.set(id, id)
      })
      for (const [itemId, tagIds] of Object.entries(manifest.itemTags ?? {})) {
        if (!hasItem.get(LOCAL_WARDROBE_ID, itemId)) continue
        for (const tagId of tagIds) {
          const targetTagId = resolvedTagIds.get(tagId)
          if (targetTagId) insertItemTag.run(LOCAL_WARDROBE_ID, itemId, targetTagId)
        }
      }
      const hasOutfit = db.prepare('SELECT 1 FROM outfits WHERE wardrobe_id = ? AND id = ?')
      for (const [outfitId, tagIds] of Object.entries(manifest.outfitTags ?? {})) {
        if (!hasOutfit.get(LOCAL_WARDROBE_ID, outfitId)) continue
        for (const tagId of tagIds) {
          const targetTagId = resolvedTagIds.get(tagId)
          if (targetTagId) insertOutfitTag.run(LOCAL_WARDROBE_ID, outfitId, targetTagId)
        }
      }

      db.exec("INSERT INTO app_metadata (key, value) VALUES ('demo_seed_v1', '1')")
      return true
    })
  } finally {
    db.close()
  }
}
