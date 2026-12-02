-- Box sets and collections on the Shelf (worker/shelf.ts), and zooming a cover.
--   boxset      1 = a box set: drawn as a thick box with a side showing, thicker the more it holds
--   contents    what is inside it, as a JSON list of titles
--   side_color  the colour of its side as #rrggbb, or '' to choose one from the format
--   zoom        how far the cover picture is zoomed in, in percent (100 = not at all)
ALTER TABLE shelf_items ADD COLUMN boxset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shelf_items ADD COLUMN contents TEXT NOT NULL DEFAULT '[]';
ALTER TABLE shelf_items ADD COLUMN side_color TEXT NOT NULL DEFAULT '';
ALTER TABLE shelf_items ADD COLUMN zoom INTEGER NOT NULL DEFAULT 100;
