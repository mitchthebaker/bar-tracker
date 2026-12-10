-- Item pictures (ADR-022): a built-in icon per item, and optional uploaded photos.

-- One of the icon keys in src/shared/icons.ts; NULL picks one from the item's
-- name and category. Not a CHECK constraint, so adding icons needs no migration.
ALTER TABLE items ADD COLUMN icon TEXT;

-- At most one photo per item, kept apart from items so item queries never load
-- the image bytes. The browser shrinks photos before upload (tens of KB each).
CREATE TABLE item_images (
  item_id      INTEGER PRIMARY KEY REFERENCES items (id) ON DELETE CASCADE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data         BLOB    NOT NULL,
  -- Doubles as the cache-busting version in the image URL.
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
