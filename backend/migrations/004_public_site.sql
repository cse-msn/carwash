-- Phase 7: customer website. Login-attempt throttling + business settings.
BEGIN;
CREATE TABLE public_login_attempts (
  attempt_key  TEXT PRIMARY KEY,               -- sha256 of normalized mobile (no raw numbers stored)
  fail_count   INT NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);
INSERT INTO app_settings(key, value) VALUES ('business_whatsapp', '"918669068878"') ON CONFLICT DO NOTHING;
UPDATE reminder_settings SET business_name = 'Pune Car Wash' WHERE business_name = 'Car Cleaning Service';
COMMIT;
