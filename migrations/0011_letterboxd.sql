-- Trent's Letterboxd scores and reviews, shown on a film's card on the Shelf. They come from the account export he
-- uploads and from his public diary feed, never from reading Letterboxd's pages (see worker/letterboxd.ts).

-- The link that pins a shelf item to a film on Letterboxd ('' = match by title and year).
ALTER TABLE shelf_items ADD COLUMN letterboxd_url TEXT NOT NULL DEFAULT '';

CREATE TABLE letterboxd_films (
  film     TEXT NOT NULL,              -- the name folded for matching, '|', the year
  source   TEXT NOT NULL,              -- 'export' or 'feed'
  name     TEXT NOT NULL,
  year     INTEGER,
  rating   REAL,                       -- 0.5 to 5 in halves; NULL if never rated
  review   TEXT NOT NULL DEFAULT '',
  spoilers INTEGER NOT NULL DEFAULT 0,
  url      TEXT NOT NULL DEFAULT '',   -- the review or film page on Letterboxd
  watched  TEXT NOT NULL DEFAULT '',   -- YYYY-MM-DD
  PRIMARY KEY (film, source)
);

-- One row: when the feed was last read and the export last uploaded.
CREATE TABLE letterboxd_state (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  checked_at  INTEGER NOT NULL DEFAULT 0,
  feed_ok     INTEGER NOT NULL DEFAULT 0,
  imported_at INTEGER NOT NULL DEFAULT 0
);
