import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../lib/config.js'
import { MemoryService } from '../lib/service.js'
import { exportJsonl, importJsonl } from '../lib/transfer.js'
import { contentHash } from '../lib/util.js'

// 这些用例覆盖旧 SQLite 数据源（仅迁移兼容路径）；新用户的默认后端是 MariaDB。
process.env.DSH_MEMORY_KIT_ADAPTER = 'sqlite'

async function makeService() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mk-core-'))
  const { config } = loadConfig({ home })
  const service = new MemoryService(config)
  await service.init()
  return { home, config, service }
}

test('SQLite default works fully in text-only mode (no embedding model)', async (t) => {
  const { home, config, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  assert.equal(config.adapter, 'sqlite')
  assert.equal(service.embedder.enabled, false)

  const a = await service.write({
    title: '记忆系统默认使用 SQLite 单文件',
    body: '不配置任何向量模型也能写入、检索、封存和复核；关键词和中文子串可用。',
    kind: 'decision', tags: 'sqlite,默认后端,中文检索',
  })
  const b = await service.write({
    title: 'MariaDB 是正式支持的后端',
    body: '已有数据库的用户可以选用 MariaDB；中文检索走 LIKE 子串和关键词，不依赖 ngram。',
    kind: 'fact', tags: 'mariadb,中文检索,迁移',
  })
  assert.equal(a.embeddingUsed, false)
  assert.equal(b.inserted, true)

  const search = await service.search({ query: '中文 子串 检索' })
  assert.equal(search.mode, 'text-only')
  assert.ok(search.results.some((item) => item.row.id === a.id))
  assert.ok(search.results.some((item) => item.row.id === b.id))

  // Chinese query with no spaces uses bigrams and still finds the right entry.
  const bigram = await service.search({ query: '数据库用户选用哪个后端' })
  assert.ok(bigram.results.some((item) => item.row.id === b.id))

  const c = await service.write({ title: '新的决定取代旧决定', body: '旧的数据库决定被这条取代。', kind: 'decision', supersedes: String(a.id), tags: 'sqlite,迁移' })
  assert.equal(c.sealed, 1)
  const old = await service.getEntry(a.id)
  assert.equal(old.status, 'superseded')
  assert.equal(old.superseded_by, c.id)
  const hidden = await service.search({ query: '记忆系统默认使用 SQLite 单文件' })
  assert.ok(!hidden.results.some((item) => item.row.id === a.id), 'superseded rows must not surface in search')
  const archived = await service.getEntry(a.id)
  assert.match(archived.body, /向量模型/)

  const verified = await service.verify(String(b.id))
  assert.equal(verified.changed, 1)
  const sealed = await service.seal(String(b.id), 'archived', 'test')
  assert.equal(sealed.changed, 1)
  const sealedRow = await service.getEntry(b.id)
  assert.equal(sealedRow.status, 'archived')
  assert.match(sealedRow.tags, /sealed:test/)

  const recent = await service.recent({ limit: 10 })
  assert.ok(!recent.rows.some((row) => row.id === b.id), 'archived hidden from recent by default')
  assert.ok(recent.rows.some((row) => row.id === c.id))

  // Commit without vectors still stores; only dedupe is skipped.
  const commit = await service.commit({ title: '无向量提交', body: '没有 embedding 也要能写入。', kind: 'note' })
  assert.equal(commit.merged, false)
  assert.equal(commit.dedupeSkipped, true)

  const status = await service.status()
  assert.equal(status.backend, 'sqlite')
  assert.equal(status.embedding.enabled, false)
  assert.equal(status.counts.total, 4)
  assert.equal(status.embeddedRows, 0)
})

test('freshness clock: stale detection uses verified_at/updated_at and kind budgets', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const note = await service.write({ title: '旧的笔记', body: '会过期', kind: 'note' })
  const decision = await service.write({ title: '旧决策', body: '较慢过期', kind: 'decision' })
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString()
  const stmt = service.store.db.prepare('UPDATE memory_entries SET verified_at=?, updated_at=? WHERE id=?')
  stmt.run(old, old, note.id)
  stmt.run(old, old, decision.id)
  const stale = await service.stale({ limit: 10 })
  assert.deepEqual(stale.rows.map((item) => item.row.id), [note.id], 'note older than 30d is stale; decision under 365d is not')
  await service.verify(String(note.id))
  const after = await service.stale({ limit: 10 })
  assert.equal(after.rows.length, 0)
})

test('3D graph model works from SQLite without vectors and includes tag + supersede edges', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const a = await service.write({ title: 'A', body: 'alpha body', kind: 'note', tags: 'shared,alpha' })
  const b = await service.write({ title: 'B', body: 'beta body', kind: 'note', tags: 'shared,beta' })
  const c = await service.write({ title: 'C', body: 'gamma body', kind: 'note', tags: 'shared', supersedes: String(a.id) })
  const graph = await service.buildGraph()
  assert.equal(graph.nodes.length, 3)
  assert.ok(graph.nodes.every((node) => Number.isFinite(node.seed) && node.radius >= 5))
  assert.equal(graph.stats.entries, 3)
  assert.equal(graph.stats.embedded, 0)
  const types = graph.edges.flatMap((edge) => edge.types)
  assert.ok(types.includes('supersede'))
  assert.ok(types.includes('tag'))
  assert.ok(!types.includes('near'))
  const edge = graph.edges.find((item) => item.a === String(a.id) && item.b === String(c.id))
  assert.equal(edge.kind, 'supersede')
  assert.deepEqual(graph.projects, ['default'])
})

test('JSONL export/import round-trips entries, ids, states and timestamps', async (t) => {
  const first = await makeService()
  const second = await makeService()
  t.after(async () => {
    await first.service.close(); await second.service.close()
    fs.rmSync(first.home, { recursive: true, force: true }); fs.rmSync(second.home, { recursive: true, force: true })
  })
  const a = await first.service.write({ title: '导出条目一', body: '正文一', kind: 'decision', tags: 'export,测试' })
  const b = await first.service.write({ title: '导出条目二', body: '正文二', kind: 'fact', tags: 'export', supersedes: String(a.id) })
  const out = path.join(first.home, 'backup.jsonl')
  const exp = await exportJsonl(first.service, out, { home: first.home })
  assert.equal(exp.count, 2)
  const imp = await importJsonl(second.service, out, { home: second.home })
  assert.equal(imp.count, 2)
  assert.equal(imp.inserted, 2)
  const rows = await second.service.store.listEntries()
  assert.deepEqual(rows.map((row) => row.id), [a.id, b.id])
  const targetA = rows.find((row) => row.id === a.id)
  const sourceA = await first.service.getEntry(a.id)
  assert.equal(contentHash(targetA), contentHash(sourceA))
  assert.equal(targetA.status, 'superseded')
  assert.equal(targetA.superseded_by, b.id)
  // Importing the same file again is idempotent.
  const again = await importJsonl(second.service, out, { home: second.home })
  assert.equal(again.inserted, 0)
  assert.equal(again.identical, 2)
  // New writes after explicit-id import continue above the imported maximum.
  const next = await second.service.write({ title: '下一 条', body: 'next id' })
  assert.ok(next.id > b.id)
})

test('invalid writes and lookups fail with clear messages', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  await assert.rejects(() => service.write({ title: '', body: 'x' }), /title and body are required/)
  await assert.rejects(() => service.write({ title: 'x', body: '' }), /title and body are required/)
  await assert.rejects(() => service.write({ title: 'x'.repeat(201), body: 'x' }), /200 characters/)
  await assert.rejects(() => service.getEntry(9999).then((row) => { if (!row) throw new Error('no memory entry #9999') }), /no memory entry/)
  await assert.rejects(() => service.search({ query: '   ' }), /query is required/)
  await assert.rejects(() => service.backfill(), /embeddings are not configured/)
})
