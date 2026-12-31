import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../lib/config.js'
import { MemoryService } from '../lib/service.js'

// 这些用例覆盖旧 SQLite 数据源（仅迁移兼容路径）；默认后端是 MariaDB。
process.env.DSH_MEMORY_KIT_ADAPTER = 'sqlite'

async function makeService() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mk-hygiene-'))
  const { config } = loadConfig({ home })
  const service = new MemoryService(config)
  await service.init()
  return { home, config, service }
}

test('editing an entry does not refresh its verified_at freshness clock', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const a = await service.write({ title: '旧结论', body: '内容一', kind: 'note' })
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString()
  service.store.db.prepare('UPDATE memory_entries SET verified_at=?, updated_at=? WHERE id=?').run(old, old, a.id)
  const updated = await service.write({ id: a.id, title: '旧结论（改错字）', body: '内容一（改错字）', kind: 'note' })
  const row = await service.getEntry(a.id)
  assert.equal(updated.inserted, false)
  assert.equal(row.verified_at, old, 'editing must not reset verified_at')
  const stale = await service.stale({ limit: 10 })
  assert.ok(stale.rows.some((item) => item.row.id === a.id), 'edited entry still counts as stale')
  await service.verify(String(a.id))
  assert.notEqual((await service.getEntry(a.id)).verified_at, old)
})

test('memory_recent hides superseded and archived entries by default', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const a = await service.write({ title: '旧结论', body: '会被取代', kind: 'note' })
  const b = await service.write({ title: '新结论', body: '取代旧结论', kind: 'note', supersedes: String(a.id) })
  const recent = await service.recent({ limit: 10 })
  assert.ok(!recent.rows.some((row) => row.id === a.id), 'superseded hidden from recent by default')
  assert.ok(recent.rows.some((row) => row.id === b.id))
  const withArchived = await service.recent({ limit: 10, includeArchived: true })
  assert.ok(withArchived.rows.some((row) => row.id === a.id), 'includeArchived shows non-active rows too')
})

test('health() reports stale, missing tags/source and supersede links without changing data', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const good = await service.write({ title: '有来源', body: '内容', kind: 'note', tags: 'source:doc,alpha' })
  const plain = await service.write({ title: '无标签', body: '内容', kind: 'note' })
  const staleOne = await service.write({ title: '过期', body: '内容', kind: 'note', tags: 'source:doc' })
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString()
  service.store.db.prepare('UPDATE memory_entries SET verified_at=?, updated_at=? WHERE id=?').run(old, old, staleOne.id)
  await service.seal(String(plain.id), 'superseded', 'replaced without link')
  const before = await service.status()
  const h = await service.health({ limit: 10 })
  assert.equal(h.project, 'default')
  assert.equal(h.counts.total, 3)
  assert.equal(h.counts.active, 2)
  assert.equal(h.counts.superseded, 1)
  assert.equal(h.stale.count, 1)
  assert.deepEqual(h.stale.ids, [staleOne.id])
  assert.equal(h.noTags.count, 0, 'sealed entry is not active, so it is not counted as active without tags')
  assert.equal(h.noVerified.count, 0)
  assert.equal(h.sourceTagged.count, 2)
  assert.equal(h.sourceTagged.sourceless, 0)
  assert.equal(h.supersede.missingLink, 1)
  assert.equal(h.supersede.brokenLink, 0)
  assert.equal(h.nearDuplicates.checked, false, 'text-only SQLite cannot compute near-duplicates')
  assert.equal(h.projects.length, 1)
  const after = await service.status()
  assert.deepEqual(after.counts, before.counts, 'health() must not change the store')
  assert.equal((await service.getEntry(good.id)).status, 'active')
})

test('write meta tags: source/scope/expires/dependsOn are stored as tags', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const base = await service.write({ title: '基础事实', body: '配置项默认值', kind: 'fact' })
  const dep = await service.write({
    title: '派生结论', body: '基于基础事实', kind: 'note',
    source: 'docs/x.md', scope: 'D:/DSH', expires: '2099-01-01', dependsOn: String(base.id),
  })
  const row = await service.getEntry(dep.id)
  assert.match(row.tags, /source:docs\/x\.md/)
  assert.match(row.tags, /scope:D:\/DSH/)
  assert.match(row.tags, /expires:2099-01-01/)
  assert.match(row.tags, new RegExp(`depends:${base.id}`))
})

test('expires tag marks an entry stale and hideStale excludes it from search', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const fresh = await service.write({ title: '苹果 水果 新鲜', body: '苹果是水果', kind: 'note', tags: '水果' })
  const expired = await service.write({ title: '苹果 水果 过期', body: '苹果是水果', kind: 'note', tags: '水果', expires: '2020-01-01' })
  const all = await service.search({ query: '苹果' })
  assert.ok(all.results.some((item) => item.row.id === expired.id && item.row.stale === true))
  assert.ok(all.results.some((item) => item.row.id === fresh.id && item.row.stale === false))
  assert.ok(all.staleCount >= 1)
  const filtered = await service.search({ query: '苹果', hideStale: true })
  assert.ok(!filtered.results.some((item) => item.row.id === expired.id))
  assert.ok(filtered.results.some((item) => item.row.id === fresh.id))
  const stale = await service.stale({ limit: 10 })
  assert.ok(stale.rows.some((item) => item.row.id === expired.id))
})

test('sealing a dependency marks dependent entries stale; verify clears the marker', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const base = await service.write({ title: '基础', body: 'base fact', kind: 'fact' })
  const dep = await service.write({ title: '派生', body: 'derived from base', kind: 'note', dependsOn: String(base.id) })
  await service.seal(String(base.id), 'archived', 'outdated')
  let row = await service.getEntry(dep.id)
  assert.match(row.tags, new RegExp(`stale_by:${base.id}`))
  const stale = await service.stale({ limit: 10 })
  assert.ok(stale.rows.some((item) => item.row.id === dep.id))
  await service.verify(String(dep.id))
  row = await service.getEntry(dep.id)
  assert.doesNotMatch(row.tags ?? '', /stale_by:/)
  const after = await service.stale({ limit: 10 })
  assert.ok(!after.rows.some((item) => item.row.id === dep.id))
})

test('feedback increments usage counters and rejects invalid outcomes', async (t) => {
  const { home, service } = await makeService()
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }) })
  const a = await service.write({ title: '反馈测试', body: '被使用后记录结果', kind: 'lesson' })
  const first = await service.feedback(a.id, 'useful')
  assert.equal(first.usedOk, 1)
  assert.equal(first.usedFail, 0)
  const second = await service.feedback(a.id, 'harmful')
  assert.equal(second.usedOk, 1)
  assert.equal(second.usedFail, 1)
  const row = await service.getEntry(a.id)
  assert.match(row.tags, /used_ok:1/)
  assert.match(row.tags, /used_fail:1/)
  await assert.rejects(() => service.feedback(a.id, 'weird'), /outcome must be/)
})
