-- 001_init.sql  Car Cleaning Business Management System
-- PostgreSQL 14+. Money = NUMERIC(12,2) INR. Timestamps = timestamptz (server clock).
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------- generic helpers ----------
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed (append-only table)', TG_OP, TG_TABLE_NAME;
END; $$ LANGUAGE plpgsql;

-- ---------- people ----------
CREATE TABLE employees (
  employee_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          TEXT NOT NULL,
  mobile_number TEXT NOT NULL UNIQUE CHECK (mobile_number ~ '^[0-9]{10}$'),
  password_hash TEXT NOT NULL,
  account_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE','INACTIVE')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE admin_users (
  admin_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          TEXT NOT NULL,
  mobile_number TEXT NOT NULL UNIQUE CHECK (mobile_number ~ '^[0-9]{10}$'),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'ADMIN' CHECK (role IN ('SUPER_ADMIN','ADMIN')),
  permissions   JSONB NOT NULL DEFAULT '{}'::jsonb,   -- e.g. {"payments":true,"reverse_payment":false}
  account_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE','INACTIVE')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Login sessions for both user kinds (refresh tokens stored hashed)
CREATE TABLE auth_sessions (
  session_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_kind     TEXT NOT NULL CHECK (user_kind IN ('EMPLOYEE','ADMIN')),
  user_id       BIGINT NOT NULL,
  refresh_hash  TEXT NOT NULL UNIQUE,
  device_info   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions(user_kind, user_id);

-- ---------- places & customers ----------
CREATE TABLE societies (
  society_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_name TEXT NOT NULL UNIQUE,
  address      TEXT,
  location     TEXT,
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE customers (
  customer_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL CHECK (mobile_number ~ '^[0-9]{10}$'),
  alternative_mobile_number TEXT CHECK (alternative_mobile_number ~ '^[0-9]{10}$'),
  society_id    BIGINT REFERENCES societies(society_id),   -- NULL = store-only customer
  building_number TEXT,
  flat_number   TEXT,
  address       TEXT,
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- one flat may hold several customers/records, so no uniqueness on flat; flat identity is (society,building,flat)
  CONSTRAINT flat_needs_society CHECK (flat_number IS NULL OR society_id IS NOT NULL)
);
CREATE INDEX customers_flat_idx   ON customers(society_id, building_number, flat_number);
CREATE INDEX customers_mobile_trgm ON customers USING gin (mobile_number gin_trgm_ops);
CREATE INDEX customers_alt_mobile_trgm ON customers USING gin (alternative_mobile_number gin_trgm_ops);
CREATE INDEX customers_name_trgm  ON customers USING gin (customer_name gin_trgm_ops);
CREATE INDEX customers_flat_trgm  ON customers USING gin (flat_number gin_trgm_ops);

CREATE TABLE vehicles (
  vehicle_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  registration_number TEXT NOT NULL,          -- normalized: upper-case, no spaces/hyphens (done in app + CHECK)
  make TEXT, model TEXT, vehicle_type TEXT,
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  CONSTRAINT reg_normalized CHECK (registration_number = upper(regexp_replace(registration_number,'[\s-]','','g')))
);
CREATE UNIQUE INDEX vehicles_reg_active_uq ON vehicles(registration_number) WHERE status = 'ACTIVE';
CREATE INDEX vehicles_customer_idx ON vehicles(customer_id);
CREATE INDEX vehicles_reg_trgm ON vehicles USING gin (registration_number gin_trgm_ops);

-- ---------- packages & subscriptions ----------
CREATE TABLE packages (
  package_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  package_name TEXT NOT NULL UNIQUE,
  monthly_price NUMERIC(12,2) NOT NULL CHECK (monthly_price >= 0),       -- default; per-customer override on subscription
  cleaning_frequency TEXT NOT NULL DEFAULT 'MON-SAT',
  complimentary_services INT NOT NULL DEFAULT 0 CHECK (complimentary_services >= 0), -- default allowance
  description  TEXT,
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE customer_subscriptions (
  subscription_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  package_id   BIGINT NOT NULL REFERENCES packages(package_id),
  negotiated_price NUMERIC(12,2) NOT NULL CHECK (negotiated_price >= 0),
  complimentary_allowance INT NOT NULL DEFAULT 0 CHECK (complimentary_allowance >= 0), -- per month, per customer
  start_date   DATE NOT NULL,
  end_date     DATE,
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','ENDED')),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX subs_customer_idx ON customer_subscriptions(customer_id, status);
-- at most one ACTIVE subscription per customer
CREATE UNIQUE INDEX subs_one_active_uq ON customer_subscriptions(customer_id) WHERE status = 'ACTIVE';

-- Store service catalogue (prices configurable, extensible)
CREATE TABLE store_service_types (
  service_type_code TEXT PRIMARY KEY,         -- REGULAR, DEEP, ...
  display_name TEXT NOT NULL,
  price        NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);

-- ---------- finance (append-only) ----------
CREATE TABLE billing_entries (
  billing_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  subscription_id BIGINT REFERENCES customer_subscriptions(subscription_id),
  entry_type   TEXT NOT NULL CHECK (entry_type IN ('OPENING_BALANCE','MONTHLY_PACKAGE','ADDITIONAL_SERVICE','COMPLIMENTARY_CREDIT')),
  billing_period_start DATE,
  billing_period_end   DATE,
  description  TEXT NOT NULL,
  amount       NUMERIC(12,2) NOT NULL,        -- positive = charge; negative only for COMPLIMENTARY_CREDIT / opening credit
  store_transaction_id BIGINT,                -- FK added below
  status       TEXT NOT NULL DEFAULT 'POSTED' CHECK (status = 'POSTED'),
  created_by_admin BIGINT REFERENCES admin_users(admin_id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX billing_customer_idx ON billing_entries(customer_id, created_at);
-- monthly billing job is idempotent per subscription+period
CREATE UNIQUE INDEX billing_monthly_uq ON billing_entries(subscription_id, billing_period_start)
  WHERE entry_type = 'MONTHLY_PACKAGE';
CREATE UNIQUE INDEX billing_opening_uq ON billing_entries(customer_id) WHERE entry_type = 'OPENING_BALANCE';
CREATE TRIGGER billing_no_update BEFORE UPDATE OR DELETE ON billing_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE payments (
  payment_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  amount       NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,                 -- may be back-dated
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('CASH','UPI','BANK_TRANSFER','OTHER')),
  transaction_reference TEXT,
  recorded_by  BIGINT NOT NULL REFERENCES admin_users(admin_id),
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_customer_idx ON payments(customer_id, payment_date);
CREATE TRIGGER payments_no_update BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Corrections & reversals. amount > 0 INCREASES what customer owes (e.g. reversing a payment); < 0 reduces it (discount/write-off).
CREATE TABLE payment_adjustments (
  adjustment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  reverses_payment_id BIGINT REFERENCES payments(payment_id),
  amount       NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
  reason       TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  created_by   BIGINT NOT NULL REFERENCES admin_users(admin_id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX adjustments_customer_idx ON payment_adjustments(customer_id);
-- a payment can be reversed at most once
CREATE UNIQUE INDEX adjustments_reverse_once_uq ON payment_adjustments(reverses_payment_id) WHERE reverses_payment_id IS NOT NULL;
CREATE TRIGGER adjustments_no_update BEFORE UPDATE OR DELETE ON payment_adjustments
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Outstanding = billing + adjustments - payments. Single source of truth for dashboards & reminders.
CREATE VIEW customer_balances AS
SELECT c.customer_id,
       COALESCE(b.total,0) AS total_billed,
       COALESCE(p.total,0) AS total_paid,
       COALESCE(a.total,0) AS total_adjustments,
       COALESCE(b.total,0) + COALESCE(a.total,0) - COALESCE(p.total,0) AS outstanding,
       p.last_payment_date
FROM customers c
LEFT JOIN (SELECT customer_id, SUM(amount) total FROM billing_entries GROUP BY customer_id) b USING (customer_id)
LEFT JOIN (SELECT customer_id, SUM(amount) total, MAX(payment_date) last_payment_date FROM payments GROUP BY customer_id) p USING (customer_id)
LEFT JOIN (SELECT customer_id, SUM(amount) total FROM payment_adjustments GROUP BY customer_id) a USING (customer_id);

-- ---------- services & photos ----------
CREATE TABLE service_records (
  service_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  vehicle_id   BIGINT NOT NULL REFERENCES vehicles(vehicle_id),
  employee_id  BIGINT NOT NULL REFERENCES employees(employee_id),
  society_id   BIGINT REFERENCES societies(society_id),
  service_timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),         -- SERVER time (authoritative)
  client_captured_at TIMESTAMPTZ,                               -- device time, informational only
  service_type TEXT NOT NULL DEFAULT 'DAILY_CLEANING',
  society_or_store TEXT NOT NULL DEFAULT 'SOCIETY' CHECK (society_or_store IN ('SOCIETY','STORE')),
  gps_latitude  NUMERIC(9,6), gps_longitude NUMERIC(9,6),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX service_vehicle_idx  ON service_records(vehicle_id, service_timestamp DESC);
CREATE INDEX service_customer_idx ON service_records(customer_id, service_timestamp DESC);
CREATE INDEX service_employee_idx ON service_records(employee_id, service_timestamp DESC);
CREATE INDEX service_date_idx     ON service_records(service_timestamp);
-- at most one DAILY_CLEANING per vehicle per IST day is enforced in the API (soft warning), not here.

CREATE TABLE service_photos (
  photo_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id   UUID NOT NULL REFERENCES service_records(service_id),
  storage_key  TEXT NOT NULL,
  thumbnail_storage_key TEXT,
  original_filename TEXT,
  uploaded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),              -- SERVER upload time, basis for retention
  deletion_due_at TIMESTAMPTZ NOT NULL,
  deletion_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (deletion_status IN ('ACTIVE','DELETED','FAILED')),
  deletion_attempts INT NOT NULL DEFAULT 0,
  deletion_error TEXT,
  deleted_at   TIMESTAMPTZ,
  retention_hold BOOLEAN NOT NULL DEFAULT false,
  hold_reason  TEXT,
  hold_set_by  BIGINT REFERENCES admin_users(admin_id),
  hold_set_at  TIMESTAMPTZ,
  file_size    BIGINT NOT NULL CHECK (file_size >= 0),
  CONSTRAINT hold_needs_reason CHECK (NOT retention_hold OR (hold_reason IS NOT NULL AND hold_set_by IS NOT NULL))
);
CREATE INDEX photos_service_idx ON service_photos(service_id);
CREATE INDEX photos_cleanup_idx ON service_photos(deletion_due_at)
  WHERE deletion_status IN ('ACTIVE','FAILED') AND retention_hold = false;

CREATE TABLE store_transactions (
  transaction_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  vehicle_id   BIGINT NOT NULL REFERENCES vehicles(vehicle_id),
  service_type_code TEXT NOT NULL REFERENCES store_service_types(service_type_code),
  actual_amount NUMERIC(12,2) NOT NULL CHECK (actual_amount >= 0),   -- price charged (0 when complimentary)
  complimentary_service_used BOOLEAN NOT NULL DEFAULT false,
  employee_id  BIGINT REFERENCES employees(employee_id),
  recorded_by_admin BIGINT REFERENCES admin_users(admin_id),
  transaction_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT complimentary_service_used OR actual_amount = 0)
);
CREATE INDEX store_tx_customer_idx ON store_transactions(customer_id, transaction_date);
ALTER TABLE billing_entries ADD CONSTRAINT billing_store_tx_fk
  FOREIGN KEY (store_transaction_id) REFERENCES store_transactions(transaction_id);

-- ---------- reminders ----------
CREATE TABLE reminder_templates (
  template_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  language     TEXT NOT NULL CHECK (language IN ('EN','HI','MR')),
  tone         TEXT NOT NULL CHECK (tone IN ('FORMAL','FRIENDLY','POLITE_FOLLOWUP','SHORT','MONTHLY_PACKAGE','PENDING_BALANCE','CONVERSATIONAL')),
  message      TEXT NOT NULL UNIQUE,
  active_status BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX templates_lang_idx ON reminder_templates(language) WHERE active_status;

CREATE TABLE reminder_settings (
  setting_id   SMALLINT PRIMARY KEY DEFAULT 1 CHECK (setting_id = 1),   -- single row
  enabled      BOOLEAN NOT NULL DEFAULT true,
  scheduled_time TIME NOT NULL DEFAULT '10:00',
  timezone     TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  default_frequency TEXT NOT NULL DEFAULT 'DAILY',
  business_name TEXT NOT NULL DEFAULT 'Car Cleaning Service',
  min_outstanding NUMERIC(12,2) NOT NULL DEFAULT 1
);
INSERT INTO reminder_settings DEFAULT VALUES;

CREATE TABLE customer_reminder_preferences (
  customer_id  BIGINT PRIMARY KEY REFERENCES customers(customer_id),
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT true,
  reminder_enabled BOOLEAN NOT NULL DEFAULT true,
  preferred_language TEXT NOT NULL DEFAULT 'EN' CHECK (preferred_language IN ('EN','HI','MR')),
  paused_until DATE
);

CREATE TABLE whatsapp_reminder_logs (
  reminder_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(customer_id),
  template_id  BIGINT REFERENCES reminder_templates(template_id),
  queue_date   DATE NOT NULL,
  outstanding_amount NUMERIC(12,2) NOT NULL,
  message_text TEXT,                         -- final text (after admin edit)
  scheduled_at TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','CLAIMED','OPENED','SENT','SKIPPED','FAILED')),
  claimed_by   BIGINT REFERENCES admin_users(admin_id),
  claimed_at   TIMESTAMPTZ,
  opened_at    TIMESTAMPTZ,
  admin_confirmed_sent_at TIMESTAMPTZ,
  processed_by BIGINT REFERENCES admin_users(admin_id),
  UNIQUE (customer_id, queue_date)           -- one reminder per customer per day => queue generation is idempotent
);
CREATE INDEX reminders_queue_idx ON whatsapp_reminder_logs(queue_date, status);

-- ---------- customer website access ----------
CREATE TABLE customer_otps (
  otp_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mobile_number TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  attempts     INT NOT NULL DEFAULT 0,
  consumed_at  TIMESTAMPTZ
);
CREATE INDEX otps_mobile_idx ON customer_otps(mobile_number, created_at DESC);

-- ---------- operations ----------
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE job_runs (
  run_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_name TEXT NOT NULL,                    -- 'PHOTO_CLEANUP','REMINDER_QUEUE','MONTHLY_BILLING','BACKUP'
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','OK','PARTIAL','FAILED')),
  processed_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  details JSONB
);
CREATE INDEX job_runs_idx ON job_runs(job_name, started_at DESC);

CREATE TABLE import_batches (
  batch_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id BIGINT NOT NULL REFERENCES admin_users(admin_id),
  filename TEXT, status TEXT NOT NULL DEFAULT 'PREVIEW' CHECK (status IN ('PREVIEW','COMMITTED','CANCELLED')),
  summary JSONB, rows JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  audit_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id   BIGINT REFERENCES admin_users(admin_id),
  action     TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id  TEXT,
  previous_value JSONB,
  new_value  JSONB,
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_record_idx ON audit_logs(record_type, record_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------- seed: configuration only (no mock business data) ----------
INSERT INTO packages(package_name, monthly_price, complimentary_services, description) VALUES
  ('Basic', 1200, 1, 'Mon-Sat cleaning'),
  ('Premium', 1500, 4, 'Mon-Sat cleaning');
INSERT INTO store_service_types(service_type_code, display_name, price) VALUES
  ('REGULAR','Regular cleaning',300), ('DEEP','Deep cleaning',400);
INSERT INTO app_settings(key, value) VALUES
  ('photo_retention_days','30'), ('photo_cleanup_time','"02:00"'), ('timezone','"Asia/Kolkata"');

COMMIT;
