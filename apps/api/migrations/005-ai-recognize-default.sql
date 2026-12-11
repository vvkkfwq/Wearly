ALTER TABLE wardrobe_settings ADD COLUMN ai_recognize_default INTEGER NOT NULL DEFAULT 1 CHECK (ai_recognize_default IN (0, 1));

PRAGMA user_version = 5;
