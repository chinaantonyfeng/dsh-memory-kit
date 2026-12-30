import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { loadConfig, saveConfig } from '../lib/config.js'
import { MemoryService } from '../lib/service.js'

// SQLite 防锁测试只针对旧数据源/迁移兼容路径；新用户默认后端是 MariaDB。
process.env.DSH_MEMORY_KIT_ADAPTER = 'sqlite'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const CONTEND = path.join(HERE, 'helpers', 'contend.mjs')
const HOLD_LOCK = path.join(HERE, 'helpers', 'hold-lock.mjs')

function makeHome(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: REPO, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], ...options,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('exit', (code, signal) => resolve({ code, signal, stdout, stderr }))
  })
}

test('SQLite: 100 concurrent mixed operations succeed with exact write count and WAL settings', async (t) => {
  const home = makeHome('dsh-mk-concurrent-')
  const { config } = loadConfig({ home })
  const service = new MemoryService(config)
  await service.init()
  t.after(async () => {
    await service.close().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })

  const seeds = []
  for (let i = 0; i < 20; i += 1) {
    seeds.push(await service.write({
      title: `seed-${i}`, body: `seed body ${i}`, kind: i % 2 === 0 ? 'note' : 'fact', tags: 'seed,concurrency',
    }))
  }
  assert.equal(new Set(seeds.map((item) => item.id)).size, 20)

  const jobs = []
  for (let i = 0; i < 60; i += 1) {
    jobs.push(service.write({
      title: `concurrent-${i}`,
      body: `并发写入正文 ${i}，中文关键词 并发检索。`,
      kind: i % 2 === 0 ? 'note' : 'fact',
      tags: 'concurrency,并发',
    }))
  }
  for (let i = 0; i < 15; i += 1) jobs.push(service.search({ query: `并发检索 concurrent ${i}` }))
  for (let i = 0; i < 15; i += 1) jobs.push(service.verify(seeds[i].id))
  for (let i = 0; i < 10; i += 1) jobs.push(service.seal([seeds[10 + i].id], 'archived', 'concurrency-test'))
  assert.equal(jobs.length, 100)

  const results = await Promise.all(jobs)
  const writes = results.slice(0, 60)
  for (const written of writes) {
    assert.equal(written.inserted, true)
    assert.ok(Number.isInteger(written.id) && written.id > 20)
  }
  assert.equal(new Set(writes.map((item) => item.id)).size, 60, 'every concurrent write gets a distinct id')
  for (const result of results.slice(60, 75)) {
    assert.ok(Array.isArray(result.results))
    assert.equal(result.mode, 'text-only')
  }
  for (const result of results.slice(75, 90)) assert.equal(result.changed, 1)
  for (const result of results.slice(90, 100)) assert.equal(result.changed, 1)

  const rows = await service.store.listEntries()
  assert.equal(rows.length, 80, '20 seeds + 60 concurrent writes; no lost writes')
  const titles = new Set(rows.map((row) => row.title))
  assert.equal(titles.size, 80, 'no duplicate or missing titles')
  for (let i = 0; i < 60; i += 1) assert.ok(titles.has(`concurrent-${i}`))
  const status = await service.status()
  assert.equal(status.counts.total, 80)
  assert.equal(status.counts.active, 70)
  assert.equal(status.counts.archived, 10)

  const wal = service.store.db.prepare('PRAGMA journal_mode').get()
  assert.equal(String(wal.journal_mode).toLowerCase(), 'wal')
  const sync = service.store.db.prepare('PRAGMA synchronous').get()
  assert.equal(Number(sync.synchronous), 1, 'synchronous=NORMAL (1)')
  const timeout = service.store.db.prepare('PRAGMA busy_timeout').get()
  assert.equal(Number(timeout.timeout), 5000)
})

test('SQLite: two processes writing the same file both finish with no lost rows', async (t) => {
  const home = makeHome('dsh-mk-multiproc-')
  const { config } = loadConfig({ home })

  const [a, b] = await Promise.all([
    runNode([CONTEND, home, 'A', '50'], { env: { ...process.env, DSH_MEMORY_KIT_HOME: home } }),
    runNode([CONTEND, home, 'B', '50'], { env: { ...process.env, DSH_MEMORY_KIT_HOME: home } }),
  ])
  assert.equal(a.code, 0, `worker A failed: ${a.stderr}\n${a.stdout}`)
  assert.equal(b.code, 0, `worker B failed: ${b.stderr}\n${b.stdout}`)
  const parseLast = (stdout) => JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1))
  const ra = parseLast(a.stdout)
  const rb = parseLast(b.stdout)
  assert.equal(ra.writes, 50)
  assert.equal(rb.writes, 50)
  const ids = new Set([...ra.ids, ...rb.ids])
  assert.equal(ids.size, 100, 'workers must not receive duplicate ids')

  const service = new MemoryService(config)
  await service.init()
  t.after(async () => {
    await service.close().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })
  const rows = await service.store.listEntries()
  assert.equal(rows.length, 100, 'both processes persisted all 50 writes')
  assert.equal(rows.filter((row) => row.title.startsWith('worker-A-')).length, 50)
  assert.equal(rows.filter((row) => row.title.startsWith('worker-B-')).length, 50)
})

test('SQLite: a writer waits through a held write lock and succeeds after retry', async (t) => {
  const home = makeHome('dsh-mk-lock-')
  const loaded = loadConfig({ home })
  const config = { ...loaded.config, sqlite: { ...loaded.config.sqlite, busyTimeoutMs: 500, retryBudgetMs: 15000 } }
  saveConfig(home, config)
  const service = new MemoryService(config)
  await service.init()
  let holder
  t.after(async () => {
    if (holder && holder.exitCode === null) holder.kill()
    await service.close().catch(() => {})
    fs.rmSync(home, { recursive: true, force: true })
  })

  holder = spawn(process.execPath, [HOLD_LOCK, config.sqlite.path, '1600'], {
    cwd: REPO, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let holderErr = ''
  holder.stderr.on('data', (chunk) => { holderErr += chunk })
  const holderDone = new Promise((resolve, reject) => {
    holder.on('error', reject)
    holder.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`holder exited ${code}: ${holderErr}`))))
  })
  await new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => reject(new Error(`holder never reported LOCKED: ${holderErr}`)), 10000)
    holder.stdout.on('data', (chunk) => {
      out += chunk
      if (out.includes('LOCKED')) { clearTimeout(timer); resolve() }
    })
  })

  const started = Date.now()
  const written = await service.write({
    title: '在别人持锁时写入', body: 'busy_timeout 之后仍由应用层重试等到锁释放。', kind: 'note', tags: 'lock,retry',
  })
  const elapsed = Date.now() - started
  await holderDone
  assert.equal(written.inserted, true)
  assert.ok(elapsed >= 1000, `expected to wait for the 1.6s lock (waited ${elapsed}ms)`)
  assert.ok(elapsed < 10000, `write should not wait unreasonably long (${elapsed}ms)`)
  const row = await service.getEntry(written.id)
  assert.equal(row.title, '在别人持锁时写入')
})
