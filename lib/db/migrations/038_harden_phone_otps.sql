-- B097/B103 (Securanix, 2026-12-09): phone codes are stored only as a keyed hash
-- (lib/auth/otp.ts), each code allows OTP_MAX_ATTEMPTS wrong guesses, and sending a
-- new code expires older ones. Plaintext codes from before this change are removed.

ALTER TABLE phone_otps ADD COLUMN IF NOT EXISTS code_hash text;
ALTER TABLE phone_otps ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE phone_otps ALTER COLUMN code DROP NOT NULL;

DELETE FROM phone_otps WHERE code_hash IS NULL;

CREATE INDEX IF NOT EXISTS idx_phone_otps_created_at ON phone_otps (created_at);
