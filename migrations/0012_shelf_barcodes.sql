-- Barcodes on the Shelf (worker/barcode.ts).

-- The barcode on an item's box, as the digits printed under the bars ('' = none). Not unique: two copies, or the
-- films of a set entered one by one, share one.
ALTER TABLE shelf_items ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
CREATE INDEX shelf_items_barcode ON shelf_items (barcode) WHERE barcode <> '';

-- What the lookup service said each barcode is, so it is not asked twice: its free allowance is small and shared.
CREATE TABLE barcode_titles (
  barcode   TEXT PRIMARY KEY,
  title     TEXT NOT NULL,          -- the listing's title, or '' if the service didn't know the barcode
  brand     TEXT NOT NULL,
  looked_at INTEGER NOT NULL        -- ms
);
