/**
 * MariaDB adapter — formal, recommended backend for users who already run a
 * database. Text mode works without any VECTOR column; vector search is an
 * optional enhancement that needs MariaDB >= 11.8 LTS.
 *
 * The table shape intentionally mirrors the long-lived `memory_entries` table
 * used by the project this kit came from, so existing data is easy to adopt.
 */

import { contentHash, nowIso, parseEmbedding, toIso, toSqlDate } from './util.js'
import { MARIADB_INSTALL_HINT, resolveSecret } from './config.js'

const COLUMNS = 'id, project, kind, title, body, tags, status, superseded_by, verified_at, session_tag, created_at, updated_at'
const INSERT_COLUMNS = 'project, kind, title, body, tags, status, superseded_by, verified_at, session_tag, created_at, updated_at'

export function versionAtLeast(version, major, minor) {
  const match = /^(\d+)\.(\d+)/.exec(String(version ?? ''))
  if (!match) return false
  const a = Number(match[1])
  const b = Number(match[2])
  return a > major || (a === major && b >= minor)
}

export class MariaDbStore {
  constructor(config) {
    this.kind = 'mariadb'
    this.config = config
    this.pool = undefined
    this.info = undefined
    this._initPromise = undefined
  }

  async _ensurePool() {
    if (this.pool) return this.pool
    const cfg = this.config.mariadb ?? {}
    if (!cfg.host?.trim() || !cfg.user?.trim() || !cfg.database?.trim()) {
      throw new Error(`memory-kit: MariaDB 尚未配置（缺少 mariadb.host / user / database）。${MARIADB_INSTALL_HINT}`)
    }
    let mysql
    try {
      mysql = (await import('mysql2/promise')).default
    } catch {
      throw new Error('memory-kit: the MariaDB driver "mysql2" is not installed (run npm install in the plugin directory)')
    }
    const password = resolveSecret({
      envName: cfg.passwordEnv,
      file: cfg.passwordFile || undefined,
      fileKey: cfg.passwordEnv || 'password',
      label: 'MariaDB password',
    })
    this.pool = mysql.createPool({
      host: cfg.host.trim(),
      port: Number(cfg.port) || 3306,
      user: cfg.user.trim(),
      password,
      database: cfg.database.trim(),
      charset: 'utf8mb4',
      waitForConnections: true,
      connectionLimit: 4,
      connectTimeout: Number(cfg.connectTimeoutMs) || 10000,
      timezone: 'Z',
      supportBigNumbers: true,
      bigNumberStrings: false,
      enableKeepAlive: true,
    })
    return this.pool
  }

  async _query(sql, args = [], conn = undefined) {
    const target = conn ?? await this._ensurePool()
    const timeout = Number(this.config.mariadb.queryTimeoutMs) || 20000
    const [rows] = await target.query({ sql, timeout }, args)
    return rows
  }

  async _tx(fn) {
    const pool = await this._ensurePool()
    const conn = await pool.getConnection()
    try {
      await conn.beginTransaction()
      const result = await fn(conn)
      await conn.commit()
      return result
    } catch (error) {
      try { await conn.rollback() } catch { /* ignore */ }
      throw error
    } finally {
      conn.release()
    }
  }

  /** Read-only inspection; creates nothing. */
  async probe() {
    const pool = await this._ensurePool()
    let basic
    try {
      const rows = await this._query(
        'SELECT VERSION() AS version, @@character_set_database AS charset, @@collation_database AS collation',
        [], pool,
      )
      basic = rows[0]
    } catch (error) {
      const message = String(error?.message ?? '')
      if (error?.code === 'ER_BAD_DB_ERROR') {
        throw new Error(`memory-kit: MariaDB database "${this.config.mariadb.database}" does not exist; create an empty utf8mb4 database first (CREATE DATABASE ... CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci)`)
      }
      throw new Error(`memory-kit: cannot connect to MariaDB at ${this.config.mariadb.host}:${this.config.mariadb.port}: ${message}`)
    }
    if (!String(basic.charset ?? '').toLowerCase().startsWith('utf8mb4')) {
      throw new Error(`memory-kit: MariaDB database must use utf8mb4 (currently ${basic.charset}); create a utf8mb4 database for the kit`)
    }
    const [tables] = await pool.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('memory_entries','memory_kit_meta','memory_projects')",
    )
    const names = new Set(tables.map((row) => row.name))
    let entriesCount = 0
    let hasEmbedding = false
    let vectorDim = null
    let entriesColumns = []
    if (names.has('memory_entries')) {
      const countRows = await this._query('SELECT COUNT(*) AS n FROM memory_entries', [], pool)
      entriesCount = Number(countRows[0].n)
      const cols = await this._query('SHOW COLUMNS FROM memory_entries', [], pool)
      entriesColumns = cols.map((col) => ({ name: col.Field, type: String(col.Type ?? '').toLowerCase() }))
      const emb = entriesColumns.find((col) => col.name === 'embedding')
      if (emb) {
        const match = /^vector\((\d+)\)$/.exec(emb.type)
        if (match) { hasEmbedding = true; vectorDim = Number(match[1]) }
        else throw new Error(`memory-kit: memory_entries.embedding exists but is "${emb.type}", expected MariaDB VECTOR(dim) or absent`)
      }
      const required = ['id', 'project', 'kind', 'title', 'body', 'tags', 'status', 'superseded_by', 'verified_at', 'session_tag', 'created_at', 'updated_at']
      const missing = required.filter((name) => !entriesColumns.some((col) => col.name === name))
      if (missing.length) throw new Error(`memory-kit: existing memory_entries table is missing columns: ${missing.join(', ')}`)
    }
    const supportsVector = versionAtLeast(basic.version, 11, 8)
    this.info = {
      version: String(basic.version),
      charset: String(basic.charset),
      collation: String(basic.collation),
      supportsVector,
      hasEntriesTable: names.has('memory_entries'),
      hasMetaTable: names.has('memory_kit_meta'),
      hasProjectsTable: names.has('memory_projects'),
      entriesCount,
      hasEmbedding,
      vectorDim,
    }
    return this.info
  }

  async init({ vectorDim = null } = {}) {
    if (!this._initPromise) {
      this._initPromise = (async () => {
        const info = await this.probe()
        if (!info.hasEntriesTable) {
          const dim = Number.isInteger(Number(vectorDim)) && Number(vectorDim) > 0 ? Number(vectorDim) : null
          if (dim && !info.supportsVector) {
            throw new Error(`memory-kit: copying vectors requires MariaDB >= 11.8 LTS (server is ${info.version}); migrate text first or disable embeddings`)
          }
          const embeddingCol = dim ? `,\n  embedding VECTOR(${dim}) NULL` : ''
          await this._query(`
            CREATE TABLE memory_entries (
              id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              project VARCHAR(64) NOT NULL,
              kind VARCHAR(24) NOT NULL,
              title VARCHAR(200) NOT NULL,
              body MEDIUMTEXT NOT NULL,
              tags VARCHAR(255) NULL,
              status VARCHAR(16) NOT NULL DEFAULT 'active',
              superseded_by BIGINT UNSIGNED NULL,
              verified_at DATETIME(3) NULL,
              session_tag VARCHAR(16) NULL${embeddingCol},
              created_at DATETIME(3) NOT NULL,
              updated_at DATETIME(3) NOT NULL,
              PRIMARY KEY (id),
              KEY idx_project_kind (project, kind),
              KEY idx_updated (updated_at),
              KEY idx_status_updated (status, updated_at),
              KEY idx_kind_updated (kind, updated_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
          `)
        }
        if (!info.hasMetaTable) {
          await this._query(`
            CREATE TABLE IF NOT EXISTS memory_kit_meta (
              k VARCHAR(64) NOT NULL PRIMARY KEY,
              v LONGTEXT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
          `)
        }
        if (!info.hasProjectsTable) {
          await this._query(`
            CREATE TABLE IF NOT EXISTS memory_projects (
              project_key VARCHAR(64) NOT NULL,
              name VARCHAR(200) NOT NULL,
              description TEXT NULL,
              category VARCHAR(64) NULL,
              tags VARCHAR(255) NULL,
              status VARCHAR(16) NOT NULL DEFAULT 'active',
              workspace_path VARCHAR(512) NULL,
              ledger_dir VARCHAR(512) NULL,
              created_at DATETIME(3) NOT NULL,
              updated_at DATETIME(3) NOT NULL,
              PRIMARY KEY (project_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
          `)
        }
        // Register every project that already owns memories (idempotent backfill).
        await this._query(`
          INSERT IGNORE INTO memory_projects (project_key, name, status, created_at, updated_at)
          SELECT DISTINCT project, project, 'active', NOW(3), NOW(3) FROM memory_entries
          WHERE project IS NOT NULL AND project <> ''
        `)
        await this.probe()
        const dim = Number.isInteger(Number(vectorDim)) && Number(vectorDim) > 0 ? Number(vectorDim) : null
        if (dim) await this.ensureEmbeddingSupport(dim)
        return this.info
      })()
    }
    return this._initPromise
  }

  async ensureEmbeddingSupport(dim) {
    const n = Number(dim)
    if (!Number.isInteger(n) || n <= 0) throw new Error('memory-kit: invalid embedding dimension')
    await this._ensurePool()
    if (!this.info) await this.probe()
    if (this.info.hasEmbedding) {
      if (this.info.vectorDim !== n) {
        throw new Error(`memory-kit: memory_entries.embedding is VECTOR(${this.info.vectorDim}), but the vectors are ${n}-dimensional; use a fresh database or the same embedding model/dimension`)
      }
      return
    }
    if (!this.info.supportsVector) {
      throw new Error(`memory-kit: storing vectors needs MariaDB >= 11.8 LTS (server is ${this.info.version}); text-only mode still works`)
    }
    await this._query(`ALTER TABLE memory_entries ADD COLUMN embedding VECTOR(${n}) NULL`)
    await this.probe()
  }

  _selectColumns() {
    return `${COLUMNS}, ${this.info?.hasEmbedding ? 'VEC_ToText(embedding) AS embedding' : 'NULL AS embedding'}`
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
      verified_at: raw.verified_at ? toIso(raw.verified_at) : null,
      session_tag: raw.session_tag ?? null,
      embedding: parseEmbedding(raw.embedding),
      created_at: toIso(raw.created_at),
      updated_at: toIso(raw.updated_at),
    }
  }

  _embeddingClause(entry) {
    if (!this.info?.hasEmbedding || !Array.isArray(entry.embedding)) return { sql: 'NULL', args: [] }
    return { sql: 'VEC_FromText(?)', args: [JSON.stringify(entry.embedding)] }
  }

  async _insert(conn, entry) {
    const emb = this._embeddingClause(entry)
    const cols = ['project', 'kind', 'title', 'body', 'tags', 'status', 'superseded_by', 'verified_at', 'session_tag', 'created_at', 'updated_at']
    const vals = [
      entry.project, entry.kind, entry.title, entry.body, entry.tags ?? null,
      entry.status ?? 'active', entry.superseded_by ?? null,
      toSqlDate(entry.verified_at), entry.session_tag ?? null,
      toSqlDate(entry.created_at), toSqlDate(entry.updated_at),
    ]
    const placeholders = ['?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?']
    if (this.info?.hasEmbedding) {
      cols.push('embedding')
      placeholders.push(emb.sql)
      vals.push(...emb.args)
    }
    if (entry.id) {
      cols.unshift('id')
      placeholders.unshift('?')
      vals.unshift(Number(entry.id))
    }
    const rows = await this._query(`INSERT INTO memory_entries (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`, vals, conn)
    return Number(rows.insertId ?? entry.id)
  }

  async _update(conn, id, entry) {
    const exists = await this._query('SELECT id FROM memory_entries WHERE id = ?', [id], conn)
    if (!exists.length) throw new Error(`no memory entry #${id}`)
    const emb = this._embeddingClause(entry)
    const sets = [
      'project=?', 'kind=?', 'title=?', 'body=?', 'tags=?', 'status=?', 'superseded_by=?',
      'verified_at=?', 'session_tag=?', 'created_at=?', 'updated_at=?',
    ]
    const vals = [
      entry.project, entry.kind, entry.title, entry.body, entry.tags ?? null,
      entry.status ?? 'active', entry.superseded_by ?? null,
      toSqlDate(entry.verified_at), entry.session_tag ?? null, toSqlDate(entry.created_at || nowIso()), toSqlDate(entry.updated_at || nowIso()),
    ]
    if (this.info?.hasEmbedding) {
      sets.push('embedding=' + emb.sql)
      vals.push(...emb.args)
    }
    vals.push(id)
    await this._query(`UPDATE memory_entries SET ${sets.join(', ')} WHERE id=?`, vals, conn)
  }

  async writeEntry(entry, { replacedIds = [] } = {}) {
    await this.init()
    return this._tx(async (conn) => {
      let id = Number(entry.id) || 0
      let inserted = false
      if (id) {
        await this._update(conn, id, entry)
      } else {
        id = await this._insert(conn, entry)
        inserted = true
      }
      let sealed = 0
      if (replacedIds.length) {
        for (const oldId of replacedIds) {
          const result = await this._query(
            "UPDATE memory_entries SET status='superseded', superseded_by=? WHERE id=? AND id<>?",
            [id, oldId, id], conn,
          )
          sealed += Number(result.affectedRows ?? 0)
        }
      }
      if (entry.project) {
        // Every written memory auto-registers its project in the registry (keeps name = key on first sight).
        await this._query(
          "INSERT INTO memory_projects (project_key, name, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?) ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)",
          [entry.project, entry.project, toSqlDate(entry.created_at || nowIso()), toSqlDate(entry.updated_at || nowIso())],
          conn,
        )
      }
      return { id, inserted, sealed }
    })
  }

  async getEntry(id) {
    await this.init()
    const rows = await this._query(`SELECT ${this._selectColumns()} FROM memory_entries WHERE id = ?`, [Number(id)])
    return rows.length ? this._row(rows[0]) : null
  }

  async listEntries() {
    await this.init()
    const rows = await this._query(`SELECT ${this._selectColumns()} FROM memory_entries ORDER BY id`)
    return rows.map((row) => this._row(row))
  }

  async searchTextCandidates({ project, kind, tokens }) {
    await this.init()
    if (!tokens?.length) return []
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
    const rows = await this._query(
      `SELECT ${this._selectColumns()} FROM memory_entries WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 800`,
      args,
    )
    return rows.map((row) => this._row(row))
  }

  async seal(ids, mode, reason) {
    await this.init()
    return this._tx(async (conn) => {
      let changed = 0
      for (const id of ids) {
        const rows = await this._query('SELECT id, tags FROM memory_entries WHERE id = ?', [id], conn)
        if (!rows.length) continue
        let tags = rows[0].tags
        if (reason) tags = [tags, `sealed:${reason}`].filter(Boolean).join(',')
        const result = await this._query('UPDATE memory_entries SET status = ?, tags = ? WHERE id = ?', [mode, tags, id], conn)
        changed += Number(result.affectedRows ?? 0)
      }
      return changed
    })
  }

  async verify(ids) {
    await this.init()
    return this._tx(async (conn) => {
      const now = toSqlDate(nowIso())
      let changed = 0
      for (const id of ids) {
        const result = await this._query('UPDATE memory_entries SET verified_at = ? WHERE id = ?', [now, id], conn)
        changed += Number(result.affectedRows ?? 0)
      }
      return changed
    })
  }

  async updateEmbedding(id, vector) {
    await this.init()
    if (!this.info?.hasEmbedding) throw new Error('memory-kit: this MariaDB table has no VECTOR column yet; run memory_backfill to create it')
    if (!Array.isArray(vector)) throw new Error('memory-kit: vector is required')
    const result = await this._query('UPDATE memory_entries SET embedding = VEC_FromText(?) WHERE id = ?', [JSON.stringify(vector), Number(id)])
    return Number(result.affectedRows ?? 0)
  }

  async getMeta(key) {
    await this.init()
    const rows = await this._query('SELECT v FROM memory_kit_meta WHERE k = ?', [key])
    return rows[0]?.v ?? null
  }

  async setMeta(key, value) {
    await this.init()
    await this._query(
      'INSERT INTO memory_kit_meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = ?',
      [key, value === null || value === undefined ? null : String(value), value === null || value === undefined ? null : String(value)],
    )
  }

  _projectRow(raw) {
    if (!raw) return null
    return {
      key: String(raw.project_key),
      name: String(raw.name ?? raw.project_key),
      description: raw.description ?? '',
      category: raw.category ?? '',
      tags: raw.tags ?? '',
      status: String(raw.status ?? 'active'),
      workspacePath: raw.workspace_path ?? '',
      ledgerDir: raw.ledger_dir ?? '',
      createdAt: raw.created_at ? toIso(raw.created_at) : null,
      updatedAt: raw.updated_at ? toIso(raw.updated_at) : null,
    }
  }

  async listProjects() {
    await this.init()
    const rows = await this._query(
      'SELECT project_key, name, description, category, tags, status, workspace_path, ledger_dir, created_at, updated_at FROM memory_projects ORDER BY updated_at DESC, project_key ASC',
    )
    return rows.map((row) => this._projectRow(row))
  }

  async getProject(key) {
    await this.init()
    const rows = await this._query(
      'SELECT project_key, name, description, category, tags, status, workspace_path, ledger_dir, created_at, updated_at FROM memory_projects WHERE project_key = ?',
      [String(key)],
    )
    return rows.length ? this._projectRow(rows[0]) : null
  }

  async saveProject(record) {
    await this.init()
    const now = nowIso()
    const existing = await this._query('SELECT project_key FROM memory_projects WHERE project_key = ?', [record.key])
    const fields = [
      record.name, record.description ?? '', record.category ?? '', record.tags ?? '', record.status ?? 'active',
      record.workspacePath ?? '', record.ledgerDir ?? '',
    ]
    if (existing.length) {
      await this._query(
        'UPDATE memory_projects SET name=?, description=?, category=?, tags=?, status=?, workspace_path=?, ledger_dir=?, updated_at=? WHERE project_key=?',
        [...fields, toSqlDate(now), record.key],
      )
    } else {
      await this._query(
        'INSERT INTO memory_projects (project_key, name, description, category, tags, status, workspace_path, ledger_dir, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [record.key, ...fields, toSqlDate(now), toSqlDate(now)],
      )
    }
    return this.getProject(record.key)
  }

  async projectStats() {
    await this.init()
    const rows = await this._query(
      'SELECT project, status, COUNT(*) AS n, MAX(updated_at) AS last_updated FROM memory_entries GROUP BY project, status',
    )
    return rows.map((row) => ({
      project: String(row.project),
      status: String(row.status),
      count: Number(row.n),
      lastUpdated: row.last_updated ? toIso(row.last_updated) : null,
    }))
  }

  async importEntries(rows, { conflictPolicy = 'skip' } = {}) {
    await this.init()
    return this._tx(async (conn) => {
      let inserted = 0
      let updated = 0
      let identical = 0
      const conflicts = []
      for (const row of rows) {
        const found = await this._query(`SELECT ${this._selectColumns()} FROM memory_entries WHERE id = ?`, [Number(row.id)], conn)
        const existing = found.length ? this._row(found[0]) : null
        if (!existing) {
          await this._insert(conn, row)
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
          await this._update(conn, row.id, row)
          updated += 1
        } else {
          conflicts.push(row.id)
        }
      }
      return { inserted, updated, identical, conflicts }
    })
  }

  async close() {
    const pool = this.pool
    this.pool = undefined
    this.info = undefined
    this._initPromise = undefined
    if (pool) await pool.end().catch(() => {})
  }
}
