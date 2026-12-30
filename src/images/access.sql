-- Optional accelerator for the common case. It contains no independent access state.
CREATE INDEX IF NOT EXISTS cl_public_photo ON ec_products(json_extract(photo,'$.id'))
WHERE status='published' AND deleted_at IS NULL AND locale='zh-TW' AND live_revision_id IS NOT NULL;
