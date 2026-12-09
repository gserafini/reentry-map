-- B119: a confidential listing never stores a location, so no page, map payload, export or
-- structured data can reveal one. Importers geocoded "Confidential location in <city>" to the
-- city's point; the two such records (Dorothy Day House, Oakland; Sunrise Village Shelter, Fremont)
-- held only those city points, recorded on B119 before this migration ran.

BEGIN;

CREATE OR REPLACE FUNCTION resources_confidential_no_location() RETURNS trigger AS $$
BEGIN
  IF NEW.address_type = 'confidential' THEN
    NEW.latitude := NULL;
    NEW.longitude := NULL;
    NEW.formatted_address := NULL;
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS resources_confidential_no_location ON resources;
CREATE TRIGGER resources_confidential_no_location
  BEFORE INSERT OR UPDATE ON resources
  FOR EACH ROW EXECUTE FUNCTION resources_confidential_no_location();

-- Existing rows: the trigger clears the location on this update.
UPDATE resources
   SET latitude = NULL
 WHERE address_type = 'confidential'
   AND (latitude IS NOT NULL OR longitude IS NOT NULL OR formatted_address IS NOT NULL);

COMMIT;
