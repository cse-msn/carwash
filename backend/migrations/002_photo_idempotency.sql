-- 002: idempotent photo uploads (retries must not create duplicates)
ALTER TABLE service_photos ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX service_photos_idem_uq ON service_photos(service_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
