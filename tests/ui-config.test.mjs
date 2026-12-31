import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import {
  configPath, embeddingEnabled, loadConfig, parseSecretFile, resolveSecret, saveConfig,
} from '../lib/config.js'
import * as plugin from '../index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')

function makeHome(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    destroyed: false,
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(body = '') { this.body = String(body ?? ''); this.writableEnded = true },
    json() { return JSON.parse(this.body) },
  }
}

test('config: MariaDB is the default backend, SQLite kept for legacy data, embedding disabled, secrets never echoed', async (t) => {
  const home = makeHome('dsh-mk-config-')
  const envKeys = ['DSH_MEMORY_KIT_HOME', 'DSH_MEMORY_KIT_ADAPTER', 'DSH_MEMORY_KIT_SQLITE_PATH', 'DSH_MEMORY_KIT_PROJECT', 'MK_TEST_SECRET_ENV']
  const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
  for (const key of envKeys.slice(0, 4)) delete process.env[key]
  delete process.env.MK_TEST_SECRET_ENV
  t.after(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    fs.rmSync(home, { recursive: true, force: true })
  })

  const loaded = loadConfig({ home })
  assert.equal(loaded.home, home)
  assert.equal(loaded.file, configPath(home))
  assert.equal(loaded.config.adapter, 'mariadb', 'new installs default to MariaDB 11.8.8')
  assert.equal(loaded.config.mariadb.adminUser, 'root')
  assert.equal(loaded.config.mariadb.adminPasswordFile, '')
  assert.equal(loaded.config.project, 'default')
  assert.equal(loaded.config.sqlite.path, path.join(home, 'memory.sqlite'))
  assert.equal(embeddingEnabled(loaded.config), false)
  assert.equal(loaded.config.embedding.endpoint, '')
  assert.equal(loaded.config.embedding.model, '')
  assert.equal(loaded.config.mariadb.host, '')
  assert.equal(fs.existsSync(loaded.file), true)
  const raw = fs.readFileSync(loaded.file, 'utf8')
  assert.match(raw, /"adapter": "mariadb"/)
  assert.equal(raw.charCodeAt(0) === 0xFEFF, false, 'config file must be UTF-8 without BOM')
  assert.equal(raw.includes('password":'), false, 'config stores only passwordEnv / passwordFile names')

  // 显式写 sqlite 的配置仍被保留（旧用户/迁移测试的兼容路径）；未知或缺失值归到 MariaDB。
  saveConfig(home, { ...loaded.config, adapter: 'sqlite' })
  assert.equal(loadConfig({ home }).config.adapter, 'sqlite')
  saveConfig(home, { ...loaded.config, adapter: 'something-else' })
  assert.equal(loadConfig({ home }).config.adapter, 'mariadb')
  saveConfig(home, loaded.config)

  // Embedding turns on only when both endpoint and model are present.
  const partial = { ...loaded.config, embedding: { ...loaded.config.embedding, endpoint: 'http://127.0.0.1:9/v1/embeddings' } }
  assert.equal(embeddingEnabled(partial), false)
  const full = { ...loaded.config, embedding: { ...loaded.config.embedding, endpoint: 'https://example.invalid/v1/embeddings', model: 'demo-model', apiKeyEnv: 'MK_TEST_SECRET_ENV' } }
  assert.equal(embeddingEnabled(full), true)
  saveConfig(home, full)
  const reloaded = loadConfig({ home })
  assert.equal(reloaded.config.embedding.model, 'demo-model')
  assert.equal(fs.readFileSync(loaded.file, 'utf8').includes('MK_TEST_SECRET_ENV'), true)
  assert.equal(fs.readFileSync(loaded.file, 'utf8').includes('unit-test-dummy-secret'), false)

  // Environment variable wins; missing secret error names the variable, never a value.
  assert.throws(
    () => resolveSecret({ envName: 'MK_TEST_SECRET_ENV', label: 'test secret' }),
    (error) => /MK_TEST_SECRET_ENV/.test(error.message) && /not configured/.test(error.message),
  )
  process.env.MK_TEST_SECRET_ENV = 'unit-test-dummy-secret'
  assert.equal(resolveSecret({ envName: 'MK_TEST_SECRET_ENV', label: 'test secret' }), 'unit-test-dummy-secret')
  const secretFile = path.join(home, 'secret.env')
  fs.writeFileSync(secretFile, '# local only\nMK_TEST_SECRET_ENV=unit-test-from-file\nOTHER=x\n', 'utf8')
  delete process.env.MK_TEST_SECRET_ENV
  assert.equal(parseSecretFile(secretFile, 'MK_TEST_SECRET_ENV'), 'unit-test-from-file')
  assert.equal(resolveSecret({ envName: 'MK_TEST_SECRET_ENV', file: secretFile, fileKey: 'MK_TEST_SECRET_ENV', label: 'test secret' }), 'unit-test-from-file')
  assert.equal(resolveSecret({ envName: 'MISSING_ENV', file: secretFile, fileKey: 'MISSING_ENV', label: 'x', allowMissing: true }), undefined)
})

test('host plugin: 15 tools, schemas valid, routes, tools work on a legacy SQLite config, dispose cleans up', async (t) => {
  const home = makeHome('dsh-mk-plugin-')
  const envKeys = ['DSH_MEMORY_KIT_HOME', 'DSH_MEMORY_KIT_ADAPTER', 'DSH_MEMORY_KIT_SQLITE_PATH', 'DSH_MEMORY_KIT_PROJECT']
  const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
  for (const key of envKeys) delete process.env[key]
  t.after(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    fs.rmSync(home, { recursive: true, force: true })
  })

  // 模拟旧用户：配置文件里显式是 SQLite（新用户默认是 MariaDB 11.8.8）。
  const seeded = loadConfig({ home })
  saveConfig(home, { ...seeded.config, adapter: 'sqlite' })

  const tools = new Map()
  const routes = []
  const effects = []
  const logs = []
  const ctx = {
    logger: { info: (message) => logs.push(String(message)), warn: (message) => logs.push(`WARN ${message}`) },
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => { const index = routes.indexOf(route); if (index >= 0) routes.splice(index, 1) }
      },
    },
    effect(fn) {
      const dispose = fn()
      effects.push(typeof dispose === 'function' ? dispose : () => {})
    },
  }
  assert.equal(plugin.name, 'dsh-memory-kit')
  assert.deepEqual(plugin.inject, ['tools', 'webServer'])
  plugin.apply(ctx, { home })
  assert.ok(logs.some((line) => line.includes('ready (lazy)') && line.includes('adapter=sqlite') && line.includes('off (text-only)')))
  assert.equal(effects.length, 1)

  const expectedTools = ['memory_write', 'memory_search', 'memory_get', 'memory_recent', 'memory_seal', 'memory_verify', 'memory_feedback', 'memory_stale', 'memory_health', 'memory_commit', 'memory_status', 'memory_backfill', 'memory_migrate', 'memory_export', 'memory_import']
  assert.deepEqual([...tools.keys()].sort(), [...expectedTools].sort())
  for (const name of expectedTools) {
    const tool = tools.get(name)
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20, `${name} needs a useful description`)
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.parameters.properties, 'object')
    if (tool.parameters.required !== undefined) assert.ok(Array.isArray(tool.parameters.required), `${name} required must be an array`)
    for (const [prop, schema] of Object.entries(tool.parameters.properties)) {
      assert.equal(schema.required, undefined, `${name}.${prop} must not put required:true inside a property`)
    }
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
    const rendered = tool.output.render({}, 'hello')
    assert.deepEqual(rendered, [{ type: 'text', text: 'hello' }])
  }
  assert.deepEqual(tools.get('memory_search').parameters.required, ['query'])
  assert.deepEqual(tools.get('memory_write').parameters.required, ['title', 'body'])
  assert.equal(tools.get('memory_migrate').parameters.properties.dryRun.type, 'boolean')
  assert.match(tools.get('memory_migrate').parameters.properties.dryRun.description, /Default true/)
  assert.equal(routes.length, 3)
  const graphRoute = routes.find((route) => route.path === '/dsh-memory-kit/graph')
  const entryRoute = routes.find((route) => route.path === '/dsh-memory-kit/entry')
  const workbenchRoute = routes.find((route) => route.path === '/dsh-memory-kit/workbench')
  assert.ok(graphRoute && entryRoute && workbenchRoute)
  assert.equal(graphRoute.kind, 'exact')
  assert.equal(entryRoute.kind, 'exact')
  assert.equal(workbenchRoute.kind, 'exact')
  assert.equal(workbenchRoute.auth, 'required', 'the workbench can create databases/accounts, so it requires the DSH session')

  const run = async (name, args) => tools.get(name).execute(args)
  const written = await run('memory_write', { title: '插件测试记忆', body: '中文写入与检索测试；向量不是必需项。', kind: 'decision', tags: 'plugin,测试' })
  assert.match(written, /stored #1/)
  const committed = await run('memory_commit', { title: '提交去重', body: '没有向量时普通写入，跳过去重。', kind: 'note', tags: 'plugin' })
  assert.match(committed, /stored #2/)
  assert.match(committed, /dedupe skipped/)
  const search = await run('memory_search', { query: '中文写入' })
  assert.match(search, /text-only search/)
  assert.match(search, /#1/)
  const got = await run('memory_get', { id: 1 })
  assert.match(got, /插件测试记忆/)
  assert.match(got, /向量不是必需项/)
  const recent = await run('memory_recent', {})
  assert.match(recent, /#1/)
  assert.match(recent, /#2/)
  const status = await run('memory_status', {})
  assert.match(status, /backend: sqlite/)
  assert.match(status, /embedding: disabled \(text-only mode — recommended to enable for better semantic recall\)/)
  assert.ok(status.includes(`config: ${path.join(home, 'config.json')}`), 'status should print the explicit home config path')
  assert.match(await run('memory_stale', {}), /no stale memories/)
  assert.match(await run('memory_verify', { ids: '1' }), /re-verified 1/)

  await assert.rejects(() => run('memory_backfill', {}), /embeddings are not configured/)
  await assert.rejects(() => run('memory_migrate', {}), /configure mariadb\.host/)
  const exported = await run('memory_export', { outputPath: 'backup/export.jsonl' })
  assert.match(exported, /exported 2 entr\(ies\)/)
  const exportPath = path.join(home, 'backup', 'export.jsonl')
  assert.equal(fs.existsSync(exportPath), true)
  const lines = fs.readFileSync(exportPath, 'utf8').trim().split(/\r?\n/)
  assert.equal(lines.length, 2)
  assert.equal(JSON.parse(lines[0]).title, '插件测试记忆')
  assert.equal(JSON.parse(lines[0]).embedding, undefined, 'text-only export omits the unused vector field')
  const imported = await run('memory_import', { inputPath: 'backup/export.jsonl' })
  assert.match(imported, /imported 2 line\(s\): inserted 0, updated 0, identical 2/)

  // Read-only routes.
  let res = fakeResponse()
  await graphRoute.handler({ method: 'GET' }, res)
  assert.equal(res.statusCode, 200)
  const graph = res.json()
  assert.equal(graph.ok, true)
  assert.equal(graph.backend, 'sqlite')
  assert.equal(graph.vectorEnabled, false)
  assert.equal(graph.nodes.length, 2)
  assert.equal(graph.stats.entries, 2)
  assert.equal(graph.stats.embedded, 0)
  assert.ok(graph.nodes.every((node) => typeof node.id === 'string' && node.id.length > 0))

  res = fakeResponse()
  await entryRoute.handler({ method: 'GET', url: '/dsh-memory-kit/entry?id=1' }, res)
  assert.equal(res.statusCode, 200)
  const entryBody = res.json()
  assert.equal(entryBody.ok, true)
  assert.equal(entryBody.entry.id, 1)
  assert.deepEqual(entryBody.entry.tags, ['plugin', '测试'])
  assert.equal('embedding' in entryBody.entry, false, 'entry route must not send vectors to the browser')

  res = fakeResponse()
  await entryRoute.handler({ method: 'GET', url: '/dsh-memory-kit/entry?id=abc' }, res)
  assert.equal(res.statusCode, 400)
  assert.equal(res.json().ok, false)
  res = fakeResponse()
  await entryRoute.handler({ method: 'GET', url: '/dsh-memory-kit/entry?id=999' }, res)
  assert.equal(res.statusCode, 404)
  res = fakeResponse()
  await entryRoute.handler({ method: 'POST', url: '/dsh-memory-kit/entry?id=1' }, res)
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.allow, 'GET')
  res = fakeResponse()
  await graphRoute.handler({ method: 'POST' }, res)
  assert.equal(res.statusCode, 405)

  // Workbench (legacy SQLite config): reports the memory system, but no MariaDB server is configured.
  res = fakeResponse()
  await workbenchRoute.handler({ method: 'GET', url: '/dsh-memory-kit/workbench' }, res)
  assert.equal(res.statusCode, 200)
  const wb = res.json()
  assert.equal(wb.ok, true)
  assert.equal(wb.kit.adapter, 'sqlite')
  assert.equal(wb.memory.ok, true)
  assert.equal(wb.memory.backend, 'sqlite')
  assert.equal(wb.memory.counts.total, 2)
  assert.equal(wb.memory.recent[0].id, 2, 'recent entries are newest first')
  assert.equal(wb.server.reachable, false)
  assert.equal(wb.server.configured, false)
  res = fakeResponse()
  await workbenchRoute.handler({ method: 'PUT', url: '/dsh-memory-kit/workbench' }, res)
  assert.equal(res.statusCode, 405)

  const sealed = await run('memory_seal', { ids: '1', mode: 'archived', reason: 'test' })
  assert.match(sealed, /sealed 1 entr\(ies\) as archived: 1/)
  const afterSealSearch = await run('memory_search', { query: '中文写入' })
  assert.ok(!afterSealSearch.includes('#1'), 'archived row must not appear in search results')
  res = fakeResponse()
  await entryRoute.handler({ method: 'GET', url: '/dsh-memory-kit/entry?id=1' }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().entry.status, 'archived')
  assert.ok(res.json().entry.tags.includes('sealed:test'))

  // Disposal unregisters tools/routes and closes the runtime.
  for (const dispose of effects.reverse()) dispose()
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(tools.size, 0)
  assert.equal(routes.length, 0)
})

test('client module: registers under dsh-memory-kit in both slots, uses PI TOWER palette, theme-aware tokens and themed native selects', async () => {
  const code = fs.readFileSync(path.join(REPO, 'client.js'), 'utf8')
  assert.equal(code.includes("@local/memory-graph"), false)
  assert.equal(code.includes('/dsh-memory-graph/'), false)
  assert.ok(code.includes("id: 'dsh-memory-kit'"))
  assert.ok(code.includes('/dsh-memory-kit/graph'))
  assert.ok(code.includes('/dsh-memory-kit/entry?id='))
  for (const token of ['#d99a6c', '#7ee0c6', '#151b23', '#0d1219', '#e2e8f0', '#94a3b8']) {
    assert.ok(code.includes(token), `expected PI TOWER palette token ${token}`)
  }
  // Palette follows the DSH theme: :root carries the light values, body[data-ds-dark-theme] restores
  // the original dark slate palette, and every PI token resolves through a --mk-* variable.
  assert.match(code, /const PI = \{[\s\S]*?base: 'var\(--mk-base\)'[\s\S]*?text: 'var\(--mk-text\)'/)
  assert.match(code, /:root\{--mk-base:#ffffff;[\s\S]*?--mk-text:#1f2328;/)
  assert.match(code, /body\[data-ds-dark-theme\]\{--mk-base:#0d1219;[\s\S]*?--mk-text:#e2e8f0;/)
  assert.match(code, /const MK_THEME_CSS = \[[\s\S]*?\n    \]\.join\('\\n'\)/)
  assert.ok(code.includes('ensureThemeCss'), 'theme variable stylesheet must be injected once')
  // Native select + option must use the PI tokens (no hardcoded dark color-scheme: they inherit the host scheme).
  const nativeStart = code.indexOf('const NATIVE_SELECT_STYLE')
  const nativeBlock = code.slice(nativeStart, code.indexOf('const NATIVE_OPTION_STYLE'))
  assert.match(nativeBlock, /background:\s*PI\.surface[\s\S]*?backgroundColor:\s*PI\.surface[\s\S]*?color:\s*PI\.text/)
  assert.ok(!nativeBlock.includes('colorScheme'), 'native selects must not pin colorScheme to dark')
  assert.match(code, /const NATIVE_OPTION_STYLE = \{[\s\S]*?background:\s*PI\.surface[\s\S]*?backgroundColor:\s*PI\.surface[\s\S]*?color:\s*PI\.text/)
  assert.match(code, /\.\.\.NATIVE_SELECT_STYLE/)
  assert.ok((code.match(/style:\s*NATIVE_OPTION_STYLE/g) ?? []).length >= 2, 'graph and workbench options set explicit dark styles')
  assert.match(code, /h\('option', \{ value: '\*', style: NATIVE_OPTION_STYLE \}, `全部项目/, 'the "all projects" option sets explicit dark style')
  for (const marker of ['layoutGraph3D', 'GraphCanvas3D', 'yaw', 'pitch', 'wheel', '记忆图谱']) {
    assert.ok(code.includes(marker), `3D graph interaction marker missing: ${marker}`)
  }

  let captured
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { captured = definition } }, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} },
    console,
    fetch: () => { throw new Error('factory evaluation must not fetch') },
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.ok(captured, 'client must call window.__ModuleLoader__.load')
  assert.equal(captured.id, 'dsh-memory-kit')
  assert.equal(typeof captured.factory, 'function')
  const fakeReact = {
    createElement(tag, props, ...children) {
      return { tag, props: props ?? {}, children }
    },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useMemo(factory) { return factory() },
    useCallback(fn) { return fn },
    useRef(value) { return { current: value } },
  }
  const client = captured.factory((request) => {
    assert.equal(request, 'react')
    return fakeReact
  })
  assert.equal(client.inject.length, 1)
  assert.equal(client.inject[0], 'slots')
  assert.equal(typeof client.apply, 'function')
  const registrations = []
  client.apply({
    slots: {
      inject(name, callback) { return callback() },
      register(options, component) {
        registrations.push({ options, component })
        return { options, component }
      },
    },
  })
  assert.equal(registrations.length, 4)
  const header = registrations.find((item) => item.options.name === 'conversation.session.header.utilities')
  const overlay = registrations.find((item) => item.options.name === 'shell.overlay')
  const sidebarEntry = registrations.find((item) => item.options.name === 'sidebar.panellist')
  const mainEntry = registrations.find((item) => item.options.name === 'main')
  assert.ok(header && overlay)
  assert.ok(sidebarEntry && mainEntry, 'workbench adds a left-menu entry and a main panel')
  assert.equal(sidebarEntry.options.id, 'memory-kit-workbench')
  assert.equal(sidebarEntry.options.label, '记忆系统管理')
  assert.equal(mainEntry.options.key, 'memory-kit-workbench')
  assert.equal(typeof sidebarEntry.component, 'function')
  assert.equal(typeof mainEntry.component, 'function')
  assert.match(JSON.stringify(sidebarEntry.component()), /svg/)
  assert.equal(header.options.id, 'memory-graph')
  assert.equal(header.options.order, -3)
  assert.equal(overlay.options.id, 'memory-graph.overlay')
  assert.equal(typeof header.component, 'function')
  assert.equal(typeof overlay.component, 'function')
  const tree = header.component()
  assert.equal(tree.tag, 'button')
  assert.equal(tree.props['aria-label'], '记忆图谱')
  const textNodes = JSON.stringify(tree)
  assert.ok(textNodes.includes('记忆图谱'))
  assert.equal(overlay.component(), null, 'overlay starts closed')
  // The main slot now wraps WorkbenchPanel so that slot props (useSessions) can be forwarded
  // to the embedded ledger board. Render the wrapper's element with the fake React.
  const wrapped = mainEntry.component({ useSessions: () => undefined })
  assert.equal(typeof wrapped.tag, 'function')
  const workbenchTree = wrapped.tag(wrapped.props)
  assert.equal(workbenchTree.tag, 'div')
  assert.ok(JSON.stringify(workbenchTree).includes('正在读取记忆系统与数据库状态'))
  // Workbench tabs: overview / projects / memory ledger (embedded ledger board).
  for (const marker of ['概览', '项目', '记忆台账', '__dshMemoryLedgerBoard', 'LEDGER_EMBED_CSS', 'memory_projects',
    // Workbench safety + one-step database form: no "设为记忆库" button once a memory database is
    // bound; generated mixed-case letter+digit password with a copy button.
    'hasBoundLibrary', 'generateDbPassword', 'copyTextToClipboard', '复制密码', '重新生成', '用户名（与数据库名相同）']) {
    assert.ok(code.includes(marker), `workbench integration marker missing: ${marker}`)
  }
})

test('default MariaDB backend: unconfigured tools point to the install skill; workbench reports not ready', async (t) => {
  const home = makeHome('dsh-mk-default-mdb-')
  const envKeys = ['DSH_MEMORY_KIT_HOME', 'DSH_MEMORY_KIT_ADAPTER', 'DSH_MEMORY_KIT_SQLITE_PATH', 'DSH_MEMORY_KIT_PROJECT']
  const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
  for (const key of envKeys) delete process.env[key]
  t.after(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    fs.rmSync(home, { recursive: true, force: true })
  })
  const tools = new Map()
  const routes = []
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {} },
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { const dispose = fn(); disposers.push(typeof dispose === 'function' ? dispose : () => {}) },
  }
  plugin.apply(ctx, { home })
  await assert.rejects(
    () => tools.get('memory_write').execute({ title: 'x', body: 'y' }),
    (error) => /MariaDB 尚未配置/.test(error.message) && /dsh-memory-kit-mariadb-install/.test(error.message) && /11\.8\.8/.test(error.message),
  )
  await assert.rejects(
    () => tools.get('memory_search').execute({ query: 'x' }),
    /MariaDB 尚未配置/,
  )
  const workbenchRoute = routes.find((route) => route.path === '/dsh-memory-kit/workbench')
  const res = fakeResponse()
  await workbenchRoute.handler({ method: 'GET', url: '/dsh-memory-kit/workbench' }, res)
  assert.equal(res.statusCode, 200)
  const state = res.json()
  assert.equal(state.ok, true)
  assert.equal(state.kit.adapter, 'mariadb')
  assert.equal(state.memory.ok, false)
  assert.match(state.memory.error, /MariaDB 尚未配置/)
  assert.match(state.memory.hint, /dsh-memory-kit-mariadb-install/)
  assert.equal(state.server.reachable, false)
  assert.equal(state.server.configured, false)
  // Invalid action → 400 with a readable error, never a crash.
  const badRes = fakeResponse()
  const { Readable } = await import('node:stream')
  const req = Readable.from([Buffer.from(JSON.stringify({ action: 'db-create', name: 'bad-name; DROP' }))])
  req.method = 'POST'
  req.url = '/dsh-memory-kit/workbench'
  await workbenchRoute.handler(req, badRes)
  assert.equal(badRes.statusCode, 400)
  assert.equal(badRes.json().ok, false)
  assert.match(badRes.json().error, /尚未配置 MariaDB|管理员|数据库名/)
  for (const dispose of disposers.reverse()) dispose()
})
