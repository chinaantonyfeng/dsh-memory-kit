/**
 * dsh-memory-kit — host half.
 *
 * One DSH bundle that gives an agent a durable, governed memory base plus a
 * read-only 3D graph view:
 *   • tools: memory_write / search / recent / get / seal / verify / stale /
 *     commit / status / backfill / migrate / export / import;
 *   • routes: GET /dsh-memory-kit/graph and /entry; GET/POST /dsh-memory-kit/workbench
 *     (left-menu 「记忆系统管理」: memory overview + MariaDB database/account management);
 *
 * Storage is chosen in ~/.dsh/memory/config.json (default: MariaDB 11.8.8 instance;
 * SQLite is kept only as a legacy data source for migration).
 * Embeddings are optional; without them all text tools and migration still work.
 * Nothing in this file talks to a database at activation time.
 */

import { normalizeTags, VOLATILE_KINDS, ageDays, clip, isEntryStale } from './lib/util.js'
import { configPath, embeddingEnabled, loadConfig, resolveHome, MARIADB_INSTALL_HINT } from './lib/config.js'
import { createRuntime } from './lib/service.js'
import { runMigration } from './lib/migrate.js'
import { exportJsonl, importJsonl } from './lib/transfer.js'
import { createAccount, createDatabase, createDatabaseWithAccount, serverOverview, useDatabase } from './lib/mariadb-admin.js'
import { buildProjectViews, normalizeProjectInput } from './lib/projects.js'

export const name = 'dsh-memory-kit'
export const inject = ['tools', 'webServer']

const GRAPH_PATH = '/dsh-memory-kit/graph'
const ENTRY_PATH = '/dsh-memory-kit/entry'
const WORKBENCH_PATH = '/dsh-memory-kit/workbench'

function readJsonBody(req, limitBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limitBytes) {
        reject(new Error('request body too large'))
        try { req.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) { resolve({}); return }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new Error('request body is not valid JSON')) }
    })
    req.on('error', reject)
  })
}

const textOutput = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
}

const KINDS = ['state', 'decision', 'lesson', 'goal', 'journal', 'note', 'fact']

/** Formatting is shared by tool responses (DSH renders text strings). */
function ageAndStale(row, config) {
  const age = ageDays(row.verified_at || row.updated_at)
  if (age === null) return { ageText: '', stale: false, age }
  const stale = isEntryStale(row, config ?? {})
  return { ageText: stale ? `STALE ${Math.floor(age)}d` : `${Math.floor(age)}d`, stale, age }
}

function rowLine(row, note = '', config) {
  const head = [`#${row.id}`, `[${row.kind}${row.status && row.status !== 'active' ? `/${row.status}` : ''}]`]
  if (row.dist !== null && row.dist !== undefined) head.push(`d=${Number(row.dist).toFixed(3)}`)
  const { ageText } = ageAndStale(row, config)
  if (ageText) head.push(ageText)
  return `${head.join(' ')}${note} ${row.title}\n    ${clip(row.snippet ?? row.body, 180)}`
}

function formatSearch(result, config) {
  const lines = []
  const where = result.project ? ` in ${result.project}` : ''
  if (!result.results.length) {
    const mode = result.warning ? `text-only fallback (${result.warning})` : result.mode === 'text-only' ? 'text-only search' : 'no match'
    return `no memory close enough for "${result.query}"${where} · ${mode}`
  }
  const header = result.mode === 'text-only'
    ? `${result.literalCount} literal hit(s) for "${result.query}"${where} · text-only search (no embeddings required)`
    : result.mode === 'literal-fallback'
      ? `${result.literalCount} literal hit(s) for "${result.query}"${where} · semantic unavailable${result.warning ? ` (${result.warning})` : ''}`
      : `${result.semanticCount} semantic + ${result.literalCount} literal hit(s) for "${result.query}"${where}${result.dropped ? ` · ${result.dropped} filtered` : ''}`
  lines.push(header)
  if (result.staleCount) lines.push(`note: ${result.staleCount} result(s) marked STALE — verify before relying on them`)
  for (const item of result.results) {
    const row = item.row
    const snippet = { ...row, snippet: row.body }
    lines.push(rowLine(snippet, item.source === 'literal' ? ' [literal]' : '', config))
  }
  return lines.join('\n')
}

function formatGet(row) {
  if (!row) return null
  return `#${row.id} [${row.kind}/${row.status}] ${row.title}\n`
    + `project=${row.project} tags=${row.tags ?? '-'}${row.superseded_by ? ` superseded_by=#${row.superseded_by}` : ''}`
    + ` verified=${row.verified_at ?? '-'} session=${row.session_tag ?? '-'} created=${row.created_at} updated=${row.updated_at}\n\n`
    + row.body
}

function formatHealth(h) {
  const lines = []
  lines.push(`memory health (read-only) · project=${h.project}`)
  lines.push(`entries: ${h.counts.total} total (active ${h.counts.active}, superseded ${h.counts.superseded}, archived ${h.counts.archived})`)
  const kinds = Object.entries(h.byKind).sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${kind} ${n}`).join(', ')
  if (kinds) lines.push(`active kinds: ${kinds}`)
  const ids = (list) => (list.length ? list.map((id) => `#${id}`).join(', ') : '-')
  lines.push(`stale active: ${h.stale.count}${h.stale.count ? ` — ${ids(h.stale.ids)}` : ''}`)
  lines.push(`expired by expires tag: ${h.expired?.count ?? 0}${h.expired?.count ? ` — ${ids(h.expired.ids)}` : ''}`)
  lines.push(`invalidated by sealed dependency: ${h.invalidated?.count ?? 0}${h.invalidated?.count ? ` — ${ids(h.invalidated.ids)}` : ''}`)
  lines.push(`entries with harmful feedback: ${h.harmful?.count ?? 0}${h.harmful?.count ? ` — ${ids(h.harmful.ids)}` : ''}`)
  lines.push(`active without tags: ${h.noTags.count}${h.noTags.count ? ` — ${ids(h.noTags.ids)}` : ''}`)
  lines.push(`active without verified_at: ${h.noVerified.count}${h.noVerified.count ? ` — ${ids(h.noVerified.ids)}` : ''}`)
  lines.push(`active with source-like tag: ${h.sourceTagged.count}${h.sourceTagged.count ? ` — ${ids(h.sourceTagged.ids)}` : ''} · without: ${h.sourceTagged.sourceless}`)
  lines.push(`superseded missing superseded_by: ${h.supersede.missingLink}${h.supersede.missingLink ? ` — ${ids(h.supersede.missingLinkIds)}` : ''} · broken links: ${h.supersede.brokenLink}`)
  lines.push(`projects: ${h.projects.map((p) => `${p.key}(${p.count})`).join(', ')}`)
  if (h.otherProjects.length) lines.push(`note: ${h.otherProjects.length} other project key(s) exist besides the configured one`)
  if (h.nearDuplicates.checked) {
    lines.push(`semantic near-neighbour active pairs (cosine ≤ ${h.nearDuplicates.threshold}; review for duplicates — same-topic entries often match): ${h.nearDuplicates.total}${h.nearDuplicates.pairs.length ? ` — ${h.nearDuplicates.pairs.map((p) => `#${p.a}↔#${p.b} d=${p.dist.toFixed(3)}`).join('; ')}` : ''}`)
  } else {
    lines.push('near-duplicate scan skipped (embeddings unavailable or too many vectors)')
  }
  return lines.join('\n')
}

function formatStatus(status, home) {
  const store = status.store
  const backendLine = status.backend === 'sqlite'
    ? `SQLite ${store.path} (WAL, single writer queue)`
    : `MariaDB ${store.version} ${store.charset}/${store.collation} (VECTOR ${store.supportsVector ? 'available' : 'not available'})`
  const emb = status.embedding
  const vectorLine = emb.enabled
    ? `enabled · model=${emb.model} · endpoint=${emb.endpoint}${emb.storedModel ? ` · stored=${emb.storedModel}/${emb.storedDim}` : ''}`
    : 'disabled (text-only mode — recommended to enable for better semantic recall)'
  return [
    `dsh-memory-kit status`,
    `backend: ${status.backend} · ${backendLine}`,
    `project: ${status.project}`,
    `entries: ${status.counts.total} total (active ${status.counts.active}, superseded ${status.counts.superseded}, archived ${status.counts.archived}) · embedded ${status.embeddedRows}`,
    `embedding: ${vectorLine}`,
    `config: ${configPath(home ?? resolveHome())}`,
  ].join('\n')
}

const WRITE_PARAMETERS = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'One line a future session can scan; unique enough to recognize.' },
    body: { type: 'string', description: 'The durable content: what happened, what was decided, why, and what to do next.' },
    kind: { type: 'string', enum: KINDS, description: 'state = current state, decision = long-lived choice, lesson = pitfall or mechanism learned, fact = environment truth.' },
    project: { type: 'string', description: 'Project key; defaults to the configured one.' },
    tags: { type: 'string', description: 'Comma-separated retrieval hints.' },
    status: { type: 'string', description: 'active (default), archived, or superseded.' },
    id: { type: 'number', description: 'Update this existing entry instead of inserting a new one.' },
    supersedes: { type: 'string', description: 'Comma-separated ids this entry replaces; those rows are sealed as superseded and stop appearing in searches.' },
    source: { type: 'string', description: 'Where this came from (file, URL, command, or session); stored as a source:<...> tag.' },
    scope: { type: 'string', description: 'Where/when this applies, e.g. "production only" or a workspace name; stored as a scope:<...> tag.' },
    expires: { type: 'string', description: 'Expiry date (YYYY-MM-DD); after it the entry is treated as STALE. Stored as expires:<...> tag.' },
    dependsOn: { type: 'string', description: 'Comma-separated ids this entry depends on; if one is superseded/archived later this entry is marked stale automatically.' },
  },
  required: ['title', 'body'],
  additionalProperties: false,
}

const SEARCH_PARAMETERS = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Natural-language description of what you are trying to recall; works without embeddings (keywords, tags, substring, Chinese bigrams).' },
    project: { type: 'string', description: 'Restrict to one project key.' },
    kind: { type: 'string', description: 'Restrict to one kind.' },
    limit: { type: 'number', description: 'Rows to return (default 8, max 30).' },
    allProjects: { type: 'boolean', description: 'Search every project, not just the configured one.' },
    hideStale: { type: 'boolean', description: 'Exclude entries that are stale (expired, invalidated, or past their freshness budget). Default false: stale entries are still returned but marked and ranked lower.' },
  },
  required: ['query'],
  additionalProperties: false,
}

const GET_PARAMETERS = {
  type: 'object',
  properties: { id: { type: 'number', description: 'Entry id from a search result.' } },
  required: ['id'],
  additionalProperties: false,
}

const RECENT_PARAMETERS = {
  type: 'object',
  properties: {
    project: { type: 'string', description: 'Project key; defaults to the configured one.' },
    kind: { type: 'string', description: 'Restrict to one kind.' },
    limit: { type: 'number', description: 'Rows to return (default 10, max 50).' },
    includeArchived: { type: 'boolean', description: 'Also list archived entries (default false).' },
  },
  additionalProperties: false,
}

const IDS_PARAMETERS = {
  type: 'object',
  properties: { ids: { type: 'string', description: 'Comma-separated entry ids, e.g. "12,15".' } },
  required: ['ids'],
  additionalProperties: false,
}

const FEEDBACK_PARAMETERS = {
  type: 'object',
  properties: {
    id: { type: 'number', description: 'Memory entry id.' },
    outcome: { type: 'string', enum: ['useful', 'harmful'], description: 'Did the memory help or mislead when used?' },
  },
  required: ['id', 'outcome'],
  additionalProperties: false,
}

const SEAL_PARAMETERS = {
  type: 'object',
  properties: {
    ids: { type: 'string', description: 'Comma-separated entry ids to seal.' },
    mode: { type: 'string', enum: ['superseded', 'archived'], description: 'superseded (default) or archived.' },
    reason: { type: 'string', description: 'Why it was sealed; recorded in tags as sealed:<reason>.' },
  },
  required: ['ids'],
  additionalProperties: false,
}

const COMMIT_PARAMETERS = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'One line a future session can scan.' },
    body: { type: 'string', description: 'The durable content.' },
    kind: { type: 'string', enum: KINDS, description: 'Defaults to note.' },
    project: { type: 'string', description: 'Project key; defaults to the configured one.' },
    tags: { type: 'string', description: 'Comma-separated retrieval hints.' },
    supersedes: { type: 'string', description: 'Comma-separated ids this conclusion replaces.' },
    dedupeDistance: { type: 'number', description: 'Near-duplicate cosine distance cutoff when embeddings are enabled (default 0.15).' },
    source: { type: 'string', description: 'Where this came from; stored as a source:<...> tag.' },
    scope: { type: 'string', description: 'Where/when this applies; stored as a scope:<...> tag.' },
    expires: { type: 'string', description: 'Expiry date (YYYY-MM-DD); after it the entry is treated as STALE.' },
    dependsOn: { type: 'string', description: 'Comma-separated ids this entry depends on; if one is sealed this entry is marked stale automatically.' },
  },
  required: ['title', 'body'],
  additionalProperties: false,
}

const MIGRATE_PARAMETERS = {
  type: 'object',
  properties: {
    dryRun: { type: 'boolean', description: 'Default true: preflight only, writes nothing. Set false to actually copy entries.' },
    conflictPolicy: { type: 'string', enum: ['skip', 'update', 'error'], description: 'What to do when a target id already exists with different content (default skip; never silently overwrites).' },
    batchSize: { type: 'number', description: 'Rows per committed batch (default 100, max 500).' },
    switchAdapter: { type: 'boolean', description: 'After a clean verification, switch the config adapter to mariadb so both tools and the 3D graph read MariaDB.' },
    includeEmbeddings: { type: 'boolean', description: 'Try to copy stored vectors when dimensions are compatible (default true); text always migrates.' },
    sourcePath: { type: 'string', description: 'Optional SQLite source path; defaults to the configured sqlite.path. Source is opened read-only and never deleted.' },
  },
  additionalProperties: false,
}

const IMPORT_PARAMETERS = {
  type: 'object',
  properties: {
    inputPath: { type: 'string', description: 'JSONL file to import (absolute, or relative to the memory-kit home directory).' },
    conflictPolicy: { type: 'string', enum: ['skip', 'update', 'error'], description: 'Default skip; existing rows with different content are kept unless update is chosen.' },
  },
  required: ['inputPath'],
  additionalProperties: false,
}

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

export function apply(ctx, rawConfig = {}) {
  const runtime = createRuntime({ explicitHome: rawConfig?.home })
  const log = (message) => ctx.logger?.info?.(`memory-kit: ${message}`)
  const fail = (message) => ctx.logger?.warn?.(`memory-kit: ${message}`)
  let graphCache = null
  let graphPending = null

  async function readGraph() {
    const current = await runtime.get()
    const cacheMs = Number(current.config.graph?.cacheMs) || 5000
    const stamp = `${current.signature}|${JSON.stringify(current.config.graph)}`
    if (graphCache && graphCache.signature === stamp && Date.now() - graphCache.at < cacheMs) return graphCache.value
    if (graphPending) return graphPending
    graphPending = (async () => {
      const graph = await current.service.buildGraph(current.config.graph)
      const value = {
        ok: true,
        generatedAt: new Date().toISOString(),
        backend: current.service.backend,
        vectorEnabled: current.service.embedder.enabled,
        embeddingModel: current.service.embedder.model || null,
        ...graph,
      }
      graphCache = { at: Date.now(), signature: stamp, value }
      return value
    })()
    try { return await graphPending } finally { graphPending = null }
  }

  ctx.effect(() => {
    const disposers = []
    const register = (definition) => disposers.push(ctx.tools.register(definition))

    register({
      name: 'memory_write',
      description: 'Store one durable memory in the configured backend (MariaDB 11.8.8 by default; SQLite only for legacy configs). Works in text-only mode; when embeddings are configured it also stores a vector for semantic recall. Use it for state, decisions, lessons, and environment facts worth recalling in later sessions.',
      parameters: WRITE_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const options = args ?? {}
        const current = await runtime.get()
        const result = await current.service.write(options)
        const lines = [`${result.inserted ? 'stored' : 'updated'} #${result.id} (${options.kind ?? 'note'}, ${options.project?.trim() || current.config.project})${result.sealed ? `; sealed ${result.sealed} older entr(ies) as superseded` : ''}`]
        if (!result.embeddingUsed) lines.push('embedding: not stored (text-only mode)')
        if (result.warning) lines.push(`note: ${result.warning}`)
        if (result.nearby) lines.push(`note: similar active entry #${result.nearby.id} (d=${Number(result.nearby.dist).toFixed(3)}): ${result.nearby.title} — review for conflict; if it is outdated, supersede it`)
        return lines.join('\n')
      },
    })

    register({
      name: 'memory_search',
      description: 'Recall from the memory base. With embeddings configured: semantic top-k plus literal (LIKE) matches. Without embeddings: keyword / substring / tag / Chinese-bigram text search, no vector model required. Returns id, kind, age/staleness, title and snippet; call memory_get for the full body.',
      parameters: SEARCH_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.search(args ?? {})
        return formatSearch(result, current.config)
      },
    })

    register({
      name: 'memory_get',
      description: 'Read one memory entry in full by id (even sealed/superseded/archived entries).',
      parameters: GET_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const id = Number(args?.id)
        if (!Number.isFinite(id)) throw new Error('id is required')
        const current = await runtime.get()
        const row = await current.service.getEntry(id)
        if (!row) throw new Error(`no memory entry #${id}`)
        return formatGet(row)
      },
    })

    register({
      name: 'memory_recent',
      description: 'List the newest memory entries (state and facts first) without a semantic query.',
      parameters: RECENT_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const options = args ?? {}
        const current = await runtime.get()
        const result = await current.service.recent(options)
        if (!result.rows.length) return `no memory entries for ${result.project}`
        return [`${result.rows.length} newest entr(ies) in ${result.project}`, ...result.rows.map((row) => rowLine(row, '', current.config))].join('\n')
      },
    })

    register({
      name: 'memory_seal',
      description: 'Seal memories that are wrong, replaced, or out of date so they stop appearing in any search. Use mode="superseded" when a newer entry replaces them, mode="archived" when simply retired.',
      parameters: SEAL_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const options = args ?? {}
        const current = await runtime.get()
        const result = await current.service.seal(options.ids, options.mode, options.reason)
        return `sealed ${result.changed} entr(ies) as ${result.mode}: ${result.ids.join(', ')}`
      },
    })

    register({
      name: 'memory_verify',
      description: 'Mark memories as re-checked now, so their freshness clock restarts instead of being ranked as old.',
      parameters: IDS_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.verify(args?.ids)
        return `re-verified ${result.changed} entr(ies): ${result.ids.join(', ')}`
      },
    })

    register({
      name: 'memory_feedback',
      description: 'Record whether a memory helped or misled after it was used (usage counters used_ok/used_fail stored in tags). Harmful feedback lowers the entry in semantic ranking.',
      parameters: FEEDBACK_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.feedback(args?.id, args?.outcome)
        return `feedback recorded on #${result.id}: useful=${result.usedOk} harmful=${result.usedFail}`
      },
    })

    register({
      name: 'memory_stale',
      description: 'List active memories that have outlived their freshness budget, so they can be re-verified or sealed. Volatile kinds (state/fact/note) expire sooner than decisions and lessons.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Rows to return (default 20, max 50).' },
          project: { type: 'string', description: 'Restrict to one project key.' },
        },
        additionalProperties: false,
      },
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.stale(args ?? {})
        if (!result.rows.length) return `no stale memories in ${result.project}`
        return [
          `${result.rows.length} stale entr(ies) in ${result.project} — re-verify with memory_verify or retire with memory_seal`,
          ...result.rows.map(({ row, age_days }) => rowLine({ ...row, snippet: row.body, age_days }, '', current.config)),
        ].join('\n')
      },
    })

    register({
      name: 'memory_commit',
      description: 'Store a durable conclusion with automatic de-duplication when embeddings are configured: a near-identical active entry is updated instead of adding a second copy. Without embeddings it stores normally and notes that dedupe was skipped.',
      parameters: COMMIT_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.commit(args ?? {})
        if (result.merged) {
          return `merged into #${result.id} (d=${Number(result.distance).toFixed(3)}) — existing entry updated instead of duplicated${result.warning ? `\nnote: ${result.warning}` : ''}`
        }
        return `stored #${result.id}${result.sealed ? `; sealed ${result.sealed} older entr(ies)` : ''}${result.dedupeSkipped ? ' · dedupe skipped (no embeddings; text-only)' : ''}${result.warning ? `\nnote: ${result.warning}` : ''}${result.nearby ? `\nnote: similar active entry #${result.nearby.id} (d=${Number(result.nearby.dist).toFixed(3)}): ${result.nearby.title} — review for conflict; if it is outdated, supersede it` : ''}`
      },
    })

    register({
      name: 'memory_status',
      description: 'Show which memory backend is active (MariaDB 11.8.8 by default, or a legacy SQLite data source), entry counts, whether embeddings are configured, and the current project/config path. Useful before/after migration.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: textOutput,
      async execute() {
        const current = await runtime.get()
        const status = await current.service.status()
        return formatStatus(status, current.home)
      },
    })

    register({
      name: 'memory_health',
      description: 'Read-only health check of the memory base: stale/expired/invalidated active entries, entries without tags or verified_at, entries without a source-like tag, superseded entries missing a superseded_by link, project key drift, harmful feedback, and near-duplicate active entries (when embeddings are available). Never modifies data.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max ids listed per category (default 10, max 50).' },
          project: { type: 'string', description: 'Project key; defaults to the configured one.' },
        },
        additionalProperties: false,
      },
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const health = await current.service.health(args ?? {})
        return formatHealth(health)
      },
    })

    register({
      name: 'memory_backfill',
      description: 'Compute embeddings for memory entries that do not have one (or for all entries with force:true) using the configured embedding endpoint/model. For MariaDB this adds a VECTOR(dim) column when needed (requires MariaDB >= 11.8 LTS). Text-only data stays usable meanwhile.',
      parameters: {
        type: 'object',
        properties: {
          force: { type: 'boolean', description: 'Re-embed every entry, including those that already have a vector (default false).' },
          batchSize: { type: 'number', description: 'Entries per embedding request (default 20, max 100).' },
        },
        additionalProperties: false,
      },
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await current.service.backfill(args ?? {})
        const lines = [
          `backfill complete: embedded ${result.embedded}/${result.selected} selected (${result.total} total) · model=${result.model}`,
        ]
        if (result.skipped) lines.push(`not embedded: ${result.skipped}`)
        for (const failure of result.failures.slice(0, 5)) lines.push(`failed ids ${failure.ids.join(', ')}: ${failure.error}`)
        if (result.failures.length > 5) lines.push(`… and ${result.failures.length - 5} more failure(s)`)
        return lines.join('\n')
      },
    })

    register({
      name: 'memory_migrate',
      description: 'Agent-driven SQLite → MariaDB memory migration. Preflight by default (dryRun:true writes nothing); set dryRun:false to copy all fields (ids, project, kind, title, body, tags, status, superseded_by, verified_at, session_tag, created_at, updated_at). Works without vectors; with vectors copies them only when dimensions fit, else skips and can backfill later. Source SQLite stays read-only and is never deleted. On clean verification set switchAdapter:true; MariaDB credentials are read from config env/passwordFile, never from tool arguments. Per-batch commits + hashes make reruns idempotent.',
      parameters: MIGRATE_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await runMigration(current, args ?? {})
        return result.lines.join('\n')
      },
    })

    register({
      name: 'memory_export',
      description: 'Export every memory entry (including superseded/archived) to a UTF-8 JSONL file for backup or moving machines. No credentials are written. Path is absolute or relative to the memory-kit home directory.',
      parameters: {
        type: 'object',
        properties: {
          outputPath: { type: 'string', description: 'Destination JSONL file path.' },
          includeEmbeddings: { type: 'boolean', description: 'Include stored vectors when present (default true).' },
        },
        required: ['outputPath'],
        additionalProperties: false,
      },
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await exportJsonl(current.service, args.outputPath, { includeEmbeddings: args.includeEmbeddings !== false, home: current.home })
        return `exported ${result.count} entr(ies)${result.withEmbeddings ? ` (${result.withEmbeddings} with vectors)` : ''} → ${result.path}`
      },
    })

    register({
      name: 'memory_import',
      description: 'Import memory entries from a JSONL file (produced by memory_export or hand-written with the same fields) into the active backend. Ids are preserved; existing ids with different content are kept by default (conflictPolicy skip); use update or error explicitly.',
      parameters: IMPORT_PARAMETERS,
      output: textOutput,
      async execute(args) {
        const current = await runtime.get()
        const result = await importJsonl(current.service, args.inputPath, { conflictPolicy: args.conflictPolicy, home: current.home })
        return `imported ${result.count} line(s): inserted ${result.inserted}, updated ${result.updated}, identical ${result.identical}${result.conflicts.length ? `, conflicts kept ${result.conflicts.length} (ids: ${result.conflicts.slice(0, 12).join(', ')})` : ''}`
      },
    })

    const buildWorkbenchState = async () => {
      const loaded = loadConfig({ explicitHome: rawConfig?.home })
      const { config } = loaded
      const state = {
        ok: true,
        generatedAt: new Date().toISOString(),
        kit: {
          adapter: config.adapter, home: loaded.home, configFile: loaded.file, project: config.project,
          host: config.mariadb?.host || '', port: config.mariadb?.port || 3306,
          user: config.mariadb?.user || '', database: config.mariadb?.database || '',
          adminUser: config.mariadb?.adminUser || 'root',
          embedding: {
            enabled: embeddingEnabled(config),
            endpoint: config.embedding?.endpoint || '',
            model: config.embedding?.model || '',
          },
        },
        memory: { ok: false },
        projects: { ok: true, supported: false, items: [] },
        server: { reachable: false },
      }
      try {
        const current = await runtime.get()
        const status = await current.service.status()
        const rows = (await current.service.store.listEntries())
          .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
          .slice(0, 10)
          .map((row) => ({
            id: row.id, kind: row.kind, status: row.status, project: row.project,
            title: row.title, updated_at: row.updated_at, hasEmbedding: Boolean(row.embedding),
          }))
        state.memory = {
          ok: true, backend: status.backend, project: status.project, counts: status.counts,
          embeddedRows: status.embeddedRows, embedding: status.embedding, store: status.store, recent: rows,
        }
        try {
          const store = current.service.store
          const supported = typeof store.listProjects === 'function' && typeof store.projectStats === 'function'
          if (supported) {
            const [projectRows, projectStats] = await Promise.all([store.listProjects(), store.projectStats()])
            state.projects = { ok: true, supported: true, items: buildProjectViews(projectRows, projectStats) }
          } else {
            state.projects = { ok: true, supported: false, items: [], note: '项目主数据需要 MariaDB 记忆库；当前后端为旧 SQLite 数据源。' }
          }
        } catch (projectError) {
          state.projects = { ok: false, supported: true, items: [], error: String(projectError?.message ?? projectError) }
        }
      } catch (error) {
        state.memory = { ok: false, error: String(error?.message ?? error), hint: MARIADB_INSTALL_HINT }
      }
      try {
        state.server = await serverOverview(config)
      } catch (error) {
        state.server = { reachable: false, error: String(error?.message ?? error) }
      }
      return state
    }

    // 「记忆系统管理」工作台：读取记忆系统状态 + 管理 MariaDB 实例（建库/建账号/授权/切换记忆库）。
    // 写操作走管理连接并需要 DSH 登录态（auth: 'required'）。
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: WORKBENCH_PATH,
      auth: 'required',
      handler: async (req, res) => {
        if (req.method === 'GET') {
          try {
            sendJson(res, 200, await buildWorkbenchState())
          } catch (error) {
            fail(`workbench failed: ${error.message}`)
            sendJson(res, 503, { ok: false, error: error.message })
          }
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'GET, POST')
          res.end()
          return
        }
        try {
          const loaded = loadConfig({ explicitHome: rawConfig?.home })
          const body = await readJsonBody(req)
          const action = String(body.action ?? '').trim()
          let result
          // Safety: a live, already-bound memory database must not be repointed by a stray click or
          // a stale browser tab. Rebinding to a different database from the workbench is refused
          // unless the caller explicitly passes confirm:true; recovery (current binding not
          // usable) stays possible so a broken setup is never locked out.
          const guardRebind = async (targetDatabase) => {
            const currentDb = String(loaded.config?.mariadb?.database ?? '').trim()
            const target = String(targetDatabase ?? '').trim()
            if (!currentDb || !target || currentDb === target) return
            let live = false
            try { await runtime.get(); live = true } catch { live = false }
            if (live && body.confirm !== true) {
              throw new Error(`已绑定记忆库 ${currentDb}：为避免误操作，工作台不会把记忆库切换到 ${target}。现有配置与数据未改动；如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database（或明确传 confirm:true）。`)
            }
          }
          switch (action) {
            case 'db-create':
              if (String(body.username ?? '').trim() || String(body.password ?? '')) {
                result = await createDatabaseWithAccount(loaded.config, loaded.home, {
                  name: body.name, collation: body.collation, initSchema: body.initSchema !== false,
                  username: body.username, password: body.password, mode: body.mode,
                })
              } else {
                result = await createDatabase(loaded.config, { name: body.name, collation: body.collation, initSchema: body.initSchema !== false })
              }
              break
            case 'user-create':
              if (body.switchKit) await guardRebind(body.database)
              result = await createAccount(loaded.config, loaded.home, {
                user: body.user, host: body.host, database: body.database, mode: body.mode,
                password: body.password, switchKit: Boolean(body.switchKit),
              })
              break
            case 'kit-use':
              await guardRebind(body.database)
              result = await useDatabase(loaded.config, loaded.home, { database: body.database, user: body.user, passwordFile: body.passwordFile })
              break
            case 'project-save': {
              const current = await runtime.get()
              const store = current.service.store
              if (typeof store.saveProject !== 'function') throw new Error('当前记忆后端不支持项目主数据（需要 MariaDB 记忆库）')
              const saved = await store.saveProject(normalizeProjectInput(body.project ?? body))
              result = { ok: true, message: `项目「${saved.name}」已保存（${saved.key}）`, project: saved }
              break
            }
            default:
              throw new Error(`unknown action: ${action || '(empty)'}`)
          }
          sendJson(res, 200, result)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: GRAPH_PATH,
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        try {
          sendJson(res, 200, await readGraph())
        } catch (error) {
          fail(`graph failed: ${error.message}`)
          sendJson(res, 503, { ok: false, error: error.message })
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: ENTRY_PATH,
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        const url = new URL(req.url ?? '/', 'http://localhost')
        const id = Number(url.searchParams.get('id'))
        if (!Number.isInteger(id) || id <= 0) {
          sendJson(res, 400, { ok: false, error: 'id must be a positive integer' })
          return
        }
        try {
          const current = await runtime.get()
          const row = await current.service.getEntry(id)
          if (!row) {
            sendJson(res, 404, { ok: false, error: `no entry ${id}` })
            return
          }
          sendJson(res, 200, {
            ok: true,
            entry: {
              ...row,
              tags: normalizeTags(row.tags),
              embedding: undefined,
            },
          })
        } catch (error) {
          fail(`entry ${id} failed: ${error.message}`)
          sendJson(res, 503, { ok: false, error: error.message })
        }
      },
    }))

    return () => {
      for (const dispose of disposers.reverse()) {
        try { dispose?.() } catch { /* already gone */ }
      }
      runtime.close().catch(() => {})
    }
  }, 'dsh-memory-kit')

  const loaded = loadConfig({ explicitHome: rawConfig?.home })
  log(`ready (lazy) · adapter=${loaded.config.adapter} · embeddings=${embeddingEnabled(loaded.config) ? loaded.config.embedding.model : 'off (text-only)'} · config=${configPath(loaded.home)}`)
}
