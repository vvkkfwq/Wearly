import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { DB_FILENAME, openDatabase } from './db.ts'
import { demoDirectory, prepareProductionDirectory } from './data-paths.ts'
import { seedDemo } from './seed.ts'
import { backup, restore } from './snapshots.ts'

test('导入保留编辑和删除，快照还原按既定顺序关联的照片', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wearly-data-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const initial = join(root, 'demo')
  const snapshot = join(root, 'snapshot')
  const restored = join(root, 'restored')
  assert.equal(seedDemo(initial), true)

  const db = openDatabase(join(initial, DB_FILENAME), 'demo')
  try {
    const manifest = JSON.parse(readFileSync(new URL('../seed/demo.json', import.meta.url), 'utf8'))
    const items = db.prepare('SELECT id, category, original_key, cutout_key FROM items ORDER BY created_at').all()
    assert.equal(items.length, 28)
    assert.deepEqual(items.map(({ id, category }) => [id, category]), manifest.items)
    for (const { id, original_key, cutout_key } of items) {
      assert.equal(original_key, cutout_key)
      assert.deepEqual(
        readFileSync(join(initial, 'photos', String(original_key))),
        readFileSync(new URL(`../seed/photos/${id}.webp`, import.meta.url)),
      )
    }
    const members = db.prepare('SELECT item_id FROM outfit_items WHERE outfit_id = ? ORDER BY position')
    const outfits = db.prepare('SELECT id, favorite FROM outfits ORDER BY created_at').all()
    assert.equal(outfits.length, 6)
    assert.deepEqual(outfits.map(({ id, favorite }) => [
      id, members.all(String(id)).map(({ item_id }) => item_id), Boolean(favorite),
    ]), manifest.outfits)
    const tags = db.prepare('SELECT id, name FROM tags ORDER BY created_at').all()
    assert.deepEqual(tags.map(({ id, name }) => [id, name]), manifest.tags)
    db.exec("UPDATE items SET archived = 1, category = 'outer' WHERE id = 't2'")
    db.exec("UPDATE outfits SET favorite = 0 WHERE id = 'f1'")
    db.exec("DELETE FROM outfits WHERE id = 'f6'")
  } finally {
    db.close()
  }

  assert.equal(seedDemo(initial), false)
  backup(initial, snapshot)
  restore(snapshot, restored)
  assert.throws(() => restore(snapshot, restored), /already exists/)
  const recovered = openDatabase(join(restored, DB_FILENAME), 'demo')
  try {
    assert.equal(recovered.prepare("SELECT archived FROM items WHERE id = 't2'").get()?.archived, 1)
    assert.equal(recovered.prepare("SELECT category FROM items WHERE id = 't2'").get()?.category, 'outer')
    assert.equal(recovered.prepare("SELECT favorite FROM outfits WHERE id = 'f1'").get()?.favorite, 0)
    assert.equal(recovered.prepare("SELECT favorite FROM outfits WHERE id = 'f6'").get(), undefined)
    assert.deepEqual(recovered.prepare("SELECT item_id FROM outfit_items WHERE outfit_id = 'f1' ORDER BY position")
      .all().map(({ item_id }) => item_id), ['t2', 'b2', 's1', 'g2'])
    assert.deepEqual(readFileSync(join(restored, 'photos/seed-t2.webp')), readFileSync(join(initial, 'photos/seed-t2.webp')))
  } finally {
    recovered.close()
  }

  writeFileSync(join(snapshot, 'photos/seed-t2.webp'), 'corrupt')
  const rejected = join(root, 'rejected')
  assert.throws(() => restore(snapshot, rejected), /checksum mismatch/)
  assert.equal(existsSync(rejected), false)
})

test('生产迁移需要显式独立目录，生产库与演示库互拒', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wearly-production-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  assert.throws(() => prepareProductionDirectory(undefined), /absolute path/)
  assert.throws(() => prepareProductionDirectory('relative'), /absolute path/)
  assert.throws(() => prepareProductionDirectory(demoDirectory), /outside the repository|no such file/)
  assert.throws(() => prepareProductionDirectory(join(root, 'missing')), /no such file/)
  const production = join(root, 'production')
  mkdirSync(production)
  const { database } = prepareProductionDirectory(production)
  const db = openDatabase(database, 'production')
  try {
    for (const table of ['items', 'outfits', 'outfit_items', 'wardrobes', 'tags', 'item_tags', 'outfit_tags', 'wardrobe_settings']) {
      assert.equal(db.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count, 0)
    }
  } finally {
    db.close()
  }
  assert.throws(() => seedDemo(production), /environment mismatch/)
  const demo = join(root, 'demo')
  seedDemo(demo)
  assert.throws(() => openDatabase(join(demo, DB_FILENAME), 'production'), /environment mismatch/)
})

test('未导入演示库里已有同名标签时，首次导入复用该标签且不触发外键错误', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wearly-seed-existing-tag-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const demo = join(root, 'demo')
  mkdirSync(demo)
  const db = openDatabase(join(demo, DB_FILENAME), 'demo')
  try {
    db.prepare(
      "INSERT INTO tags (id, wardrobe_id, name, name_norm, created_at) VALUES ('custom-commute', 'local', '通勤', '通勤', 1)",
    ).run()
  } finally {
    db.close()
  }

  assert.equal(seedDemo(demo), true)
  const seeded = openDatabase(join(demo, DB_FILENAME), 'demo')
  try {
    const linked = seeded.prepare(
      "SELECT count(*) AS count FROM item_tags WHERE wardrobe_id = 'local' AND tag_id = 'custom-commute'",
    ).get()?.count
    assert.ok(typeof linked === 'number' && linked > 0)
    const outfitLinked = seeded.prepare(
      "SELECT count(*) AS count FROM outfit_tags WHERE wardrobe_id = 'local' AND tag_id = 'custom-commute'",
    ).get()?.count
    assert.ok(typeof outfitLinked === 'number' && outfitLinked > 0)
  } finally {
    seeded.close()
  }
})

test('迁移 004 从 v3 平滑升级并支持 Studio Shot 单品与 wardrobe_settings 快照备份恢复', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wearly-migration-004-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const dataDir = join(root, 'data')
  const photosDir = join(dataDir, 'photos')
  const dbPath = join(dataDir, DB_FILENAME)
  mkdirSync(photosDir, { recursive: true })

  // 先手工构建一个 v3 数据库
  const v3 = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true })
  try {
    for (const name of ['001-initial.sql', '002-outfits.sql', '003-tags.sql']) {
      v3.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'))
    }
    v3.exec("INSERT INTO app_metadata (key, value) VALUES ('environment', 'production')")
    v3.exec("INSERT INTO wardrobes (id) VALUES ('local')")
    v3.exec(`
      INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, created_at, cutout_status)
      VALUES ('v3-item', 'local', 'top', 'orig.jpg', 'cut.webp', 100, 'done')
    `)
    assert.equal(v3.prepare('PRAGMA user_version').get()?.user_version, 3)
  } finally {
    v3.close()
  }

  writeFileSync(join(photosDir, 'orig.jpg'), readFileSync(new URL('../test/photo.jpg', import.meta.url)))
  writeFileSync(join(photosDir, 'cut.webp'), readFileSync(new URL('../seed/photos/o1.webp', import.meta.url)))

  const upgraded = openDatabase(dbPath, 'production')
  try {
    assert.equal(upgraded.prepare('PRAGMA user_version').get()?.user_version, 5)
    const row = upgraded.prepare("SELECT image_source, ai_profile FROM items WHERE id = 'v3-item'").get() as {
      image_source: string
      ai_profile: string | null
    }
    assert.equal(row.image_source, 'cutout')
    assert.equal(row.ai_profile, null)

    const profile = JSON.stringify({
      colors: ['米白色'],
      material: '棉麻',
      fit: '宽松',
      season: ['spring'],
      style: ['通勤'],
      summary: '米白色棉麻衬衫',
    })
    upgraded.prepare(
      "UPDATE items SET image_source = 'studio', ai_profile = ? WHERE id = 'v3-item'",
    ).run(profile)
    upgraded.prepare(
      "INSERT INTO wardrobe_settings (wardrobe_id, ai_studio_default, ai_recognize_default, updated_at) VALUES ('local', 0, 0, 200)",
    ).run()
  } finally {
    upgraded.close()
  }

  const snapshot = join(root, 'snapshot')
  const restored = join(root, 'restored')
  backup(dataDir, snapshot)
  restore(snapshot, restored)
  const recovered = openDatabase(join(restored, DB_FILENAME), 'production')
  try {
    const item = recovered.prepare("SELECT image_source, ai_profile FROM items WHERE id = 'v3-item'").get() as {
      image_source: string
      ai_profile: string | null
    }
    assert.equal(item.image_source, 'studio')
    assert.equal(JSON.parse(item.ai_profile!).summary, '米白色棉麻衬衫')
    const setting = recovered.prepare("SELECT ai_studio_default, ai_recognize_default, updated_at FROM wardrobe_settings WHERE wardrobe_id = 'local'").get() as {
      ai_studio_default: number
      ai_recognize_default: number
      updated_at: number
    }
    assert.equal(setting.ai_studio_default, 0)
    assert.equal(setting.ai_recognize_default, 0)
    assert.equal(setting.updated_at, 200)
  } finally {
    recovered.close()
  }
})

test('迁移 005 从 v4 平滑升级保留已有 ai_studio_default 原值并支持 ai_recognize_default 与 VACUUM INTO 快照备份恢复', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wearly-migration-005-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const dataDir = join(root, 'data')
  const photosDir = join(dataDir, 'photos')
  const dbPath = join(dataDir, DB_FILENAME)
  mkdirSync(photosDir, { recursive: true })

  // 先手工构建一个 v4 数据库，包含 ai_studio_default = 1 与 0 的已有设置行
  const v4 = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true })
  try {
    for (const name of ['001-initial.sql', '002-outfits.sql', '003-tags.sql', '004-ai-studio.sql']) {
      v4.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'))
    }
    v4.exec("INSERT INTO app_metadata (key, value) VALUES ('environment', 'production')")
    v4.exec("INSERT INTO wardrobes (id) VALUES ('local'), ('legacy-off')")
    v4.exec(`
      INSERT INTO items (id, wardrobe_id, category, original_key, cutout_key, created_at, cutout_status, image_source)
      VALUES ('v4-item', 'local', 'outer', 'orig.jpg', 'studio.webp', 100, 'done', 'studio')
    `)
    v4.exec(`
      INSERT INTO wardrobe_settings (wardrobe_id, ai_studio_default, updated_at)
      VALUES ('local', 1, 150), ('legacy-off', 0, 160)
    `)
    assert.equal(v4.prepare('PRAGMA user_version').get()?.user_version, 4)
  } finally {
    v4.close()
  }

  writeFileSync(join(photosDir, 'orig.jpg'), readFileSync(new URL('../test/photo.jpg', import.meta.url)))
  writeFileSync(join(photosDir, 'studio.webp'), readFileSync(new URL('../seed/photos/o1.webp', import.meta.url)))

  const upgraded = openDatabase(dbPath, 'production')
  try {
    assert.equal(upgraded.prepare('PRAGMA user_version').get()?.user_version, 5)
    const localBefore = upgraded.prepare(
      "SELECT ai_studio_default, ai_recognize_default, updated_at FROM wardrobe_settings WHERE wardrobe_id = 'local'",
    ).get() as { ai_studio_default: number; ai_recognize_default: number; updated_at: number }
    assert.deepEqual({ ...localBefore }, { ai_studio_default: 1, ai_recognize_default: 1, updated_at: 150 })

    const legacyOff = upgraded.prepare(
      "SELECT ai_studio_default, ai_recognize_default, updated_at FROM wardrobe_settings WHERE wardrobe_id = 'legacy-off'",
    ).get() as { ai_studio_default: number; ai_recognize_default: number; updated_at: number }
    assert.deepEqual({ ...legacyOff }, { ai_studio_default: 0, ai_recognize_default: 1, updated_at: 160 })

    upgraded.prepare(
      "UPDATE wardrobe_settings SET ai_recognize_default = 0, updated_at = 220 WHERE wardrobe_id = 'local'",
    ).run()
  } finally {
    upgraded.close()
  }

  const snapshot = join(root, 'snapshot')
  const restored = join(root, 'restored')
  backup(dataDir, snapshot)
  restore(snapshot, restored)
  const recovered = openDatabase(join(restored, DB_FILENAME), 'production')
  try {
    assert.equal(recovered.prepare('PRAGMA user_version').get()?.user_version, 5)
    const localRecovered = recovered.prepare(
      "SELECT ai_studio_default, ai_recognize_default, updated_at FROM wardrobe_settings WHERE wardrobe_id = 'local'",
    ).get() as { ai_studio_default: number; ai_recognize_default: number; updated_at: number }
    assert.deepEqual({ ...localRecovered }, { ai_studio_default: 1, ai_recognize_default: 0, updated_at: 220 })

    const legacyRecovered = recovered.prepare(
      "SELECT ai_studio_default, ai_recognize_default, updated_at FROM wardrobe_settings WHERE wardrobe_id = 'legacy-off'",
    ).get() as { ai_studio_default: number; ai_recognize_default: number; updated_at: number }
    assert.deepEqual({ ...legacyRecovered }, { ai_studio_default: 0, ai_recognize_default: 1, updated_at: 160 })
  } finally {
    recovered.close()
  }
})
