-- Tags (categories) for the Wishlist (worker/wishlist.ts). Trent makes the list of tags and puts any number of
-- them on each item. Nothing here has anything to do with purchases.

CREATE TABLE wishlist_tags (
  id         TEXT PRIMARY KEY,                 -- a UUID
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Two tags can't have the same name, whatever the capitalisation.
CREATE UNIQUE INDEX wishlist_tags_name ON wishlist_tags (name COLLATE NOCASE);

-- Which tags an item has. Removing an item or a tag removes its rows here.
CREATE TABLE wishlist_item_tags (
  item_id TEXT NOT NULL REFERENCES wishlist_items(id) ON DELETE CASCADE,
  tag_id  TEXT NOT NULL REFERENCES wishlist_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, tag_id)
);

CREATE INDEX wishlist_item_tags_tag ON wishlist_item_tags (tag_id);
