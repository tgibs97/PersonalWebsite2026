-- The Shelf app (worker/shelf.ts): the video games and films Trent owns. The cover pictures are files in R2
-- (shelf/<cover id>); this table only says which picture belongs to which item.

CREATE TABLE shelf_items (
  id         TEXT PRIMARY KEY,                                  -- a UUID
  kind       TEXT NOT NULL CHECK (kind IN ('game', 'film')),
  title      TEXT NOT NULL,
  platform   TEXT NOT NULL DEFAULT '',                          -- a game's platform (PS5…) or a film's format (Blu-ray…)
  edition    TEXT NOT NULL DEFAULT '',                          -- Standard, Steelbook…
  year       INTEGER,                                           -- null = unknown
  genre      TEXT NOT NULL DEFAULT '',
  notes      TEXT NOT NULL DEFAULT '',
  cover      TEXT,                                              -- the cover picture's id, or null for none
  art        TEXT NOT NULL DEFAULT 'box' CHECK (art IN ('box', 'poster')),
                                                                -- 'box': the picture is the case's whole front, platform strip and all.
                                                                -- 'poster': just the artwork, so the Shelf draws the strip itself.
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX shelf_items_kind ON shelf_items (kind);
