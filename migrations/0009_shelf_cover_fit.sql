-- How a Shelf item's cover picture sits in its case (worker/shelf.ts).
--   fit      'cover': the picture fills the case and what overhangs is cropped; 'stretch': the whole picture is squeezed or stretched to fit.
--   pos_x/y  where a cropped picture is held, as a percentage across (0 = left edge) and down (0 = top edge).
ALTER TABLE shelf_items ADD COLUMN fit TEXT NOT NULL DEFAULT 'cover';
ALTER TABLE shelf_items ADD COLUMN pos_x INTEGER NOT NULL DEFAULT 50;
ALTER TABLE shelf_items ADD COLUMN pos_y INTEGER NOT NULL DEFAULT 0;
