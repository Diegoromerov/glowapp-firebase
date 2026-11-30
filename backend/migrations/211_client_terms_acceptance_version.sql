-- Persist client terms acceptance and policy version alongside the account.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS terminos_accepted_at TIMESTAMPTZ;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS terminos_ip VARCHAR(45);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS terminos_version VARCHAR(40);

CREATE TABLE IF NOT EXISTS user_consents (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  consent_type VARCHAR(100) NOT NULL,
  granted BOOLEAN NOT NULL,
  granted_at TIMESTAMP DEFAULT NOW()
);
