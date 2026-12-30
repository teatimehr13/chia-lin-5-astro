import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { databaseFile } from './d1-install.mjs'

export const schema = readFileSync(new URL('../src/inquiry/schema.sql',import.meta.url),'utf8')
export function installInquiry(project) {
  const db = new DatabaseSync(databaseFile(project))
  try {
    db.exec('BEGIN EXCLUSIVE')
    db.exec(schema)
    db.exec('COMMIT')
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.close()
  }
}
