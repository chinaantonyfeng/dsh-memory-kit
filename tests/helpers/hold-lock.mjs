import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const [dbPath, msText] = process.argv.slice(2)
fs.mkdirSync(path.dirname(dbPath), { recursive: true })
const db = new DatabaseSync(dbPath)
try {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL DEFAULT 'default', kind TEXT NOT NULL DEFAULT 'note',
      title TEXT NOT NULL, body TEXT NOT NULL, tags TEXT, status TEXT NOT NULL DEFAULT 'active', superseded_by INTEGER,
      verified_at TEXT, session_tag TEXT, embedding TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)
  `)
  db.exec('BEGIN IMMEDIATE')
  console.log('LOCKED')
  await new Promise((resolve) => setTimeout(resolve, Number(msText) || 900))
  db.exec('COMMIT')
} finally {
  db.close()
}
