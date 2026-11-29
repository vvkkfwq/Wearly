CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  wardrobe_id TEXT NOT NULL REFERENCES wardrobes(id),
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (wardrobe_id, id),
  UNIQUE (wardrobe_id, name_norm)
) STRICT;

CREATE INDEX tags_by_wardrobe ON tags (wardrobe_id, created_at ASC);

CREATE TABLE item_tags (
  wardrobe_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (item_id, tag_id),
  FOREIGN KEY (wardrobe_id, item_id) REFERENCES items(wardrobe_id, id) ON DELETE CASCADE,
  FOREIGN KEY (wardrobe_id, tag_id) REFERENCES tags(wardrobe_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX item_tags_by_tag ON item_tags (wardrobe_id, tag_id);

CREATE TABLE outfit_tags (
  wardrobe_id TEXT NOT NULL,
  outfit_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (outfit_id, tag_id),
  FOREIGN KEY (wardrobe_id, outfit_id) REFERENCES outfits(wardrobe_id, id) ON DELETE CASCADE,
  FOREIGN KEY (wardrobe_id, tag_id) REFERENCES tags(wardrobe_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX outfit_tags_by_tag ON outfit_tags (wardrobe_id, tag_id);

PRAGMA user_version = 3;
