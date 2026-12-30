/**
 * Real MariaDB integration tests. They run only when an explicit, disposable
 * test instance is provided:
 *
 *   MEMORY_KIT_TEST_MARIADB_HOST=127.0.0.1
 *   MEMORY_KIT_TEST_MARIADB_PORT=3306
 *   MEMORY_KIT_TEST_MARIADB_USER=...
 *   MEMORY_KIT_TEST_MARIADB_DATABASE=...        (a scratch database!)
 *   MEMORY_KIT_MARIADB_PASSWORD=...             (the configured passwordEnv)
 *
 * The target tables are DROPPED and recreated by these tests. Never point them
 * at a database that holds data you care about.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import mysql from 'mysql2/promise'
import { loadConfig, saveConfig } from '../lib/config.js'
import { MemoryService, createRuntime } from '../lib/service.js'
import { MariaDbStore as DirectMariaDbStore } from '../lib/mariadb-store.js'
import { runMigration } from '../lib/migrate.js'
import { contentHash } from '../lib/util.js'
import { startMockEmbed } from './helpers/mock-embed.mjs'

const MDB = process.env.MEMORY_KIT_TEST_MARIADB_HOST
  ? {
      host: process.env.MEMORY_KIT_TEST_MARIADB_HOST,
      port: Number(process.env.MEMORY_KIT_TEST_MARIADB_PORT || 3306),
      user: process.env.MEMORY_KIT_TEST_MARIADB_USER || 'mk_test',
      database: process.env.MEMORY_KIT_TEST_MARIADB_DATABASE || 'dsh_memory_kit_test',
    }
  : null
const SKIP = MDB ? false : 'set MEMORY_KIT_TEST_MARIADB_HOST (and credentials) to run real MariaDB tests'
const PASSWORD_ENV = 'MEMORY_KIT_MARIADB_PASSWORD'

function mdbFields() {
  return {
    host: MDB.host, port: MDB.port, user: MDB.user, database: MDB.database,
    passwordEnv: PASSWORD_ENV, passwordFile: '',
    connectTimeoutMs: 5000, queryTimeoutMs: 10000,
  }
}

async function resetTarget() {
  const conn = await mysql.createConnection({
    host: MDB.host, port: MDB.port, user: MDB.user, database: MDB.database,
    password: process.env[PASSWORD_ENV],
  })
  try {
    await conn.query('DROP TABLE IF EXISTS memory_entries')
    await conn.query('DROP TABLE IF EXISTS memory_kit_meta')
  } finally {
    await conn.end()
  }
}

function makeHome(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

async function seedTextSource(service) {
  const store = service.store
  await store.writeEntry({
    project: 'alpha', kind: 'decision', title: '旧决定：SQLite 默认',
    body: '早期决定是只用本地 SQLite 单文件，不依赖外部服务。',
    tags: 'sqlite,迁移,中文', status: 'active', superseded_by: null,
    verified_at: '2026-12-01T01:02:03.456Z', session_tag: 'sess-a', embedding: null,
    created_at: '2026-11-20T10:00:00.123Z', updated_at: '2026-12-01T01:02:03.456Z',
  })
  await store.writeEntry({
    project: 'alpha', kind: 'decision', title: '新决定：继续 SQLite',
    body: '新的决定保留 SQLite 默认后端，并允许以后迁移到 MariaDB。',
    tags: 'sqlite,决策,中文', status: 'active', superseded_by: null,
    verified_at: '2026-12-02T02:03:04.567Z', session_tag: 'sess-a', embedding: null,
    created_at: '2026-12-02T02:03:04.567Z', updated_at: '2026-12-02T02:03:04.567Z',
  }, { replacedIds: [1] })
  await store.writeEntry({
    project: 'alpha', kind: 'note', title: '归档笔记',
    body: '这条已经归档，只在查档时可见。',
    tags: '归档,中文', status: 'archived', superseded_by: null,
    verified_at: null, session_tag: 'sess-b', embedding: null,
    created_at: '2026-10-05T05:06:07.008Z', updated_at: '2026-11-01T00:00:00.000Z',
  })
  await store.writeEntry({
    project: 'beta', kind: 'fact', title: 'SQLite 迁移到 MariaDB',
    body: '支持字段完整保留与幂等重跑。',
    tags: 'sqlite,迁移', status: 'active', superseded_by: null,
    verified_at: '2026-12-03T03:03:03.003Z', session_tag: null, embedding: null,
    created_at: '2026-12-03T03:03:03.003Z', updated_at: '2026-12-03T03:03:03.003Z',
  })
}

test('MariaDB adapter + agent migration: dry-run, text-only apply, idempotent rerun, switch adapter', { skip: SKIP }, async (t) => {
  await resetTarget()
  const home = makeHome('dsh-mk-mdb-')
  let runtime
  t.after(async () => {
    if (typeof runtime?.close === 'function') await runtime.close().catch(() => {})
    await resetTarget().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })

  const loaded = loadConfig({ home })
  const config = { ...loaded.config, adapter: 'sqlite', project: 'alpha', mariadb: { ...loaded.config.mariadb, ...mdbFields() } }
  saveConfig(home, config)
  const sourceService = new MemoryService(config)
  await sourceService.init()
  await seedTextSource(sourceService)
  const sourceRows = await sourceService.store.listEntries()
  await sourceService.close()
  assert.equal(sourceRows.length, 4)
  assert.equal(sourceRows[0].status, 'superseded')
  assert.equal(sourceRows[0].superseded_by, 2)
  assert.equal(sourceRows[2].status, 'archived')
  assert.equal(sourceService.embedder.enabled, false)

  runtime = { config, home }
  // Dry-run is the default and must write nothing at all (not even tables).
  const preflight = await runMigration(runtime, { batchSize: 2 })
  assert.equal(preflight.ok, true)
  assert.equal(preflight.dryRun, true)
  assert.equal(preflight.report.sourceRows, 4)
  assert.equal(preflight.report.wouldInsert, 4)
  assert.equal(preflight.report.identical, 0)
  assert.deepEqual(preflight.report.conflicts, [])
  assert.equal(preflight.report.vectorMode, 'none')
  assert.match(preflight.lines.join('\n'), /dry-run，未写入任何内容/)
  assert.match(preflight.lines.join('\n'), /无向量/)
  const probeStore = new DirectMariaDbStore(config)
  const afterPreflight = await probeStore.probe()
  await probeStore.close()
  assert.equal(afterPreflight.hasEntriesTable, false, 'dry-run must not create memory_entries')
  assert.equal(afterPreflight.hasMetaTable, false, 'dry-run must not create memory_kit_meta')

  // Text-only apply in batches; target table must NOT get a VECTOR column.
  const applied = await runMigration(runtime, { dryRun: false, batchSize: 2 })
  assert.equal(applied.ok, true)
  assert.equal(applied.dryRun, false)
  const r = applied.report
  assert.equal(r.inserted, 4)
  assert.equal(r.updated, 0)
  assert.equal(r.identical, 0)
  assert.deepEqual(r.conflicts, [])
  assert.equal(r.matched, 4)
  assert.deepEqual(r.missing, [])
  assert.deepEqual(r.mismatched, [])
  assert.equal(r.vectorMode, 'none')
  assert.equal(r.vectorOk, true)
  assert.equal(r.fullyTransferred, true)
  assert.equal(r.switched, false, 'switchAdapter:false must not switch')
  assert.equal(r.target.hasEmbedding, false, 'text-only MariaDB table must not have VECTOR column')
  assert.equal(r.target.supportsVector, true)
  assert.equal(fs.existsSync(path.join(home, 'memory.sqlite')), true, 'source SQLite is kept')

  const direct = new DirectMariaDbStore({ ...config, adapter: 'mariadb' })
  const migrated = await direct.listEntries()
  assert.equal(migrated.length, 4)
  for (const sourceRow of sourceRows) {
    const targetRow = migrated.find((row) => row.id === sourceRow.id)
    assert.ok(targetRow, `missing target row ${sourceRow.id}`)
    assert.equal(contentHash(targetRow), contentHash(sourceRow), `row ${sourceRow.id} must preserve every text/timestamp field`)
    assert.equal(targetRow.embedding, null)
  }
  const oldRow = migrated.find((row) => row.id === 1)
  assert.equal(oldRow.status, 'superseded')
  assert.equal(oldRow.superseded_by, 2)
  assert.equal(oldRow.tags, 'sqlite,迁移,中文')
  assert.equal(oldRow.verified_at, '2026-12-01T01:02:03.456Z')
  assert.equal(oldRow.created_at, '2026-11-20T10:00:00.123Z')
  assert.equal(oldRow.updated_at, '2026-12-01T01:02:03.456Z')
  assert.equal(oldRow.session_tag, 'sess-a')
  const archivedRow = migrated.find((row) => row.id === 3)
  assert.equal(archivedRow.status, 'archived')
  assert.equal(archivedRow.verified_at, null)
  assert.equal(archivedRow.created_at, '2026-10-05T05:06:07.008Z')
  assert.equal(archivedRow.session_tag, 'sess-b')
  await direct.close()

  // Rerun is idempotent: every row already matches by content hash.
  const again = await runMigration(runtime, { dryRun: false, batchSize: 3 })
  assert.equal(again.ok, true)
  assert.equal(again.report.inserted, 0)
  assert.equal(again.report.updated, 0)
  assert.equal(again.report.identical, 4)
  assert.equal(again.report.fullyTransferred, true)

  // Switch only now, and let a fresh runtime pick the saved adapter up.
  const switched = await runMigration(runtime, { dryRun: false, switchAdapter: true })
  assert.equal(switched.ok, true)
  assert.equal(switched.report.switched, true)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).adapter, 'mariadb')

  const liveRuntime = createRuntime({ explicitHome: home })
  runtime = liveRuntime
  const { service } = await liveRuntime.get()
  assert.equal(service.backend, 'mariadb')
  const status = await service.status()
  assert.equal(status.store.entriesCount, 4, 'status must report a fresh row count after writes')
  assert.equal(status.store.hasEmbedding, false)
  const search = await service.search({ query: 'SQLite 迁移', allProjects: true })
  assert.equal(search.mode, 'text-only')
  assert.ok(search.results.some((item) => item.row.id === 4))
  assert.ok(!search.results.some((item) => [1, 3].includes(item.row.id)), 'superseded/archived rows never appear in search')
  const chinese = await service.search({ query: '中文' })
  assert.ok(chinese.results.some((item) => item.row.id === 2))
  assert.ok(!chinese.results.some((item) => item.row.id === 1), 'superseded row is excluded from Chinese keyword search')
  const got = await service.getEntry(3)
  assert.equal(got.title, '归档笔记')
  const graph = await service.buildGraph()
  assert.equal(graph.stats.entries, 4)
  assert.equal(graph.stats.superseded, 1)
  assert.equal(graph.stats.archived, 1)
  assert.ok(graph.edges.some((edge) => edge.kind === 'supersede' && [edge.a, edge.b].sort().join(',') === '1,2'))
  assert.equal(graph.stats.embedded, 0)
})

test('migration conflicts: error writes nothing, skip preserves target, update completes and allows switch', { skip: SKIP }, async (t) => {
  await resetTarget()
  const home = makeHome('dsh-mk-mdb-conflict-')
  let runtime
  t.after(async () => {
    if (typeof runtime?.close === 'function') await runtime.close().catch(() => {})
    await resetTarget().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })
  const loaded = loadConfig({ home })
  const config = { ...loaded.config, adapter: 'sqlite', mariadb: { ...loaded.config.mariadb, ...mdbFields() } }
  saveConfig(home, config)

  const source = new MemoryService(config)
  await source.init()
  const base = { project: 'default', kind: 'note', tags: 'conflict', status: 'active', superseded_by: null, verified_at: '2026-12-10T00:00:00.000Z', session_tag: null, embedding: null }
  await source.store.importEntries([{ ...base, id: 1, title: '源标题一', body: '源正文一', created_at: '2026-12-10T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z' }], { conflictPolicy: 'error' })
  await source.store.importEntries([{ ...base, id: 2, title: '只存在源二', body: '源正文二', created_at: '2026-12-10T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z' }], { conflictPolicy: 'error' })
  await source.store.importEntries([{ ...base, id: 3, title: '只存在源三', body: '源正文三', created_at: '2026-12-10T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z' }], { conflictPolicy: 'error' })
  await source.close()

  // Target already owns id=1 with different text.
  const targetSeed = new MemoryService({ ...config, adapter: 'mariadb', mariadb: { ...config.mariadb, ...mdbFields() } })
  await targetSeed.init()
  await targetSeed.store.importEntries([{ ...base, id: 1, title: '目标原有标题', body: '目标原有正文', created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z' }], { conflictPolicy: 'error' })
  await targetSeed.close()

  runtime = { config, home }
  const preflight = await runMigration(runtime, {})
  assert.deepEqual(preflight.report.conflicts, [1])
  assert.equal(preflight.report.wouldInsert, 2)
  assert.equal(preflight.report.identical, 0)
  assert.match(preflight.lines.join('\n'), /冲突 1/)
  const target = () => new DirectMariaDbStore({ ...config, adapter: 'mariadb' })
  let probe = target()
  let rows = await probe.listEntries()
  assert.equal(rows.length, 1, 'dry-run with conflicts must not write')
  assert.equal(rows[0].title, '目标原有标题')
  await probe.close()

  await assert.rejects(
    () => runMigration(runtime, { dryRun: false, conflictPolicy: 'error' }),
    /1 conflicting target entr\(ies\).*nothing was written/,
  )
  probe = target()
  rows = await probe.listEntries()
  assert.equal(rows.length, 1, 'conflictPolicy:error must fail before inserting any row')
  assert.equal(rows[0].title, '目标原有标题')
  assert.equal(await probe.getMeta('migration_status'), null)
  await probe.close()

  const skipped = await runMigration(runtime, { dryRun: false, conflictPolicy: 'skip', switchAdapter: true })
  assert.equal(skipped.ok, false, 'skipped conflicts mean the migration is not fully transferred')
  assert.equal(skipped.report.inserted, 2)
  assert.deepEqual(skipped.report.conflicts, [1])
  assert.equal(skipped.report.fullyTransferred, false)
  assert.equal(skipped.report.switched, false)
  assert.match(skipped.report.switchSkippedReason, /不能切换/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).adapter, 'sqlite', 'conflicted migration must not switch adapter')
  probe = target()
  rows = await probe.listEntries()
  assert.equal(rows.length, 3)
  assert.equal(rows.find((row) => row.id === 1).title, '目标原有标题')
  assert.equal(rows.find((row) => row.id === 2).title, '只存在源二')
  assert.equal(rows.find((row) => row.id === 3).title, '只存在源三')
  await probe.close()

  const updated = await runMigration(runtime, { dryRun: false, conflictPolicy: 'update', switchAdapter: true })
  assert.equal(updated.ok, true)
  assert.equal(updated.report.inserted, 0)
  assert.equal(updated.report.updated, 1)
  assert.equal(updated.report.identical, 2)
  assert.deepEqual(updated.report.conflicts, [])
  assert.equal(updated.report.fullyTransferred, true)
  assert.equal(updated.report.switched, true)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).adapter, 'mariadb')
  probe = target()
  const fixed = await probe.getEntry(1)
  assert.equal(fixed.title, '源标题一')
  assert.equal(fixed.body, '源正文一')
  await probe.close()
})

test('vectors: text-only copy -> backfill, same-dim copy, different-dim target skips vectors but keeps text', { skip: SKIP }, async (t) => {
  await resetTarget()
  const home = makeHome('dsh-mk-mdb-vec-')
  const server = await startMockEmbed()
  let runtime
  t.after(async () => {
    if (typeof runtime?.close === 'function') await runtime.close().catch(() => {})
    await server.close().catch(() => {})
    await resetTarget().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })
  const loaded = loadConfig({ home })
  const embedding = { ...loaded.config.embedding, endpoint: server.url, model: 'mock-embed-4', dimensions: 4, timeoutMs: 5000 }
  const config = { ...loaded.config, adapter: 'sqlite', embedding, mariadb: { ...loaded.config.mariadb, ...mdbFields() } }
  saveConfig(home, config)

  const source = new MemoryService(config)
  await source.init()
  const a = await source.write({ title: '语义记忆甲', body: '同义改写也能找到。', kind: 'note', tags: 'semantic' })
  const b = await source.write({ title: 'SQLite 本地记忆', body: '离线单文件，零配置。', kind: 'fact', tags: 'sqlite' })
  const c = await source.write({ title: '语义记忆乙', body: '跨措辞召回。', kind: 'note', tags: 'semantic' })
  assert.equal(a.embeddingUsed, true)
  assert.equal(b.embeddingUsed, true)
  assert.equal(c.embeddingUsed, true)
  const sourceRows = await source.store.listEntries()
  assert.equal(sourceRows.length, 3)
  assert.ok(sourceRows.every((row) => row.embedding?.length === 4))
  await source.close()

  runtime = { config, home }

  // 1) includeEmbeddings:false migrates every text field, leaves vectors behind.
  const textOnly = await runMigration(runtime, { dryRun: false, includeEmbeddings: false })
  assert.equal(textOnly.ok, true)
  assert.equal(textOnly.report.vectorMode, 'skipped')
  assert.equal(textOnly.report.sourceVectors, 3)
  assert.equal(textOnly.report.targetVectorCount, 0)
  assert.equal(textOnly.report.vectorOk, true)
  assert.equal(textOnly.report.target.hasEmbedding, false)
  assert.equal(textOnly.report.matched, 3)

  // Backfill on MariaDB: adds VECTOR(4) lazily and fills all rows via the mock embedding server.
  const mdbService = new MemoryService({ ...config, adapter: 'mariadb' })
  await mdbService.init()
  assert.equal(mdbService.store.info.hasEmbedding, false)
  const filled = await mdbService.backfill({ batchSize: 2 })
  assert.equal(filled.total, 3)
  assert.equal(filled.selected, 3)
  assert.equal(filled.embedded, 3)
  assert.deepEqual(filled.failures, [])
  assert.equal(mdbService.store.info.hasEmbedding, true)
  assert.equal(mdbService.store.info.vectorDim, 4)
  const semantic = await mdbService.search({ query: '近义词替换' })
  assert.equal(semantic.mode, 'semantic+literal')
  assert.ok(semantic.semanticCount >= 2)
  assert.ok(semantic.results.some((item) => item.row.id === a.id || item.row.id === c.id))
  assert.equal(await mdbService.store.getMeta('embedding_model'), 'mock-embed-4')
  assert.equal(await mdbService.store.getMeta('embedding_dim'), '4')
  const backedUp = await mdbService.store.listEntries()
  assert.ok(backedUp.every((row) => row.embedding?.length === 4))
  await mdbService.close()

  // 2) Fresh target + includeEmbeddings:true copies the vectors into a new VECTOR(4) column.
  await resetTarget()
  const copied = await runMigration(runtime, { dryRun: false })
  assert.equal(copied.ok, true)
  assert.equal(copied.report.vectorMode, 'copy')
  assert.equal(copied.report.targetVectorCount, 3)
  assert.equal(copied.report.vectorOk, true)
  assert.equal(copied.report.target.hasEmbedding, true)
  assert.equal(copied.report.target.vectorDim, 4)
  assert.equal(copied.report.switched, false)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).adapter, 'sqlite', 'switchAdapter:false must not change config')
  const target = new DirectMariaDbStore({ ...config, adapter: 'mariadb' })
  const targetRows = await target.listEntries()
  assert.equal(targetRows.length, 3)
  for (const sourceRow of sourceRows) {
    const targetRow = targetRows.find((row) => row.id === sourceRow.id)
    assert.deepEqual(targetRow.embedding, sourceRow.embedding, `vector ${sourceRow.id} should be copied exactly`)
    assert.equal(contentHash(targetRow), contentHash(sourceRow))
  }
  assert.equal(await target.getMeta('embedding_model'), 'mock-embed-4')
  assert.equal(await target.getMeta('embedding_dim'), '4')
  await target.close()

  // 3) Target already has VECTOR(2): vectors of 4 dims are skipped, text still migrates, nothing is switched.
  await resetTarget()
  const mismatchTarget = new DirectMariaDbStore({ ...config, adapter: 'mariadb' })
  await mismatchTarget.init({ vectorDim: 2 })
  await mismatchTarget.close()
  const mismatch = await runMigration(runtime, { dryRun: false, switchAdapter: true })
  assert.equal(mismatch.ok, true)
  assert.equal(mismatch.report.vectorMode, 'skipped')
  assert.match(mismatch.report.vectorReason, /VECTOR\(2\).*4-dim/)
  assert.equal(mismatch.report.matched, 3)
  assert.equal(mismatch.report.inserted, 3)
  // A skipped vector set is still a fully migrated *text* database; the helper allows switching in this case.
  assert.equal(mismatch.report.target.hasEmbedding, true)
  assert.equal(mismatch.report.target.vectorDim, 2)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).adapter, 'mariadb')
  const dimCheck = new DirectMariaDbStore({ ...config, adapter: 'mariadb' })
  const mismatchRows = await dimCheck.listEntries()
  assert.equal(mismatchRows.length, 3)
  assert.ok(mismatchRows.every((row) => row.embedding === null), 'vectors that do not fit the target column must not be written')
  assert.ok(mismatchRows.every((row) => row.title.length > 0 && row.body.length > 0))
  await dimCheck.close()
})
