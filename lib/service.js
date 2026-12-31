/**
 * Backend-agnostic memory service. Both the DSH tools and the graph route use
 * this module, so SQLite and MariaDB behave identically and the graph never
 * opens its own write connection.
 */

import {
  VOLATILE_KINDS, ageDays, cosineDistance, embeddingToJson, hashId, literalScore,
  normalizeTags, nowIso, parseIds, queryTokens, clip,
  getTagMeta, mergeMetaTags, isEntryStale, bumpUsage, addStaleBy, clearStaleBy,
} from './util.js'
import { SqliteStore } from './sqlite-store.js'
import { MariaDbStore } from './mariadb-store.js'
import { Embedder, embeddingInput } from './embed.js'
import { configSignature, embeddingEnabled, loadConfig } from './config.js'

export function createStore(config) {
  return config.adapter === 'mariadb' ? new MariaDbStore(config) : new SqliteStore(config)
}

export class MemoryService {
  constructor(config, { store } = {}) {
    this.config = config
    this.store = store ?? createStore(config)
    this.embedder = new Embedder(config)
  }

  async init() { await this.store.init() }
  async close() { await this.store.close() }
  get backend() { return this.store.kind }

  /** True when the stored vector space matches the configured embedding model. */
  async _embeddingCompatibility() {
    if (!this.embedder.enabled) return { ok: false, reason: 'embeddings are not configured' }
    const storedModel = await this.store.getMeta('embedding_model')
    const storedDim = Number(await this.store.getMeta('embedding_dim')) || null
    if (storedModel && storedModel !== this.embedder.model) {
      return { ok: false, reason: `stored vectors use model "${storedModel}", configured model is "${this.embedder.model}"; run memory_backfill with force:true (same dimension) or use a fresh database` }
    }
    if (storedDim && this.embedder.expectedDimensions && storedDim !== this.embedder.expectedDimensions) {
      return { ok: false, reason: `stored vectors have dimension ${storedDim}, configured dimension is ${this.embedder.expectedDimensions}` }
    }
    return { ok: true, storedModel, storedDim }
  }

  async _embedOne(text) {
    if (!this.embedder.enabled) return { vector: null, warning: '' }
    const compat = await this._embeddingCompatibility()
    if (!compat.ok) return { vector: null, warning: compat.reason }
    try {
      const [vector] = await this.embedder.embed([text.slice(0, 6000)])
      return { vector, warning: '' }
    } catch (error) {
      return { vector: null, warning: `embedding unavailable (${error.message}); stored/queried as text-only` }
    }
  }

  async _recordVectorMeta(vector) {
    if (!vector) return
    await this.store.setMeta('embedding_model', this.embedder.model)
    await this.store.setMeta('embedding_dim', String(vector.length))
  }

  async _ensureVectorColumn(vector) {
    if (!vector) return
    if (this.store.kind === 'mariadb') await this.store.ensureEmbeddingSupport(vector.length)
  }

  async write(options = {}) {
    await this.init()
    const title = String(options.title ?? '').trim()
    const body = String(options.body ?? '').trim()
    if (!title || !body) throw new Error('title and body are required')
    if (title.length > 200) throw new Error('title must be 200 characters or fewer')
    const project = String(options.project ?? this.config.project).trim() || this.config.project
    const kind = String(options.kind ?? 'note').trim() || 'note'
    const baseTags = options.tags === undefined || options.tags === null || String(options.tags).trim() === ''
      ? null : String(options.tags).trim()
    const tags = mergeMetaTags(baseTags, {
      source: options.source, scope: options.scope, expires: options.expires, depends: options.dependsOn,
    })
    const replacing = parseIds(options.supersedes).filter((id) => id !== Number(options.id || 0))
    const existingId = Number(options.id) || 0
    const existing = existingId ? await this.store.getEntry(existingId) : null
    if (existingId && !existing) throw new Error(`no memory entry #${existingId}`)
    const now = nowIso()
    const { vector, warning } = await this._embedOne(embeddingInput(title, body))
    const nearby = vector ? await this._findNearby(vector, project, existingId || 0) : null
    const contentChanged = existing ? (existing.title !== title || existing.body !== body) : true
    let embedding = vector
    if (!embedding && existing) embedding = contentChanged ? null : existing.embedding
    if (embedding && this.store.kind === 'mariadb') {
      try { await this._ensureVectorColumn(embedding) } catch (error) {
        return this._writeWithoutVector({ options, title, body, project, kind, tags, replacing, existing, existingId, now, priorWarning: `${error.message}; text saved without a vector` })
      }
    }
    const entry = {
      id: existingId || undefined,
      project, kind, title, body, tags,
      status: String(options.status ?? existing?.status ?? 'active'),
      superseded_by: existing?.superseded_by ?? null,
      verified_at: existing ? existing.verified_at : now,
      session_tag: existing?.session_tag ?? null,
      embedding,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    }
    const result = await this.store.writeEntry(entry, { replacedIds: replacing })
    if (replacing.length) await this._cascadeInvalidation(replacing)
    if (vector) await this._recordVectorMeta(vector)
    return { ...result, embeddingUsed: Boolean(vector ?? embedding), warning, nearby }
  }

  async _writeWithoutVector(ctx) {
    const { title, body, project, kind, tags, replacing, existing, existingId, now, priorWarning } = ctx
    const contentChanged = existing ? (existing.title !== title || existing.body !== body) : true
    const embedding = existing?.embedding && !contentChanged ? existing.embedding : null
    const entry = {
      id: existingId || undefined,
      project, kind, title, body, tags,
      status: existing?.status ?? 'active',
      superseded_by: existing?.superseded_by ?? null,
      verified_at: existing ? existing.verified_at : now,
      session_tag: existing?.session_tag ?? null,
      embedding,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    }
    // If the table already has an embedding column, write its embedding as NULL.
    let result
    try {
      result = await this.store.writeEntry(entry, { replacedIds: replacing })
    } catch (error) {
      if (this.store.kind === 'mariadb' && this.store.info?.hasEmbedding && entry.embedding === null) {
        // The entry object carries embedding:null; MariaDB's write path already uses NULL.
        throw error
      }
      throw error
    }
    return { ...result, embeddingUsed: Boolean(embedding), warning: priorWarning || 'text-only write', nearby: null }
  }

  /** Closest active entry of the same project within conflictDistance (write-time conflict hint). */
  async _findNearby(vector, project, excludeId = 0) {
    if (!Array.isArray(vector)) return null
    const cap = Number(this.config.conflictDistance) || 0.35
    let nearby = null
    for (const row of await this.store.listEntries()) {
      if (row.status !== 'active' || row.project !== project || row.id === excludeId || !Array.isArray(row.embedding)) continue
      try {
        const dist = cosineDistance(row.embedding, vector)
        if (Number.isFinite(dist) && dist <= cap && (!nearby || dist < nearby.dist)) {
          nearby = { id: row.id, dist, title: String(row.title ?? '') }
        }
      } catch { /* dimension mismatch ignored */ }
    }
    return nearby
  }

  /** Mark active entries that depend on a newly sealed id as stale (derived invalidation). */
  async _cascadeInvalidation(sealedIds) {
    const ids = new Set(parseIds(sealedIds))
    if (!ids.size) return []
    const touched = []
    for (const row of await this.store.listEntries()) {
      if (row.status !== 'active') continue
      const hit = getTagMeta(row.tags).depends.find((id) => ids.has(id))
      if (!hit) continue
      const tags = addStaleBy(row.tags, hit)
      if (tags === row.tags) continue
      await this.store.writeEntry({ ...row, tags, updated_at: nowIso() })
      touched.push({ id: row.id, staleBy: hit })
    }
    return touched
  }

  async getEntry(id) {
    await this.init()
    return this.store.getEntry(Number(id))
  }

  async recent(options = {}) {
    await this.init()
    const project = options.project?.trim() || this.config.project
    const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 50)
    const kind = options.kind?.trim() || ''
    const includeArchived = Boolean(options.includeArchived)
    const rows = (await this.store.listEntries()).filter((row) => {
      if (project && row.project !== project) return false
      if (kind && row.kind !== kind) return false
      if (!includeArchived && row.status !== 'active') return false
      return true
    }).sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()).slice(0, limit)
    return { project, rows }
  }

  async search(options = {}) {
    await this.init()
    const query = String(options.query ?? '').trim()
    if (!query) throw new Error('query is required')
    const limit = Math.min(Math.max(Number(options.limit) || this.config.topK, 1), 30)
    const project = options.allProjects ? undefined : (options.project?.trim() || this.config.project)
    const kind = options.kind?.trim() || undefined
    const tokens = queryTokens(query)
    const hideStale = Boolean(options.hideStale)

    const literalRaw = await this.store.searchTextCandidates({ project, kind, tokens })
    const literal = literalRaw
      .map((row) => ({ row: { ...row, stale: isEntryStale(row, this.config) }, score: literalScore(row, query), source: 'literal', dist: null }))
      .filter((item) => item.score > 0 && !(hideStale && item.row.stale))
      .sort((a, b) => b.score - a.score || new Date(b.row.updated_at).getTime() - new Date(a.row.updated_at).getTime())

    let semantic = []
    let warning = ''
    let dropped = 0
    if (this.embedder.enabled) {
      const compat = await this._embeddingCompatibility()
      if (!compat.ok) {
        warning = compat.reason
      } else {
        try {
    const [queryVector] = await this.embedder.embed([query], { purpose: 'query' })
          const all = await this.store.listEntries()
          const pool = all.filter((row) => row.status === 'active'
            && !(hideStale && isEntryStale(row, this.config))
            && (!project || row.project === project)
            && (!kind || row.kind === kind)
            && Array.isArray(row.embedding))
          const dists = []
          for (const row of pool) {
            try {
              const dist = cosineDistance(row.embedding, queryVector)
              if (Number.isFinite(dist)) dists.push({ row, dist, source: 'semantic', score: dist })
            } catch { /* a row with another dimension is never silently compared */ }
          }
          const withinCap = dists.filter((item) => item.dist <= this.config.maxDistance)
          const best = withinCap.length ? Math.min(...withinCap.map((item) => item.dist)) : Infinity
          const scored = withinCap
            .filter((item) => item.dist <= best + this.config.relativeMargin)
            .map((item) => {
              const age = ageDays(item.row.verified_at || item.row.updated_at) ?? 0
              const penalty = Math.min(Math.max(age * this.config.decayPerDay, 0), this.config.decayCap)
              const meta = getTagMeta(item.row.tags)
              const stale = isEntryStale(item.row, this.config)
              const stalePenalty = stale ? (Number(this.config.stalePenalty) || 0.35) : 0
              const harmfulPenalty = Math.min((meta.usedFail || 0) * 0.05, 0.15)
              return { ...item, row: { ...item.row, stale }, score: item.dist + penalty + stalePenalty + harmfulPenalty }
            })
            .sort((a, b) => a.score - b.score)
          dropped = dists.length - scored.length
          semantic = scored.slice(0, limit)
        } catch (error) {
          warning = `semantic search unavailable (${error.message}); showing literal matches only`
        }
      }
    }

    const seen = new Set(semantic.map((item) => item.row.id))
    const extra = literal.filter((item) => !seen.has(item.row.id)).slice(0, limit)
    const results = [...semantic, ...extra]
    const staleCount = results.filter((item) => item.row.stale).length
    const mode = semantic.length > 0 ? 'semantic+literal' : (this.embedder.enabled ? 'literal-fallback' : 'text-only')
    return {
      query, project, limit, semanticCount: semantic.length, literalCount: extra.length,
      dropped, results, warning, mode, staleCount,
    }
  }

  async commit(options = {}) {
    await this.init()
    const title = String(options.title ?? '').trim()
    const body = String(options.body ?? '').trim()
    if (!title || !body) throw new Error('title and body are required')
    const project = String(options.project ?? this.config.project).trim() || this.config.project
    const kind = String(options.kind ?? 'note').trim() || 'note'
    const cutoff = Number(options.dedupeDistance ?? this.config.dedupeDistance)
    const { vector, warning } = await this._embedOne(embeddingInput(title, body))
    let hit = null
    if (vector) {
      let compatible = true
      try { await this._ensureVectorColumn(vector) } catch { compatible = false }
      if (compatible) {
        const all = await this.store.listEntries()
        let best = null
        for (const row of all) {
          if (row.status !== 'active' || row.project !== project || row.kind !== kind || !Array.isArray(row.embedding)) continue
          try {
            const dist = cosineDistance(row.embedding, vector)
            if (Number.isFinite(dist) && dist <= cutoff && (!best || dist < best.dist)) best = { row, dist }
          } catch { /* dimension mismatch ignored */ }
        }
        hit = best
      } else {
        warning = 'embedding storage is not available on this MariaDB; stored as text-only'
      }
    }

    if (hit) {
      const existing = hit.row
      const now = nowIso()
      const baseTags = options.tags === undefined || options.tags === null || String(options.tags).trim() === '' ? existing.tags : String(options.tags).trim()
      const updated = {
        ...existing, title, body,
        tags: mergeMetaTags(baseTags, {
          source: options.source, scope: options.scope, expires: options.expires, depends: options.dependsOn,
        }),
        verified_at: existing.verified_at, updated_at: now, embedding: vector,
      }
      const replacing = parseIds(options.supersedes).filter((id) => id !== existing.id)
      const result = await this.store.writeEntry(updated, { replacedIds: replacing })
      if (vector) await this._recordVectorMeta(vector)
      if (replacing.length) await this._cascadeInvalidation(replacing)
      return {
        id: existing.id, merged: true, distance: hit.dist, sealed: result.sealed,
        embeddingUsed: true, warning: '', nearby: null,
      }
    }

    const written = await this.write({
      title, body, kind, project, tags: options.tags, supersedes: options.supersedes,
      source: options.source, scope: options.scope, expires: options.expires, dependsOn: options.dependsOn,
    })
    return { ...written, merged: false, distance: null, dedupeSkipped: !vector }
  }

  async seal(ids, mode = 'superseded', reason = '') {
    await this.init()
    const list = parseIds(ids)
    if (!list.length) throw new Error('ids is required, e.g. "12,15"')
    const normalizedMode = mode === 'archived' ? 'archived' : 'superseded'
    const changed = await this.store.seal(list, normalizedMode, String(reason ?? '').trim())
    const cascaded = await this._cascadeInvalidation(list)
    return { changed, mode: normalizedMode, ids: list, cascaded }
  }

  async verify(ids) {
    await this.init()
    const list = parseIds(ids)
    if (!list.length) throw new Error('ids is required, e.g. "12,15"')
    const changed = await this.store.verify(list)
    for (const id of list) {
      const row = await this.store.getEntry(id)
      if (!row || !getTagMeta(row.tags).staleBy.length) continue
      await this.store.writeEntry({ ...row, tags: clearStaleBy(row.tags), updated_at: nowIso() })
    }
    return { changed, ids: list }
  }

  /** Record whether a memory helped or harmed after use (used_ok / used_fail counters in tags). */
  async feedback(id, outcome) {
    await this.init()
    const entryId = Number(id)
    if (!Number.isInteger(entryId) || entryId <= 0) throw new Error('id is required')
    const normalized = outcome === 'useful' ? 'useful' : outcome === 'harmful' ? 'harmful' : ''
    if (!normalized) throw new Error('outcome must be "useful" or "harmful"')
    const row = await this.store.getEntry(entryId)
    if (!row) throw new Error(`no memory entry #${entryId}`)
    const tags = bumpUsage(row.tags, normalized)
    await this.store.writeEntry({ ...row, tags, updated_at: nowIso() })
    const meta = getTagMeta(tags)
    return { id: entryId, usedOk: meta.usedOk, usedFail: meta.usedFail }
  }

  async stale(options = {}) {
    await this.init()
    const project = options.project?.trim() || this.config.project
    const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 50)
    const now = Date.now()
    const rows = (await this.store.listEntries()).filter((row) => row.status === 'active' && row.project === project)
      .map((row) => ({ row, age: ageDays(row.verified_at || row.updated_at, now) ?? 0 }))
      .filter(({ row }) => isEntryStale(row, this.config, now))
      .sort((a, b) => b.age - a.age)
      .slice(0, limit)
      .map(({ row, age }) => ({ row, age_days: age }))
    return { project, rows }
  }

  /**
   * Read-only health report: stale, unsourced, unlinked, drift and
   * near-duplicate signals. Never writes to the store.
   */
  async health(options = {}) {
    await this.init()
    const project = options.project?.trim() || this.config.project
    const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 50)
    const now = Date.now()
    const all = await this.store.listEntries()
    const scoped = all.filter((row) => row.project === project)
    const active = scoped.filter((row) => row.status === 'active')
    const counts = { total: scoped.length, active: active.length, superseded: 0, archived: 0 }
    for (const row of scoped) {
      if (row.status === 'superseded') counts.superseded += 1
      else if (row.status === 'archived') counts.archived += 1
    }
    const byKind = {}
    for (const row of active) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1
    const ageOf = (row) => ageDays(row.verified_at || row.updated_at, now) ?? 0
    const stale = active
      .map((row) => ({ row, age: ageOf(row) }))
      .filter(({ row }) => isEntryStale(row, this.config, now))
      .sort((a, b) => b.age - a.age)
    const noTags = active.filter((row) => !String(row.tags ?? '').trim())
    const noVerified = active.filter((row) => !row.verified_at)
    const sourceTag = /(^|,)\s*(source|src|来源|出处|evidence|证据)\s*[:=：]/i
    const withSource = active.filter((row) => sourceTag.test(String(row.tags ?? '')))
    const superseded = scoped.filter((row) => row.status === 'superseded')
    const missingLink = superseded.filter((row) => !row.superseded_by)
    const allIds = new Set(all.map((row) => row.id))
    const brokenLink = scoped.filter((row) => row.superseded_by && !allIds.has(row.superseded_by))
    const projects = [...new Set(all.map((row) => row.project))].sort()
      .map((key) => ({ key, count: all.filter((row) => row.project === key).length }))
    const nearDuplicates = { checked: false, threshold: this.config.dedupeDistance, pairs: [], total: 0 }
    const vectors = active.filter((row) => Array.isArray(row.embedding))
    if (vectors.length > 1 && vectors.length <= 2000) {
      nearDuplicates.checked = true
      const pairs = []
      for (let i = 0; i < vectors.length; i += 1) {
        for (let j = i + 1; j < vectors.length; j += 1) {
          try {
            const dist = cosineDistance(vectors[i].embedding, vectors[j].embedding)
            if (Number.isFinite(dist) && dist <= this.config.dedupeDistance) pairs.push({ a: vectors[i].id, b: vectors[j].id, dist })
          } catch { /* dimension mismatch ignored */ }
        }
      }
      pairs.sort((x, y) => x.dist - y.dist)
      nearDuplicates.total = pairs.length
      nearDuplicates.pairs = pairs.slice(0, limit)
    }
    const idsOf = (rows) => rows.slice(0, limit).map((row) => row.id)
    const expired = active.filter((row) => {
      const meta = getTagMeta(row.tags)
      const expiry = meta.expires ? new Date(meta.expires).getTime() : NaN
      return Number.isFinite(expiry) && expiry < now
    })
    const invalidated = active.filter((row) => getTagMeta(row.tags).staleBy.length > 0)
    const harmful = active.filter((row) => getTagMeta(row.tags).usedFail > 0)
    return {
      project, counts, byKind,
      stale: { count: stale.length, ids: stale.slice(0, limit).map(({ row }) => row.id) },
      expired: { count: expired.length, ids: idsOf(expired) },
      invalidated: { count: invalidated.length, ids: idsOf(invalidated) },
      harmful: { count: harmful.length, ids: idsOf(harmful) },
      noTags: { count: noTags.length, ids: idsOf(noTags) },
      noVerified: { count: noVerified.length, ids: idsOf(noVerified) },
      sourceTagged: { count: withSource.length, ids: idsOf(withSource), sourceless: active.length - withSource.length },
      supersede: {
        missingLink: missingLink.length, missingLinkIds: idsOf(missingLink),
        brokenLink: brokenLink.length, brokenLinkIds: idsOf(brokenLink),
      },
      projects, otherProjects: projects.filter((item) => item.key !== project),
      nearDuplicates,
    }
  }

  async backfill(options = {}) {
    await this.init()
    if (!this.embedder.enabled) {
      throw new Error('memory-kit: embeddings are not configured; set embedding.endpoint and embedding.model in the config file first')
    }
    if (this.store.kind === 'mariadb') {
      await this.store.probe()
      if (!this.store.info.supportsVector) {
        throw new Error(`memory-kit: this MariaDB (${this.store.info.version}) cannot store vectors; text-only mode remains available`)
      }
    }
    const all = await this.store.listEntries()
    const force = Boolean(options.force)
    const batchSize = Math.min(Math.max(Number(options.batchSize) || 20, 1), 100)
    const targets = all.filter((row) => force || !row.embedding)
    let embedded = 0
    const failures = []
    for (let offset = 0; offset < targets.length; offset += batchSize) {
      const batch = targets.slice(offset, offset + batchSize)
      const inputs = batch.map((row) => embeddingInput(row.title, row.body))
      let vectors
      try {
        vectors = await this.embedder.embed(inputs)
      } catch (error) {
        failures.push({ ids: batch.map((row) => row.id), error: error.message })
        if (!force) break
        continue
      }
      if (vectors[0]?.length) {
        try { await this._ensureVectorColumn(vectors[0]) } catch (error) {
          throw new Error(`memory-kit: cannot store vectors: ${error.message}`)
        }
      }
      for (let i = 0; i < batch.length; i += 1) {
        try {
          await this.store.updateEmbedding(batch[i].id, vectors[i])
          embedded += 1
        } catch (error) {
          failures.push({ ids: [batch[i].id], error: error.message })
        }
      }
    }
    if (embedded > 0) {
      await this.store.setMeta('embedding_model', this.embedder.model)
      const allAfter = await this.store.listEntries()
      const dim = allAfter.find((row) => row.embedding)?.embedding?.length
      if (dim) await this.store.setMeta('embedding_dim', String(dim))
    }
    return { total: all.length, selected: targets.length, embedded, skipped: targets.length - embedded, failures, model: this.embedder.model }
  }

  async status() {
    await this.init()
    const entries = await this.store.listEntries()
    const counts = { total: entries.length, active: 0, superseded: 0, archived: 0 }
    let embeddedRows = 0
    for (const row of entries) {
      counts[row.status] = (counts[row.status] ?? 0) + 1
      if (row.embedding) embeddedRows += 1
    }
    const info = this.store.kind === 'mariadb'
      ? { ...(await this.store.probe()) }
      : { path: this.store.path, journalMode: 'WAL' }
    return {
      backend: this.store.kind, project: this.config.project, counts, embeddedRows,
      embedding: {
        enabled: this.embedder.enabled, model: this.embedder.model || null,
        endpoint: this.embedder.endpoint || null,
        storedModel: await this.store.getMeta('embedding_model'),
        storedDim: Number(await this.store.getMeta('embedding_dim')) || null,
      },
      store: info,
    }
  }

  async importEntries(rows, { conflictPolicy = 'skip' } = {}) {
    await this.init()
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('no entries to import')
    const invalid = rows.find((row) => !row || !row.id || !row.title || !row.body)
    if (invalid) throw new Error('each imported entry needs id, title and body')
    const dims = new Set(rows.filter((row) => Array.isArray(row.embedding)).map((row) => row.embedding.length))
    if (dims.size > 1) throw new Error('imported entries contain vectors with different dimensions')
    if (dims.size === 1) await this.store.ensureEmbeddingSupport([...dims][0])
    return this.store.importEntries(rows, { conflictPolicy })
  }

  /**
   * Build the read-only graph model. Semantic edges are computed in-process from
   * stored vectors, so the graph works identically on SQLite and MariaDB.
   */
  async buildGraph(options = {}) {
    await this.init()
    const graphConfig = { ...this.config.graph, ...options }
    const entries = await this.store.listEntries()
    return buildGraph(graphConfig, entries)
  }
}

function buildGraph(graphConfig, entries) {
  const nodes = entries.map((row) => {
    const tags = normalizeTags(row.tags)
    const bodyLength = String(row.body ?? '').length
    return {
      id: String(row.id),
      title: String(row.title ?? '').slice(0, 200),
      kind: String(row.kind ?? 'note'),
      project: String(row.project ?? ''),
      status: String(row.status ?? 'active'),
      tags,
      chars: bodyLength,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
      supersededBy: row.superseded_by == null ? null : String(row.superseded_by),
      seed: hashId(row.id),
      radius: 5 + Math.min(9, Math.round(Math.sqrt(bodyLength) / 3)),
    }
  })
  const present = new Set(nodes.map((node) => node.id))
  const edges = new Map()
  const merge = (a, b, type, weight) => {
    if (!present.has(a) || !present.has(b) || a === b) return
    const [x, y] = a < b ? [a, b] : [b, a]
    const key = `${x}|${y}`
    const existing = edges.get(key)
    if (!existing) { edges.set(key, { a: x, b: y, types: [type], weight }); return }
    if (!existing.types.includes(type)) existing.types.push(type)
    if (weight > existing.weight) existing.weight = weight
  }
  for (const node of nodes) if (node.supersededBy) merge(node.id, node.supersededBy, 'supersede', 1)
  for (let i = 0; i < nodes.length; i += 1) {
    const left = nodes[i]
    if (!left.tags.length) continue
    for (let j = i + 1; j < nodes.length; j += 1) {
      const right = nodes[j]
      if (!right.tags.length) continue
      const rightSet = new Set(right.tags)
      const shared = left.tags.filter((tag) => rightSet.has(tag)).length
      if (!shared) continue
      const union = new Set([...left.tags, ...right.tags]).size
      const jaccard = shared / union
      if (jaccard < 0.12) continue
      merge(left.id, right.id, 'tag', Math.min(1, 0.35 + jaccard))
    }
  }
  // Semantic nearness: strongest few neighbours per entry.
  const pairs = []
  const withVectors = entries.filter((row) => Array.isArray(row.embedding))
  if (withVectors.length <= 4000) {
    for (let i = 0; i < withVectors.length; i += 1) {
      for (let j = i + 1; j < withVectors.length; j += 1) {
        try {
          const dist = cosineDistance(withVectors[i].embedding, withVectors[j].embedding)
          if (Number.isFinite(dist) && dist <= graphConfig.similarityCap && dist <= graphConfig.similarityThreshold) {
            pairs.push({ a: String(withVectors[i].id), b: String(withVectors[j].id), dist })
          }
        } catch { /* different dimensions → no semantic edge */ }
      }
    }
  }
  pairs.sort((a, b) => a.dist - b.dist)
  const kept = new Map()
  let pairBudget = 4000
  for (const pair of pairs) {
    if (pairBudget <= 0) break
    const a = pair.a
    const b = pair.b
    const [x, y] = a < b ? [a, b] : [b, a]
    const exists = edges.has(`${x}|${y}`)
    if (!exists) {
      const countA = kept.get(a) ?? 0
      const countB = kept.get(b) ?? 0
      if (countA >= graphConfig.similarNeighbors && countB >= graphConfig.similarNeighbors) continue
      kept.set(a, countA + 1)
      kept.set(b, countB + 1)
    }
    merge(a, b, 'near', Math.max(0.05, 1 - pair.dist / graphConfig.similarityThreshold))
    pairBudget -= 1
  }
  const ordered = [...edges.values()].map((edge) => {
    const primary = edge.types.includes('supersede') ? 'supersede' : edge.types.includes('near') ? 'near' : 'tag'
    return { a: edge.a, b: edge.b, kind: primary, types: edge.types, weight: edge.weight }
  })
  const projects = [...new Set(nodes.map((node) => node.project))].sort()
  const kinds = {}
  for (const node of nodes) kinds[node.kind] = (kinds[node.kind] ?? 0) + 1
  return {
    nodes, edges: ordered, projects, kinds,
    stats: {
      entries: nodes.length, edges: ordered.length,
      superseded: nodes.filter((node) => node.status === 'superseded').length,
      archived: nodes.filter((node) => node.status === 'archived').length,
      embedded: withVectors.length,
    },
  }
}

/**
 * One runtime per plugin instance. Reloads transparently when config.json
 * changes (for example after memory_migrate switches the adapter).
 */
export function createRuntime({ explicitHome } = {}) {
  let current = null
  let closed = false

  async function get() {
    if (closed) throw new Error('memory-kit runtime is closed')
    const loaded = loadConfig({ explicitHome })
    const signature = configSignature(loaded.config)
    if (current && current.signature === signature) return current
    if (current) {
      await current.service.close().catch(() => {})
      current = null
    }
    const service = new MemoryService(loaded.config)
    await service.init()
    current = { ...loaded, signature, service }
    return current
  }

  async function close() {
    closed = true
    const stale = current
    current = null
    if (stale) await stale.service.close().catch(() => {})
  }

  return { get, close, home: explicitHome }
}
