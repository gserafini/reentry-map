-- Census cartographic boundaries (GENZ2024, 1:500k) used to draw exact service areas.
-- Loaded by scripts/geo/import-census-boundaries.mjs. Requires PostGIS.
--
-- name_key is normalizeGeoName() (lib/utils/geo-name-key.mjs) of:
--   county -> name_lsad ("Pulaski County", "St. Louis city")
--   state, place, cousub -> name ("Texas", "Raleigh", "St. Albans")
-- kind: state | county | place (incorporated places and CDPs) | cousub (county subdivisions;
-- governmental towns in the strong-MCD states, CCDs/UTs elsewhere).

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS geo_boundaries (
  geoid text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('state', 'county', 'place', 'cousub')),
  state_fips char(2),
  state_abbr char(2),
  name text NOT NULL,
  name_lsad text,
  name_key text NOT NULL,
  land_area bigint,
  geom geometry(MultiPolygon, 4326) NOT NULL,
  source text,
  PRIMARY KEY (kind, geoid)
);

CREATE INDEX IF NOT EXISTS idx_geo_boundaries_geom ON geo_boundaries USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_geo_boundaries_lookup ON geo_boundaries (kind, state_abbr, name_key);

COMMENT ON TABLE geo_boundaries IS 'US Census cartographic boundary polygons for service-area maps';
