import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig, saveConfig } from '../lib/config.js'
import { createAccount, createDatabase, serverOverview, useDatabase } from '../lib/mariadb-admin.js'
import { createRuntime } from '../lib/service.js'
import { Readable } from 'node:stream'
import * as plugin from '../index.js'

const HOST = process.env.MEMORY_KIT_TEST_MARIADB_HOST
const API_DB = 'mk_wb_test_db'
const APP_USER = 'mk_wb_user'
const RO_USER = 'mk_wb_ro'
const ROUTE_DB = 'mk_wb_route_db'
const ROUTE_USER = 'mk_wb_route_user'

function target() {
  return {
    host: HOST,
    port: Number(process.env.MEMORY_KIT_TEST_MARIADB_PORT) || 3306,
    user: process.env.MEMORY_KIT_TEST_MARIADB_USER || 'mk_test',
    database: process.env.MEMORY_KIT_TEST_MARIADB_DATABASE || 'dsh_memory_kit_test',
  }
}

async function rawConnect(cfg, database) {
  const mysql = (await import('mysql2/promise')).default
  return mysql.createConnection({
    host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password || '',
    database: database || undefined, charset: 'utf8mb4', timezone: 'Z',
  })
}

async function cleanup() {
  // 只清理本测试创建的库与账号；管理员为临时实例里无密码的 root。
  const t = target()
  const adminEnv = process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
  const conn = await rawConnect({ ...t, user: 'root', password: adminEnv || '' })
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${API_DB}\``)
    await conn.query(`DROP DATABASE IF EXISTS \`${ROUTE_DB}\``)
    // API_DB doubles as an account name in the one-step "database + same-name account" test.
    for (const user of [APP_USER, RO_USER, ROUTE_USER, API_DB]) {
      for (const host of ['localhost', '127.0.0.1']) {
        await conn.query(`DROP USER IF EXISTS '${user}'@'${host}'`).catch(() => {})
      }
    }
  } finally {
    await conn.end().catch(() => {})
  }
}

test('workbench admin: server overview, create database, create account + grant, switch kit database', { skip: HOST ? false : 'set MEMORY_KIT_TEST_MARIADB_HOST (and credentials) to run real MariaDB tests' }, async (t) => {
  const savedAdminPw = process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
  delete process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mk-wb-'))
  let runtime
  await cleanup().catch(() => {})
  t.after(async () => {
    if (typeof runtime?.close === 'function') await runtime.close().catch(() => {})
    await cleanup().catch(() => {})
    if (savedAdminPw === undefined) delete process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
    else process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD = savedAdminPw
    fs.rmSync(home, { recursive: true, force: true })
  })

  const tgt = target()
  const loaded = loadConfig({ home })
  const config = {
    ...loaded.config, adapter: 'mariadb',
    mariadb: {
      ...loaded.config.mariadb,
      ...tgt, passwordEnv: 'MEMORY_KIT_MARIADB_PASSWORD', passwordFile: '',
      adminUser: 'root', adminPasswordEnv: 'MEMORY_KIT_MARIADB_ADMIN_PASSWORD', adminPasswordFile: '',
    },
  }
  saveConfig(home, config)

  // 1) Server overview through the admin connection.
  const overview = await serverOverview(config)
  assert.equal(overview.reachable, true, `overview error: ${overview.error || overview.adminError}`)
  assert.equal(overview.mode, 'admin')
  assert.equal(overview.isAdmin, true)
  assert.match(overview.version, /11\.8/)
  assert.ok(Array.isArray(overview.databases) && overview.databases.some((db) => db.name === tgt.database && db.charset === 'utf8mb4'))
  assert.ok(overview.users.some((u) => u.user === tgt.user), 'existing app account is listed')
  assert.ok(overview.users.some((u) => u.user === 'root' && u.system))
  // System roles (PUBLIC, root, ...) are flagged regardless of letter case so the workbench hides them.
  assert.equal(overview.users.filter((u) => !u.system).some((u) => ['root', 'public', 'mariadb.sys'].includes(u.user.toLowerCase())), false)
  assert.equal(overview.users.find((u) => u.user.toUpperCase() === 'PUBLIC')?.system ?? true, true)

  // 2) Validation happens before touching the server.
  await assert.rejects(() => createDatabase(config, { name: 'bad-name; DROP DATABASE x' }), /数据库名/)
  await assert.rejects(() => createDatabase(config, { name: 'mysql' }), /系统库/)

  // 3) Create a fresh database with memory tables.
  await rawConnect({ ...tgt, user: 'root', password: '' }).then((c) => c.query(`DROP DATABASE IF EXISTS \`${API_DB}\``).then(() => c.end()))
  const created = await createDatabase(config, { name: API_DB, collation: 'utf8mb4_general_ci', initSchema: true })
  assert.equal(created.ok, true)
  assert.equal(created.created, true)
  assert.equal(created.schemaInitialized, true)
  const again = await createDatabase(config, { name: API_DB })
  assert.equal(again.created, false, 'existing database is reported, not recreated')
  // A freshly created database is granted to the kit's current memory account, so it can be used right away.
  assert.ok(Array.isArray(created.grantedTo) && created.grantedTo.some((entry) => entry.startsWith(`${tgt.user}@`)),
    `new database should be granted to the current memory account ${tgt.user}: ${JSON.stringify(created.grantedTo)}`)
  const immediateUse = await useDatabase(loadConfig({ home }).config, home, { database: API_DB })
  assert.equal(immediateUse.ok, true)
  assert.equal(loadConfig({ home }).config.mariadb.database, API_DB)

  const afterDb = await serverOverview(config)
  const fresh = afterDb.databases.find((db) => db.name === API_DB)
  assert.ok(fresh, 'new database shows up in the workbench list')
  assert.equal(fresh.charset, 'utf8mb4')
  assert.equal(fresh.collation, 'utf8mb4_general_ci')
  assert.equal(fresh.memoryEntries, 0)
  assert.equal(fresh.utf8mb4, true)
  assert.equal(fresh.system, false)

  // 4) Create an account, grant it the new database, write a restricted password file and switch the kit.
  const account = await createAccount(config, home, {
    user: APP_USER, database: API_DB, mode: 'readwrite', password: '', switchKit: true,
  })
  assert.equal(account.ok, true)
  assert.equal(account.password.length, 32)
  // One account entry only: the kit connects to 127.0.0.1 over TCP, which the server resolves
  // back to localhost and matches 'app'@'localhost' (proved by the runtime write below).
  assert.deepEqual(account.accounts, [`${APP_USER}@localhost`])
  assert.equal(account.switched, true)
  assert.ok(fs.existsSync(account.passwordFile))
  assert.equal(fs.readFileSync(account.passwordFile, 'utf8').trim(), account.password)
  const savedConfig = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
  assert.equal(savedConfig.adapter, 'mariadb')
  assert.equal(savedConfig.mariadb.database, API_DB)
  assert.equal(savedConfig.mariadb.user, APP_USER)
  assert.equal(savedConfig.mariadb.passwordFile, account.passwordFile)
  assert.equal(JSON.stringify(savedConfig).includes(account.password), false, 'the password itself is never written into config.json')

  // Duplicate account is refused (never silently changes an existing password).
  await assert.rejects(() => createAccount(config, home, { user: APP_USER, database: API_DB, mode: 'readwrite' }), /已存在/)

  // 5) The kit runtime now talks to the new database through the new account.
  runtime = createRuntime({ explicitHome: home })
  const current = await runtime.get()
  assert.equal(current.config.adapter, 'mariadb')
  assert.equal(current.config.mariadb.database, API_DB)
  assert.equal(current.service.backend, 'mariadb')
  const written = await current.service.write({ title: '工作台建库后的第一条记忆', body: '通过工作台新建的数据库与账号写入。', kind: 'note', tags: 'workbench' })
  assert.ok(written.id >= 1)
  const found = await current.service.search({ query: '工作台 建库' })
  assert.ok(found.results.some((item) => item.row.id === written.id))
  const status = await current.service.status()
  assert.equal(status.backend, 'mariadb')
  assert.equal(status.store.version.includes('11.8'), true)
  assert.ok(status.counts.total >= 1)
  await runtime.close()
  runtime = undefined

  // 6) The new account can read its own database but cannot touch other databases.
  const userConn = await rawConnect({ host: tgt.host, port: tgt.port, user: APP_USER, password: account.password }, API_DB)
  try {
    const [rows] = await userConn.query('SELECT COUNT(*) AS n FROM memory_entries')
    assert.ok(Number(rows[0].n) >= 1)
    await assert.rejects(
      () => userConn.query(`SELECT COUNT(*) AS n FROM \`${tgt.database}\`.memory_entries`),
      (error) => error.code === 'ER_TABLEACCESS_DENIED_ERROR' || error.code === 'ER_DBACCESS_DENIED_ERROR',
      'the account is limited to the database it was granted on',
    )
  } finally {
    await userConn.end().catch(() => {})
  }

  // 7) A read-only account can read but not write.
  const ro = await createAccount(config, home, { user: RO_USER, database: API_DB, mode: 'readonly', switchKit: false })
  assert.equal(ro.switched, false)
  const roConn = await rawConnect({ host: tgt.host, port: tgt.port, user: RO_USER, password: ro.password }, API_DB)
  try {
    const [rows] = await roConn.query('SELECT COUNT(*) AS n FROM memory_entries')
    assert.ok(Number(rows[0].n) >= 1)
    await assert.rejects(
      () => roConn.query("INSERT INTO memory_entries (project, kind, title, body, created_at, updated_at) VALUES ('x','note','t','b',NOW(3),NOW(3))"),
      (error) => error.code === 'ER_TABLEACCESS_DENIED_ERROR' || error.code === 'ER_DBACCESS_DENIED_ERROR' || error.code === 'ER_ACCESS_DENIED_ERROR',
    )
  } finally {
    await roConn.end().catch(() => {})
  }

  // 8) kit-use rejects unknown databases and accepts an existing one.
  await assert.rejects(() => useDatabase(config, home, { database: 'mk_wb_missing_db' }), /不存在/)
  const reloadedConfig = loadConfig({ home }).config
  // Switching to an existing database the current memory account cannot open is refused and changes nothing.
  await assert.rejects(() => useDatabase(reloadedConfig, home, { database: tgt.database }), /无权访问/)
  assert.equal(loadConfig({ home }).config.mariadb.database, API_DB, 'a refused switch leaves the saved config untouched')
  const used = await useDatabase(reloadedConfig, home, { database: API_DB })
  assert.equal(used.ok, true)
  assert.equal(loadConfig({ home }).config.mariadb.database, API_DB)

  // 9) Without admin credentials the overview degrades to a read-only app view instead of failing.
  // App mode uses the kit's own account (here the newly created APP_USER with its password file).
  const noAdmin = { ...reloadedConfig, mariadb: { ...reloadedConfig.mariadb, adminUser: 'no_such_admin', adminPasswordEnv: 'MK_TEST_UNSET_ADMIN_ENV', adminPasswordFile: '' } }
  delete process.env.MK_TEST_UNSET_ADMIN_ENV
  const fallback = await serverOverview(noAdmin)
  assert.equal(fallback.reachable, true, `fallback error: ${fallback.error}`)
  assert.equal(fallback.mode, 'app')
  assert.equal(fallback.isAdmin, false)
  assert.deepEqual(fallback.users, [])
  assert.match(fallback.usersNote, /管理员/)
  // App mode uses the kit's own account, so only databases that account can see are listed.
  assert.ok(fallback.databases.some((db) => db.name === API_DB), 'databases accessible to the app account are listed in app mode')
  assert.ok(!fallback.databases.some((db) => db.name === tgt.database), 'a database the app account has no privileges on is not visible')
})

test('workbench HTTP route: a fresh config goes from not ready to online by creating a database + account through POST actions', { skip: HOST ? false : 'set MEMORY_KIT_TEST_MARIADB_HOST (and credentials) to run real MariaDB tests' }, async (t) => {
  const savedAdminPw = process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
  delete process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mk-wb-route-'))
  await cleanup().catch(() => {})
  t.after(async () => {
    await cleanup().catch(() => {})
    if (savedAdminPw === undefined) delete process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD
    else process.env.MEMORY_KIT_MARIADB_ADMIN_PASSWORD = savedAdminPw
    fs.rmSync(home, { recursive: true, force: true })
  })
  const tgt = target()
  const seeded = loadConfig({ home })
  saveConfig(home, {
    ...seeded.config, adapter: 'mariadb',
    mariadb: {
      ...seeded.config.mariadb, host: tgt.host, port: tgt.port,
      user: tgt.user, database: 'mk_wb_route_initial_missing_db',
      passwordEnv: 'MEMORY_KIT_MARIADB_PASSWORD', passwordFile: '',
      adminUser: 'root', adminPasswordEnv: 'MEMORY_KIT_MARIADB_ADMIN_PASSWORD', adminPasswordFile: '',
    },
  })
  const routes = []
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {} },
    tools: { register() { return () => {} } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { const dispose = fn(); disposers.push(typeof dispose === 'function' ? dispose : () => {}) },
  }
  plugin.apply(ctx, { home })
  const route = routes.find((item) => item.path === '/dsh-memory-kit/workbench')
  assert.ok(route)
  assert.equal(route.auth, 'required')

  const fakeRes = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b = '') { this.body = String(b ?? '') }, json() { return JSON.parse(this.body) } })
  const getState = async () => { const res = fakeRes(); await route.handler({ method: 'GET', url: '/dsh-memory-kit/workbench' }, res); assert.equal(res.statusCode, 200); return res.json() }
  const post = async (payload) => {
    const req = Readable.from([Buffer.from(JSON.stringify(payload))])
    req.method = 'POST'; req.url = '/dsh-memory-kit/workbench'
    const res = fakeRes()
    await route.handler(req, res)
    return res
  }

  // 1) Config points at a database that does not exist yet: memory is not ready, but the admin connection works.
  const before = await getState()
  assert.equal(before.ok, true)
  assert.equal(before.kit.adapter, 'mariadb')
  assert.equal(before.memory.ok, false)
  assert.match(before.memory.error, /mk_wb_route_initial_missing_db|does not exist/)
  assert.equal(before.server.reachable, true)
  assert.equal(before.server.isAdmin, true)
  assert.ok(!before.server.databases.some((db) => db.name === 'mk_wb_route_initial_missing_db'))

  // 2) Create the database through the HTTP route (with memory tables).
  const created = await post({ action: 'db-create', name: ROUTE_DB, collation: 'utf8mb4_general_ci', initSchema: true })
  assert.equal(created.statusCode, 200)
  assert.equal(created.json().ok, true)
  assert.equal(created.json().created, true)
  assert.equal(created.json().schemaInitialized, true)

  // 3) Bad input is refused with 400 and a readable message.
  const bad = await post({ action: 'db-create', name: 'bad name; DROP' })
  assert.equal(bad.statusCode, 400)
  assert.equal(bad.json().ok, false)
  const unknown = await post({ action: 'no-such-action' })
  assert.equal(unknown.statusCode, 400)
  assert.match(unknown.json().error, /unknown action/)

  // 3a) One-step "database + its own account": the account name is the database name, the password
  // is supplied by the form (or generated), written to a restricted file, and the kit is NOT switched.
  const oneStep = await post({
    action: 'db-create', name: API_DB, username: API_DB, password: 'RoutePass9Abcdef',
    collation: 'utf8mb4_general_ci', initSchema: true, mode: 'readwrite',
  })
  assert.equal(oneStep.statusCode, 200, oneStep.body)
  const oneBody = oneStep.json()
  assert.equal(oneBody.ok, true)
  assert.equal(oneBody.created, true)
  assert.equal(oneBody.switched, false, 'creating a database must never switch the memory database')
  assert.equal(oneBody.password, 'RoutePass9Abcdef')
  assert.deepEqual(oneBody.account.accounts, [`${API_DB}@localhost`])
  assert.equal(typeof oneBody.passwordFile, 'string')
  assert.equal(fs.readFileSync(oneBody.passwordFile, 'utf8').trim(), 'RoutePass9Abcdef')
  assert.equal(loadConfig({ home }).config.mariadb.database, 'mk_wb_route_initial_missing_db', 'config is untouched by db-create')
  // The account really exists on the server with the chosen password.
  const oneConn = await rawConnect({ host: tgt.host, port: tgt.port, user: API_DB, password: 'RoutePass9Abcdef' }, API_DB)
  try {
    const [rows] = await oneConn.query('SELECT COUNT(*) AS n FROM memory_entries')
    assert.equal(Number(rows[0].n), 0)
  } finally {
    await oneConn.end().catch(() => {})
  }

  // 3b) "Set as memory database" works right after creation: the new DB was granted to the current memory account.
  const kitUse = await post({ action: 'kit-use', database: ROUTE_DB })
  assert.equal(kitUse.statusCode, 200, kitUse.body)
  const afterKitUse = await getState()
  assert.equal(afterKitUse.memory.ok, true, afterKitUse.memory.error)
  assert.equal(afterKitUse.kit.database, ROUTE_DB)
  assert.equal(afterKitUse.kit.user, tgt.user)
  assert.equal(afterKitUse.memory.counts.total, 0)

  // 3c) Safety: with a live bound memory database, neither kit-use nor user-create+switchKit may
  // repoint it at a different database unless the caller explicitly confirms. Nothing changes.
  const blocked = await post({ action: 'kit-use', database: API_DB })
  assert.equal(blocked.statusCode, 400, blocked.body)
  assert.match(blocked.json().error, /已绑定记忆库/)
  assert.equal((await getState()).kit.database, ROUTE_DB, 'a refused kit-use leaves the bound memory database untouched')
  const blockedAccount = await post({ action: 'user-create', user: 'mk_wb_route_blocked', database: API_DB, mode: 'readwrite', switchKit: true })
  assert.equal(blockedAccount.statusCode, 400, blockedAccount.body)
  assert.match(blockedAccount.json().error, /已绑定记忆库/)
  assert.equal((await getState()).kit.database, ROUTE_DB)

  // 4) Create an account, grant it the new database and switch the kit to it — all in one action.
  const account = await post({ action: 'user-create', user: ROUTE_USER, database: ROUTE_DB, mode: 'readwrite', switchKit: true })
  assert.equal(account.statusCode, 200, account.body)
  const accountBody = account.json()
  assert.equal(accountBody.ok, true)
  assert.equal(accountBody.switched, true)
  assert.equal(accountBody.password.length, 32)

  // 5) The workbench now reports the memory system online on the new database.
  const after = await getState()
  assert.equal(after.memory.ok, true, after.memory.error)
  assert.equal(after.memory.backend, 'mariadb')
  assert.match(after.memory.store.version, /11\.8/)
  assert.equal(after.kit.database, ROUTE_DB)
  assert.equal(after.kit.user, ROUTE_USER)
  assert.equal(after.memory.counts.total, 0)
  assert.deepEqual(after.memory.recent, [])
  const listed = after.server.databases.find((db) => db.name === ROUTE_DB)
  assert.ok(listed && listed.current === true && listed.memoryEntries === 0 && listed.tables >= 2)
  assert.ok(after.server.users.some((u) => u.user === ROUTE_USER))
  assert.deepEqual(after.server.users.filter((u) => u.user === ROUTE_USER).map((u) => u.host), ['localhost'])

  for (const dispose of disposers.reverse()) dispose()
})
