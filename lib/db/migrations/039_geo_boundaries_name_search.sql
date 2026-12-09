-- Prefix search over Census place/county/state names for the "Where?" box
-- (lib/server/place-search.ts). name_key is already normalized (lowercase, st/mt/ft aliases),
-- so `name_key LIKE 'somer%'` is a plain prefix scan. text_pattern_ops makes that usable
-- regardless of database collation. Point-in-polygon reverse lookups use the existing
-- GIST index idx_geo_boundaries_geom (migration 037).

CREATE INDEX IF NOT EXISTS idx_geo_boundaries_name_prefix
  ON geo_boundaries (name_key text_pattern_ops);
