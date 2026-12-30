// Isolated, stopped lab only. Match the schema widget key registered by editor.mjs.
// The same metadata can be set with the schema fields PUT API on a running lab.
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { databaseFile } from './d1-install.mjs'

export function installUI(project) {
  const db = new DatabaseSync(databaseFile(project))
  try {
    const result = db.prepare(`UPDATE _emdash_fields SET widget=?
      WHERE collection_id=(SELECT id FROM _emdash_collections WHERE slug='news')
      AND slug='topic_key' AND type='string' AND (widget IS NULL OR widget=?)`)
    const widget = 'chia-lin-product-editor:topic'
    assert.equal(result.run(widget, widget).changes, 1, 'Unexpected news.topic_key schema')
  } finally { db.close() }
}
