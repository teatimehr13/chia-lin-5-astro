-- Empty site only. Run AFTER the schema-only EmDash setup, before any edits.
-- Existing site conversions and recovery use their own checks and snapshots.
CREATE TABLE IF NOT EXISTS chia_reference_write (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS cl_d1_product_code ON ec_products(lower(trim(code))) WHERE status='published' AND deleted_at IS NULL;
