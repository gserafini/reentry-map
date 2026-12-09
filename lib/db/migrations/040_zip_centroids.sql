-- ZIP code search for the free (census) place-search provider: Census 2024 Gazetteer ZIP Code
-- Tabulation Areas, one interior point each, labeled with the town or county containing it.
-- Loaded by scripts/geo/import-zip-centroids.mjs.

CREATE TABLE IF NOT EXISTS zip_centroids (
  zip text PRIMARY KEY CHECK (zip ~ '^[0-9]{5}$'),
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  place_label text,
  state_abbr char(2),
  source text
);

CREATE INDEX IF NOT EXISTS idx_zip_centroids_prefix ON zip_centroids (zip text_pattern_ops);
