/**
 * Shared pure helpers. No I/O, no DSH imports — safe to reuse in tests.
 */

import crypto from 'node:crypto'

export const KINDS = ['state', 'decision', 'lesson', 'goal', 'journal', 'note', 'fact']
export const STATUSES = ['active', 'superseded', 'archived']

/** Kinds whose content drifts quickly and therefore needs re-verification. */
export const VOLATILE_KINDS = new Set(['state', 'fact', 'note'])

export const nowIso = () => new Date().toISOString()

export function toIso(value) {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  const text = String(value)
  // "2026-12-30 12:34:56.789" (UTC) → ISO; strings that already carry a zone are parsed directly.
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)$/.exec(text)
  const date = naive ? new Date(`${naive[1]}T${naive[2]}Z`) : new Date(text)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** MariaDB DATETIME(3) literal in UTC. */
export function toSqlDate(iso) {
  const normalized = toIso(iso)
  if (!normalized) return null
  return normalized.replace('T', ' ').replace('Z', '')
}

export function parseEmbedding(value) {
  if (value === null || value === undefined || value === '') return null
  let vector = value
  if (typeof value === 'string') {
    try { vector = JSON.parse(value) } catch { return null }
  } else if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    try { vector = JSON.parse(Buffer.from(value).toString('utf8')) } catch { return null }
  }
  if (!Array.isArray(vector) || vector.length === 0) return null
  const numbers = vector.map(Number)
  return numbers.every(Number.isFinite) ? numbers : null
}

export function embeddingToJson(vector) {
  const parsed = parseEmbedding(vector)
  return parsed ? JSON.stringify(parsed) : null
}

export function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',')
  return list.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean)
}

export function clip(text, limit) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** Stable, human-readable content hash used to verify migrations and idempotency. */
export function contentHash(entry) {
  const canonical = {
    id: Number(entry.id),
    project: String(entry.project ?? ''),
    kind: String(entry.kind ?? ''),
    title: String(entry.title ?? ''),
    body: String(entry.body ?? ''),
    tags: entry.tags === null || entry.tags === undefined ? null : String(entry.tags),
    status: String(entry.status ?? 'active'),
    superseded_by: entry.superseded_by === null || entry.superseded_by === undefined
      ? null : Number(entry.superseded_by),
    verified_at: toIso(entry.verified_at),
    session_tag: entry.session_tag === null || entry.session_tag === undefined || entry.session_tag === ''
      ? null : String(entry.session_tag),
    created_at: toIso(entry.created_at),
    updated_at: toIso(entry.updated_at),
  }
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

/** Escape LIKE wildcards; queries use ESCAPE '!'. */
export function escapeLike(token) {
  return String(token).replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_')
}

/**
 * Query terms for the offline literal channel. Whitespace / punctuation split
 * normal terms; CJK runs additionally contribute overlapping bigrams so a
 * Chinese sentence still finds entries that contain its key phrases.
 */
export function queryTokens(query, maxTerms = 24) {
  const text = String(query ?? '').trim().toLowerCase()
  if (!text) return []
  const seen = new Set()
  const add = (term) => {
    const value = term.trim()
    if (value && !seen.has(value) && seen.size < maxTerms) seen.add(value)
  }
  add(text)
  for (const part of text.split(/[\s,，。.;；:：!！?？、/\\|()[\]{}"'“”‘’<>《》【】]+/)) {
    if (!part) continue
    add(part)
    for (const run of part.match(/[\u3400-\u9fff]+/g) ?? []) {
      if (run.length < 2) continue
      for (let i = 0; i + 1 < run.length; i += 1) add(run.slice(i, i + 2))
    }
  }
  return [...seen]
}

/** Literal match score: 0 means no match. Higher is better. */
export function literalScore(entry, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return 0
  const title = String(entry.title ?? '').toLowerCase()
  const body = String(entry.body ?? '').toLowerCase()
  const tags = String(entry.tags ?? '').toLowerCase()
  let score = 0
  if (title.includes(q)) score += 8
  if (body.includes(q)) score += 4
  if (tags.includes(q)) score += 2
  if (score > 0) return score
  const tokens = queryTokens(q)
  for (const token of tokens) {
    if (title.includes(token)) score += 2
    if (body.includes(token)) score += 1
    if (tags.includes(token)) score += 0.5
  }
  return score
}

/** Cosine distance in [0, 2]; 0 = identical direction. Throws on dimension mismatch. */
export function cosineDistance(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    throw new Error(`embedding dimension mismatch (${a?.length ?? 0} vs ${b?.length ?? 0})`)
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i])
    const y = Number(b[i])
    dot += x * y
    normA += x * x
    normB += y * y
  }
  if (normA === 0 || normB === 0) return 1
  return 1 - dot / Math.sqrt(normA * normB)
}

export function parseIds(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',')
  return [...new Set(list.map((part) => Number(String(part).trim())).filter((id) => Number.isInteger(id) && id > 0))]
}

export function ageDays(fromIso, now = Date.now()) {
  const from = new Date(fromIso).getTime()
  if (!Number.isFinite(from)) return null
  return Math.max(0, (now - from) / 86_400_000)
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function isBusyError(error) {
  const code = String(error?.code ?? error?.errno ?? '')
  const message = String(error?.message ?? '')
  return /SQLITE_BUSY|SQLITE_LOCKED|ER_LOCK_DEADLOCK|ER_LOCK_WAIT_TIMEOUT|database is locked|database table is locked|database is busy/i.test(`${code} ${message}`)
}

/** Stable tiny hash for deterministic graph seeds. */
export function hashId(id) {
  let h = 0
  for (const ch of String(id)) h = (h * 31 + ch.codePointAt(0)) % 100003
  return h
}

/** Store one JSON-safe value in config-less environments (never secrets). */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
}
