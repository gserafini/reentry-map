-- B129: admins could not apply or reject any listing report. The review query writes
-- resource_updates.admin_notes (the reason shown in the review dialog), but the column was never
-- created in this database (the Supabase-era migration added it elsewhere), so every review failed
-- with 'column "admin_notes" of relation "resource_updates" does not exist'. Found by journey J14.

BEGIN;

ALTER TABLE resource_updates ADD COLUMN IF NOT EXISTS admin_notes TEXT;

COMMIT;
