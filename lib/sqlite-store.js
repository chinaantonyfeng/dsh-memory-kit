/**
 * SQLite adapter — the zero-config default.
 *
 * Design for lock safety (single DSH profile owns its file):
 *   • one connection per plugin runtime;
 *   • every write runs through one async queue, and only opens a short
 *     BEGIN IMMEDIATE transaction after embeddings were computed outside;
 *   • WAL + synchronous=NORMAL + busy_timeout, plus bounded retry on
 *     SQLITE_BUSY / SQLITE_LOCKED for the case of a second process (graph,
 *     tests, backup) touching the same file.
 * No native addon: uses Node's built-in node:sqlite.
 */

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  contentHash, isBusyError, nowIso, parseEmbedding, sleep,
} from './util.js'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL DEFAULT 'default',
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  superseded_by INTEGER,
  verified_at TEXT,
  session_tag TEXT,
  embedding TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_kind ON memory_entries(project, kind);
CREATE INDEX IF NOT EXISTS idx_updated ON memory_entries(updated_at);
CREATE INDEX IF NOT EXISTS idx_status_updated ON memory_entries(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_kind_updated ON memory_entries(kind, updated_at);
CREATE TABLE IF NOT EXISTS memory_kit_meta (
  k TEXT PRIMARY KEY,
  v TEXT
);
`

export class SqliteStore {
  constructor(config, { readOnly = false } = {}) {
    this.kind = 'sqlite'
    this.config = config
    this.path = path.resolve(config.sqlite.path)
    this.readOnly = readOnly
    this.busyTimeoutMs = Number(config.sqlite.busyTimeoutMs) || 5000
    this.retryBudgetMs = Number(config.sqlite.retryBudgetMs) || 15000
    this.db = undefined
    this._queue = Promise.resolve()
    this._initPromise = undefined
  }

  async init() {
    if (!this._initPromise) {
      this._initPromise = this._exclusive(() => this._retryAsync(() => this._initSync()))
    }
    return this._initPromise
  }

  _initSync() {
    if (this.db) return
    if (this.readOnly) {
      if (!fs.existsSync(this.path)) throw new Error(`memory-kit: SQLite file not found: ${this.path}`)
    } else {
      fs.mkdirSync(path.dirname(this.path), { recursive: true, mode: 0o700 })
    }
    const db = new DatabaseSync(this.path, { readOnly: this.readOnly })
    try {
      db.exec(`PRAGMA busy_timeout = ${Math.round(this.busyTimeoutMs)}`)
      if (!this.readOnly) {
        db.exec('PRAGMA journal_mode = WAL')
        db.exec('PRAGMA synchronous = NORMAL')
        db.exec(SCHEMA)
      } else {
        const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='memory_entries'").get()
        if (!table) throw new Error(`memory-kit: ${this.path} has no memory_entries table`)
      }
      this.db = db
    } catch (error) {
      try { db.close() } catch { /* ignore */ }
      throw error
    }
  }

  _exclusive(task) {
    const result = this._queue.then(task)
    this._queue = result.then(() => undefined, () => undefined)
    return result
  }

  async _retryAsync(task) {
    const deadline = Date.now() + this.retryBudgetMs
    let attempt = 0
    for (;;) {
      try {
        return task()
      } catch (error) {
        if (!isBusyError(error) || Date.now() >= deadline) {
          if (isBusyError(error)) {
            throw new Error('memory-kit: SQLite is busy (another process holds the write lock). Close the other writer or retry shortly.')
          }
          throw error
        }
        const wait = Math.min(400, 20 * 2 ** attempt) + Math.floor(Math.random() * 20)
        attempt += 1
        await sleep(wait)
      }
    }
  }

  _txSync(fn) {
    const db = this.db
    if (!db) throw new Error('memory-kit: SQLite store is not initialized')
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn(db)
      db.exec('COMMIT')
      return result
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* transaction may already be gone */ }
      throw error
    }
  }

  _row(raw) {
    if (!raw) return null
    return {
      id: Number(raw.id),
      project: String(raw.project),
      kind: String(raw.kind),
      title: String(raw.title),
      body: String(raw.body),
      tags: raw.tags === null || raw.tags === undefined ? null : String(raw.tags),
      status: String(raw.status),
      superseded_by: raw.superseded_by === null || raw.superseded_by === undefined ? null : Number(raw.superseded_by),
      verified_at: raw.verified_at ?? null,
      session_tag: raw.session_tag ?? null,
      embedding: parseEmbedding(raw.embedding),
      created_at: raw.created_at,
      updated_at: raw.updated_at,
    }
  }

  _insertSync(db, entry) {
    const embedding = Array.isArray(entry.embedding) ? JSON.stringify(entry.embedding) : null
    if (entry.id) {
      const result = db.prepare(`
        INSERT INTO memory_entries
          (id, project, kind, title, body, tags, status, superseded_by, verified_at, session_tag, embedding, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        Number(entry.id), entry.project, entry.kind, entry.title, entry.body, entry.tags ?? null,
        entry.status ?? 'active', entry.superseded_by ?? null, entry.verified_at ?? null,
        entry.session_tag ?? null, embedding, entry.created_at, entry.updated_at,
      )
      return Number(result.lastInsertRowid ?? entry.id)
    }
    const result = db.prepare(`
      INSERT INTO memory_entries
        (project, kind, title, body, tags, status, superseded_by, verified_at, session_tag, embedding, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      entry.project, entry.kind, entry.title, entry.body, entry.tags ?? null,
      entry.status ?? 'active', entry.superseded_by ?? null, entry.verified_at ?? null,
      entry.session_tag ?? null, embedding, entry.created_at, entry.updated_at,
    )
    return Number(result.lastInsertRowid)
  }

  _updateSync(db, id, entry) {
    const embedding = Array.isArray(entry.embedding) ? JSON.stringify(entry.embedding) : null
    return db.prepare(`
      UPDATE memory_entries
         SET project=?, kind=?, title=?, body=?, tags=?, status=?, superseded_by=?,
             verified_at=?, session_tag=?, embedding=?, created_at=?, updated_at=?
       WHERE id=?
    `).run(
      entry.project, entry.kind, entry.title, entry.body, entry.tags ?? null,
      entry.status ?? 'active', entry.superseded_by ?? null, entry.verified_at ?? null,
      entry.session_tag ?? null, embedding, entry.created_at ?? nowIso(), entry.updated_at ?? nowIso(), id,
    ).changes
  }

  async writeEntry(entry, { replacedIds = [] } = {}) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => this._txSync((db) => {
      let id = Number(entry.id) || 0
      let inserted = false
      if (id) {
        const changes = this._updateSync(db, id, entry)
        if (!changes) throw new Error(`no memory entry #${id}`)
      } else {
        id = this._insertSync(db, entry)
        inserted = true
      }
      let sealed = 0
      if (replacedIds.length) {
        const statement = db.prepare("UPDATE memory_entries SET status='superseded', superseded_by=? WHERE id=? AND id<>?")
        for (const oldId of replacedIds) sealed += Number(statement.run(id, oldId, id).changes)
      }
      return { id, inserted, sealed }
    })))
  }

  async getEntry(id) {
    await this.init()
    return this._retryAsync(() => {
      const row = this.db.prepare('SELECT * FROM memory_entries WHERE id = ?').get(Number(id))
      return this._row(row)
    })
  }

  async listEntries() {
    await this.init()
    return this._retryAsync(() => this.db.prepare('SELECT * FROM memory_entries ORDER BY id').all().map((row) => this._row(row)))
  }

  async searchTextCandidates({ project, kind, tokens }) {
    await this.init()
    if (!tokens?.length) return []
    return this._retryAsync(() => {
      const where = ["status = 'active'"]
      const args = []
      if (project) { where.push('project = ?'); args.push(project) }
      if (kind) { where.push('kind = ?'); args.push(kind) }
      const ors = []
      for (const token of tokens) {
        const like = `%${String(token).replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_')}%`
        ors.push("title LIKE ? ESCAPE '!'", "body LIKE ? ESCAPE '!'", "tags LIKE ? ESCAPE '!'")
        args.push(like, like, like)
      }
      where.push(`(${ors.join(' OR ')})`)
      const sql = `SELECT * FROM memory_entries WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 800`
      return this.db.prepare(sql).all(...args).map((row) => this._row(row))
    })
  }

  async seal(ids, mode, reason) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => this._txSync((db) => {
      const select = db.prepare('SELECT id, tags FROM memory_entries WHERE id = ?')
      const update = db.prepare('UPDATE memory_entries SET status = ?, tags = ? WHERE id = ?')
      const tagsOf = (raw, id, newStatus) => {
        let tags = raw ? raw.tags : null
        if (reason) tags = [tags, `sealed:${reason}`].filter(Boolean).join(',')
        return tags
      }
      let changed = 0
      for (const id of ids) {
        const raw = select.get(id)
        if (!raw) continue
        changed += Number(update.run(mode, tagsOf(raw, id, mode), id).changes)
      }
      return changed
    })))
  }

  async verify(ids) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => {
      const now = nowIso()
      const statement = this.db.prepare('UPDATE memory_entries SET verified_at = ? WHERE id = ?')
      let changed = 0
      this._txSync((db) => {
        for (const id of ids) changed += Number(statement.run(now, id).changes)
      })
      return changed
    }))
  }

  async updateEmbedding(id, vector) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => this._txSync((db) => {
      const result = db.prepare('UPDATE memory_entries SET embedding = ? WHERE id = ?')
        .run(Array.isArray(vector) ? JSON.stringify(vector) : null, Number(id))
      return Number(result.changes)
    })))
  }

  async ensureEmbeddingSupport(_dim) { /* SQLite stores embeddings as JSON text; no schema change */ }

  async getMeta(key) {
    await this.init()
    return this._retryAsync(() => {
      const row = this.db.prepare('SELECT v FROM memory_kit_meta WHERE k = ?').get(key)
      return row?.v ?? null
    })
  }

  async setMeta(key, value) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => this._txSync((db) => {
      db.prepare('INSERT INTO memory_kit_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
        .run(key, value === null || value === undefined ? null : String(value))
    })))
  }

  async importEntries(rows, { conflictPolicy = 'skip' } = {}) {
    await this.init()
    return this._exclusive(() => this._retryAsync(() => this._txSync((db) => {
      const select = db.prepare('SELECT * FROM memory_entries WHERE id = ?')
      let inserted = 0
      let updated = 0
      let identical = 0
      const conflicts = []
      for (const row of rows) {
        const existing = this._row(select.get(Number(row.id)))
        if (!existing) {
          this._insertSync(db, row)
          inserted += 1
          continue
        }
        if (contentHash(existing) === contentHash(row)) {
          identical += 1
          continue
        }
        if (conflictPolicy === 'error') {
          const error = new Error(`memory-kit: target entry #${row.id} already exists with different content`)
          error.code = 'MEMORY_KIT_CONFLICT'
          error.conflicts = [row.id]
          throw error
        }
        if (conflictPolicy === 'update') {
          this._updateSync(db, row.id, row)
          updated += 1
        } else {
          conflicts.push(row.id)
        }
      }
      return { inserted, updated, identical, conflicts }
    })))
  }

  async close() {
    await this._queue.catch(() => {})
    const db = this.db
    this.db = undefined
    this._initPromise = undefined
    if (db) {
      try { db.close() } catch { /* already closed */ }
    }
  }
}
