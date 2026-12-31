import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig, saveConfig } from '../lib/config.js'
import { MemoryService } from '../lib/service.js'
import { startMockEmbed } from './helpers/mock-embed.mjs'

// 这些用例模拟旧 SQLite 数据源上的可选向量能力（仅迁移兼容路径）；默认后端是 MariaDB。
process.env.DSH_MEMORY_KIT_ADAPTER = 'sqlite'

test('optional embedding: semantic search, dedupe, graph near edges, graceful fallback and backfill', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mk-embed-'))
  const server = await startMockEmbed()
  const loaded = loadConfig({ home })
  const config = {
    ...loaded.config,
    embedding: {
      ...loaded.config.embedding,
      endpoint: server.url,
      model: 'mock-embed-4',
      dimensions: 4,
      timeoutMs: 5000,
    },
  }
  saveConfig(home, config)
  const service = new MemoryService(config)
  await service.init()
  t.after(async () => {
    await service.close().catch(() => {})
    await server.close()
    fs.rmSync(home, { recursive: true, force: true })
  })

  const a = await service.write({
    title: '语义检索增强',
    body: '推荐启用嵌入模型：同义改写、换个措辞也能找到相关记忆。',
    kind: 'decision', tags: '语义,检索',
  })
  const b = await service.write({
    title: '嵌入向量召回',
    body: '跨措辞表达也能召回，语义相近即可命中。',
    kind: 'fact', tags: '召回,向量',
  })
  const c = await service.write({
    title: 'SQLite 本地单文件',
    body: '零配置离线可用，不依赖外部服务也能检索。',
    kind: 'fact', tags: 'sqlite,本地',
  })
  const d = await service.write({
    title: 'MariaDB 数据库后端',
    body: '适合已经有数据库的用户自托管。',
    kind: 'fact', tags: 'mariadb',
  })
  for (const written of [a, b, c, d]) {
    assert.equal(written.embeddingUsed, true)
    assert.equal(written.warning, '')
  }
  const status = await service.status()
  assert.equal(status.embedding.enabled, true)
  assert.equal(status.embeddedRows, 4)
  assert.equal(status.embedding.storedModel, 'mock-embed-4')
  assert.equal(status.embedding.storedDim, 4)

  // No shared literal terms on purpose: "近义词替换" is not in any stored text.
  const semantic = await service.search({ query: '近义词替换' })
  assert.equal(semantic.mode, 'semantic+literal')
  assert.equal(semantic.literalCount, 0)
  assert.ok(semantic.semanticCount >= 2)
  const semanticIds = semantic.results.map((item) => item.row.id)
  assert.ok(semanticIds.includes(a.id) && semanticIds.includes(b.id))
  assert.ok(!semanticIds.includes(c.id) && !semanticIds.includes(d.id))
  assert.equal(semantic.results.find((item) => item.row.id === a.id).source, 'semantic')
  assert.ok(semantic.results.find((item) => item.row.id === a.id).dist <= 0.01)

  // Semantic nearness shows up on the graph without sharing any tag.
  const graph = await service.buildGraph()
  assert.equal(graph.stats.embedded, 4)
  const near = graph.edges.find((edge) => edge.kind === 'near'
    && [edge.a, edge.b].sort().join(',') === [String(a.id), String(b.id)].sort().join(','))
  assert.ok(near, 'expected a semantic edge between the two semantically close entries')
  assert.ok(near.types.includes('near'))
  assert.equal(graph.edges.some((edge) => edge.kind === 'tag'), false)

  // commit dedupes against existing active entries of the same project + kind.
  const first = await service.write({
    title: '长期记忆合并',
    body: '语义相近时自动合并为一个条目。',
    kind: 'note', tags: 'note,dedupe',
  })
  assert.equal(first.embeddingUsed, true)
  const firstRow = await service.getEntry(first.id)
  const beforeCommit = (await service.status()).counts.total
  const merged = await service.commit({
    title: '相近措辞的记忆自动合并',
    body: '语义接近时合并到已有记忆。',
    kind: 'note', tags: 'note,dedupe',
  })
  assert.equal(merged.merged, true)
  assert.equal(merged.id, first.id)
  assert.equal(merged.embeddingUsed, true)
  assert.ok(merged.distance <= 0.15)
  assert.equal((await service.status()).counts.total, beforeCommit, 'commit must not add a duplicate row')
  const mergedRow = await service.getEntry(first.id)
  assert.equal(mergedRow.verified_at, firstRow.verified_at, 'merging must not reset verified_at')
  assert.equal(mergedRow.tags, 'note,dedupe')

  // A merge that omits tags keeps the existing tags instead of clearing them.
  const mergedAgain = await service.commit({
    title: '相近措辞的记忆自动合并',
    body: '语义接近时合并到已有记忆。',
    kind: 'note',
  })
  assert.equal(mergedAgain.merged, true)
  assert.equal((await service.getEntry(first.id)).tags, 'note,dedupe', 'omitted tags must not wipe existing tags')

  // write() reports a similar active entry as a conflict hint without merging.
  const h1 = await service.write({ project: 'hintproj', title: '语义向量甲', body: '同义改写测试', kind: 'note' })
  const h2 = await service.write({ project: 'hintproj', title: '语义向量乙', body: '改写措辞测试', kind: 'note' })
  assert.equal(h1.nearby, null)
  assert.ok(h2.nearby && h2.nearby.id === h1.id, 'second write hints at the similar active entry')
  assert.ok(h2.nearby.dist <= 0.35)

  // Embedding outage: search falls back to literal, writes still succeed as text.
  const beforeOutage = await service.status()
  assert.equal(beforeOutage.embeddedRows, beforeCommit + 2)
  server.setFail(true)
  const fallback = await service.search({ query: 'SQLite 本地单文件' })
  assert.equal(fallback.mode, 'literal-fallback')
  assert.equal(fallback.semanticCount, 0)
  assert.ok(fallback.literalCount >= 1)
  assert.ok(fallback.results.some((item) => item.row.id === c.id))
  assert.match(fallback.warning, /semantic search unavailable/)
  assert.match(fallback.warning, /HTTP 503/)

  const offline = await service.write({
    title: '离线也能写',
    body: '嵌入服务暂时不可用时，文本仍然成功保存。',
    kind: 'note', tags: 'fallback,离线',
  })
  assert.equal(offline.embeddingUsed, false)
  assert.match(offline.warning, /embedding unavailable/)
  const offlineRow = await service.getEntry(offline.id)
  assert.equal(offlineRow.embedding, null)
  assert.equal((await service.status()).embeddedRows, beforeOutage.embeddedRows)

  // Service recovery: backfill embeds only rows that lack vectors.
  server.setFail(false)
  const filled = await service.backfill()
  assert.equal(filled.total, beforeCommit + 3)
  assert.equal(filled.selected, 1)
  assert.equal(filled.embedded, 1)
  assert.deepEqual(filled.failures, [])
  const filledRow = await service.getEntry(offline.id)
  assert.equal(filledRow.embedding.length, 4)
  assert.equal((await service.status()).embeddedRows, beforeOutage.embeddedRows + 1)
  const afterBackfill = await service.search({ query: '近义词替换' })
  assert.equal(afterBackfill.mode, 'semantic+literal')
  assert.ok(afterBackfill.semanticCount >= 3)
})
