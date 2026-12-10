ALTER TABLE items ADD COLUMN image_source TEXT NOT NULL DEFAULT 'cutout' CHECK (image_source IN ('cutout', 'studio'));
ALTER TABLE items ADD COLUMN ai_profile TEXT;

CREATE TABLE wardrobe_settings (
  wardrobe_id TEXT PRIMARY KEY REFERENCES wardrobes(id),
  ai_studio_default INTEGER NOT NULL DEFAULT 1 CHECK (ai_studio_default IN (0, 1)),
  updated_at INTEGER NOT NULL
) STRICT;

PRAGMA user_version = 4;
