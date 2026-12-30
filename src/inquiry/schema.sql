-- Local catalogues and D1 use the same migration. Never run DDL on public requests.
CREATE TABLE IF NOT EXISTS chia_inquiry_limit (
  bucket TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chia_inquiry_limit_expires ON chia_inquiry_limit(expires);
CREATE TABLE IF NOT EXISTS chia_inquiry (
  fingerprint TEXT PRIMARY KEY,
  receipt TEXT NOT NULL,
  expires INTEGER NOT NULL,
  lease INTEGER NOT NULL,
  email TEXT NOT NULL DEFAULT 'pending',
  line TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS chia_inquiry_expires ON chia_inquiry(expires);
