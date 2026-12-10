import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Express } from 'express'
import { LOCAL_WARDROBE_ID, transaction } from './db.ts'

export const MAX_TAG_NAME_LENGTH = 20
export const MAX_ENTITY_TAGS = 30

interface TagRow {
  id: string
  wardrobe_id: string
  name: string
  created_at: number
  item_count: number
  archived_item_count: number
  outfit_count: number
}

export function normalizeTagName(raw: unknown): { name: string; norm: string } | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim().replace(/\s+/g, ' ')
  const length = [...name].length
  if (length === 0 || length > MAX_TAG_NAME_LENGTH) return null
  return { name, norm: name.toLowerCase() }
}

export function validTagIds(ids: unknown): ids is string[] {
  return Array.isArray(ids) &&
    ids.length <= MAX_ENTITY_TAGS &&
    ids.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(ids).size === ids.length
}

export function createTagStore(db: DatabaseSync) {
  const findTag = db.prepare('SELECT 1 FROM tags WHERE wardrobe_id = ? AND id = ?')
  const findByNorm = db.prepare('SELECT id FROM tags WHERE wardrobe_id = ? AND name_norm = ?')
  const insertTag = db.prepare(
    'INSERT INTO tags (id, wardrobe_id, name, name_norm, created_at) VALUES (?, ?, ?, ?, ?)',
  )
  const listSummaries = db.prepare(`
    SELECT
      t.id,
      t.name,
      t.name_norm,
      (
        SELECT count(*) FROM item_tags it
        JOIN items i ON i.wardrobe_id = it.wardrobe_id AND i.id = it.item_id
        WHERE it.wardrobe_id = t.wardrobe_id AND it.tag_id = t.id AND i.archived = 0
      ) + (
        SELECT count(*) FROM outfit_tags ot
        WHERE ot.wardrobe_id = t.wardrobe_id AND ot.tag_id = t.id
      ) AS usage_count
    FROM tags t
    WHERE t.wardrobe_id = ?
    ORDER BY usage_count DESC, t.created_at ASC, t.id ASC
    LIMIT ?
  `)
  const getItemTags = db.prepare(`
    SELECT t.id FROM item_tags it
    JOIN tags t ON t.wardrobe_id = it.wardrobe_id AND t.id = it.tag_id
    WHERE it.wardrobe_id = ? AND it.item_id = ?
    ORDER BY t.created_at ASC, t.id ASC
  `)
  const getOutfitTags = db.prepare(`
    SELECT t.id FROM outfit_tags ot
    JOIN tags t ON t.wardrobe_id = ot.wardrobe_id AND t.id = ot.tag_id
    WHERE ot.wardrobe_id = ? AND ot.outfit_id = ?
    ORDER BY t.created_at ASC, t.id ASC
  `)
  const clearItemTags = db.prepare('DELETE FROM item_tags WHERE wardrobe_id = ? AND item_id = ?')
  const insertItemTag = db.prepare('INSERT INTO item_tags (wardrobe_id, item_id, tag_id) VALUES (?, ?, ?)')
  const clearOutfitTags = db.prepare('DELETE FROM outfit_tags WHERE wardrobe_id = ? AND outfit_id = ?')
  const insertOutfitTag = db.prepare('INSERT INTO outfit_tags (wardrobe_id, outfit_id, tag_id) VALUES (?, ?, ?)')

  return {
    getItemTagIds(itemId: string): string[] {
      return getItemTags.all(LOCAL_WARDROBE_ID, itemId).map(({ id }) => id as string)
    },
    getOutfitTagIds(outfitId: string): string[] {
      return getOutfitTags.all(LOCAL_WARDROBE_ID, outfitId).map(({ id }) => id as string)
    },
    tagsExist(tagIds: string[], wardrobeId = LOCAL_WARDROBE_ID): boolean {
      return tagIds.every((id) => Boolean(findTag.get(wardrobeId, id)))
    },
    listTagSummaries(wardrobeId: string, limit = 100): Array<{ id: string; name: string; norm: string }> {
      return listSummaries.all(wardrobeId, limit).map((row) => {
        const entry = row as { id: string; name: string; name_norm: string }
        return { id: entry.id, name: entry.name, norm: entry.name_norm }
      })
    },
    resolveOrCreateTags(
      wardrobeId: string,
      parsedNames: ReadonlyArray<{ name: string; norm: string }>,
    ): string[] {
      const seen = new Set<string>()
      const resolvedIds: string[] = []
      const now = Date.now()
      for (const parsed of parsedNames) {
        if (seen.has(parsed.norm)) continue
        seen.add(parsed.norm)
        const existing = findByNorm.get(wardrobeId, parsed.norm) as { id: string } | undefined
        if (existing) {
          resolvedIds.push(existing.id)
          continue
        }
        const id = randomUUID()
        insertTag.run(id, wardrobeId, parsed.name, parsed.norm, now)
        resolvedIds.push(id)
      }
      return resolvedIds
    },
    setItemTags(itemId: string, tagIds: string[], wardrobeId = LOCAL_WARDROBE_ID) {
      clearItemTags.run(wardrobeId, itemId)
      tagIds.forEach((tagId) => insertItemTag.run(wardrobeId, itemId, tagId))
    },
    setOutfitTags(outfitId: string, tagIds: string[], wardrobeId = LOCAL_WARDROBE_ID) {
      clearOutfitTags.run(wardrobeId, outfitId)
      tagIds.forEach((tagId) => insertOutfitTag.run(wardrobeId, outfitId, tagId))
    },
  }
}

export type TagStore = ReturnType<typeof createTagStore>

export function registerTags(app: Express, db: DatabaseSync) {
  const listAll = db.prepare(`
    SELECT
      t.id,
      t.wardrobe_id,
      t.name,
      t.created_at,
      (
        SELECT count(*) FROM item_tags it
        JOIN items i ON i.wardrobe_id = it.wardrobe_id AND i.id = it.item_id
        WHERE it.wardrobe_id = t.wardrobe_id AND it.tag_id = t.id AND i.archived = 0
      ) AS item_count,
      (
        SELECT count(*) FROM item_tags it
        JOIN items i ON i.wardrobe_id = it.wardrobe_id AND i.id = it.item_id
        WHERE it.wardrobe_id = t.wardrobe_id AND it.tag_id = t.id AND i.archived = 1
      ) AS archived_item_count,
      (
        SELECT count(*) FROM outfit_tags ot
        WHERE ot.wardrobe_id = t.wardrobe_id AND ot.tag_id = t.id
      ) AS outfit_count
    FROM tags t
    WHERE t.wardrobe_id = ?
    ORDER BY (item_count + outfit_count) DESC, t.created_at ASC, t.id ASC
  `)

  const findWithCounts = db.prepare(`
    SELECT
      t.id,
      t.wardrobe_id,
      t.name,
      t.created_at,
      (
        SELECT count(*) FROM item_tags it
        JOIN items i ON i.wardrobe_id = it.wardrobe_id AND i.id = it.item_id
        WHERE it.wardrobe_id = t.wardrobe_id AND it.tag_id = t.id AND i.archived = 0
      ) AS item_count,
      (
        SELECT count(*) FROM item_tags it
        JOIN items i ON i.wardrobe_id = it.wardrobe_id AND i.id = it.item_id
        WHERE it.wardrobe_id = t.wardrobe_id AND it.tag_id = t.id AND i.archived = 1
      ) AS archived_item_count,
      (
        SELECT count(*) FROM outfit_tags ot
        WHERE ot.wardrobe_id = t.wardrobe_id AND ot.tag_id = t.id
      ) AS outfit_count
    FROM tags t
    WHERE t.wardrobe_id = ? AND t.id = ?
  `)

  const findByNorm = db.prepare('SELECT id FROM tags WHERE wardrobe_id = ? AND name_norm = ?')
  const insertTag = db.prepare(
    'INSERT INTO tags (id, wardrobe_id, name, name_norm, created_at) VALUES (?, ?, ?, ?, ?)',
  )
  const updateTag = db.prepare(
    'UPDATE tags SET name = ?, name_norm = ? WHERE wardrobe_id = ? AND id = ?',
  )
  const deleteTag = db.prepare('DELETE FROM tags WHERE wardrobe_id = ? AND id = ?')

  function tagResponse(row: unknown) {
    const tag = row as TagRow
    return {
      id: tag.id,
      wardrobeId: tag.wardrobe_id,
      name: tag.name,
      createdAt: tag.created_at,
      itemCount: Number(tag.item_count),
      archivedItemCount: Number(tag.archived_item_count),
      outfitCount: Number(tag.outfit_count),
    }
  }

  app.get('/api/tags', (_req, res) => {
    res.json(listAll.all(LOCAL_WARDROBE_ID).map(tagResponse))
  })

  app.post('/api/tags', (req, res) => {
    const parsed = normalizeTagName(req.body?.name)
    if (!parsed) return res.status(400).json({ error: 'invalid_tag_name' })

    const created = transaction(db, () => {
      if (findByNorm.get(LOCAL_WARDROBE_ID, parsed.norm)) return null
      const id = randomUUID()
      insertTag.run(id, LOCAL_WARDROBE_ID, parsed.name, parsed.norm, Date.now())
      return tagResponse(findWithCounts.get(LOCAL_WARDROBE_ID, id))
    })
    if (!created) return res.status(409).json({ error: 'tag_exists' })
    res.status(201).location(`/api/tags/${created.id}`).json(created)
  })

  app.patch('/api/tags/:id', (req, res) => {
    const parsed = normalizeTagName(req.body?.name)
    if (!parsed) return res.status(400).json({ error: 'invalid_tag_name' })

    const id = req.params.id
    const result = transaction(db, () => {
      const existing = findWithCounts.get(LOCAL_WARDROBE_ID, id)
      if (!existing) return { status: 404, error: 'tag_not_found' } as const
      const conflict = findByNorm.get(LOCAL_WARDROBE_ID, parsed.norm) as { id: string } | undefined
      if (conflict && conflict.id !== id) return { status: 409, error: 'tag_exists' } as const
      updateTag.run(parsed.name, parsed.norm, LOCAL_WARDROBE_ID, id)
      return { tag: tagResponse(findWithCounts.get(LOCAL_WARDROBE_ID, id)) } as const
    })
    if ('tag' in result) return res.json(result.tag)
    res.status(result.status).json({ error: result.error })
  })

  app.delete('/api/tags/:id', (req, res) => {
    if (!deleteTag.run(LOCAL_WARDROBE_ID, req.params.id).changes) {
      return res.status(404).json({ error: 'tag_not_found' })
    }
    res.sendStatus(204)
  })
}
