/**
 * MariaDB instance administration used by the 「记忆系统管理」 workbench.
 *
 * Two privilege levels:
 *   • admin connection (config.mariadb.adminUser + adminPasswordEnv / adminPasswordFile)
 *     — used to list accounts and to create databases/accounts and grant privileges;
 *   • app connection (the kit's own user) — used read-only for the server overview
 *     when no admin credentials are configured.
 *
 * Nothing in this module ever returns or logs a stored password: a password
 * generated for a new account is revealed exactly once in the create answer.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { MARIADB_INSTALL_HINT, mariadbMissingFields, resolveSecret, saveConfig } from './config.js'

const IDENT_RE = /^[A-Za-z0-9_]{1,64}$/
const ACCOUNT_RE = /^[A-Za-z0-9_]{1,48}$/
const HOST_RE = /^[A-Za-z0-9_.:%-]{1,191}$/
const COLLATIONS = ['utf8mb4_general_ci', 'utf8mb4_unicode_ci', 'utf8mb4_bin']
// "test" is the empty database created by mariadb-install-db by default; the workbench hides it like other non-business schemas.
const SYSTEM_DATABASES = new Set(['information_schema', 'mysql', 'performance_schema', 'sys', 'test'])
const PRIVILEGE_MODES = {
  readwrite: 'SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP',
  readonly: 'SELECT',
  all: 'ALL PRIVILEGES',
}

function requireName(value, label, re = IDENT_RE) {
  const text = String(value ?? '').trim()
  if (!re.test(text)) throw new Error(`${label} 只能由字母、数字与下划线组成（不超过 64 个字符），收到：${text || '(空)'}`)
  return text
}

function requireDatabaseName(value) {
  const name = requireName(value, '数据库名')
  if (SYSTEM_DATABASES.has(name.toLowerCase())) throw new Error(`不能把系统库 ${name} 当作记忆库`)
  return name
}

function requireAccountName(value) {
  return requireName(value, '账号名', ACCOUNT_RE)
}

function requireHost(value) {
  const host = String(value ?? 'localhost').trim() || 'localhost'
  if (!HOST_RE.test(host)) throw new Error('主机名只能是 localhost、127.0.0.1、% 或普通主机名')
  return host
}

export function randomPassword(length = 32) {
  // base64url alphabet: A-Z a-z 0-9 - _ (no quotes, backslashes or shell metacharacters)
  let text = ''
  while (text.length < length) text += crypto.randomBytes(48).toString('base64url')
  return text.slice(0, length)
}

/**
 * Random password made only of uppercase letters, lowercase letters and digits, guaranteed to
 * contain at least one of each class. Look-alike characters (0/O, 1/l/I) are left out so the
 * password is easy to copy by hand. Used for auto-generated database account passwords.
 */
export function randomAlnumPassword(length = 20) {
  const size = Math.max(8, Number(length) || 20)
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghijkmnpqrstuvwxyz'
  const digits = '23456789'
  const all = upper + lower + digits
  const pick = (set) => set[crypto.randomInt(set.length)]
  const chars = [pick(upper), pick(lower), pick(digits)]
  while (chars.length < size) chars.push(pick(all))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    const tmp = chars[i]; chars[i] = chars[j]; chars[j] = tmp
  }
  return chars.join('')
}

export function adminCredentials(config) {
  const cfg = config?.mariadb ?? {}
  const user = String(process.env.MEMORY_KIT_MARIADB_ADMIN_USER || cfg.adminUser || 'root').trim() || 'root'
  let password
  try {
    password = resolveSecret({
      envName: cfg.adminPasswordEnv, file: cfg.adminPasswordFile || undefined,
      fileKey: cfg.adminPasswordEnv || 'password', label: 'MariaDB admin password', allowMissing: true,
    })
  } catch { password = undefined }
  return { user, password: password ?? '' }
}

function appCredentials(config) {
  const cfg = config?.mariadb ?? {}
  let password = ''
  try {
    password = resolveSecret({
      envName: cfg.passwordEnv, file: cfg.passwordFile || undefined,
      fileKey: cfg.passwordEnv || 'password', label: 'MariaDB password', allowMissing: true,
    }) ?? ''
  } catch { password = '' }
  return { user: String(cfg.user ?? '').trim(), password }
}

async function connectAs(config, { user, password, database }) {
  let mysql
  try {
    mysql = (await import('mysql2/promise')).default
  } catch {
    throw new Error('memory-kit: 缺少依赖 mysql2（请在插件目录运行 npm install）')
  }
  const cfg = config.mariadb ?? {}
  return mysql.createConnection({
    host: String(cfg.host ?? '').trim(),
    port: Number(cfg.port) || 3306,
    user,
    password: password ?? '',
    database: database || undefined,
    charset: 'utf8mb4',
    connectTimeout: Number(cfg.connectTimeoutMs) || 10000,
    timezone: 'Z',
  })
}

export async function openAdmin(config) {
  if (!String(config?.mariadb?.host ?? '').trim()) {
    throw new Error(`尚未配置 MariaDB 实例地址（mariadb.host 为空）。${MARIADB_INSTALL_HINT}`)
  }
  const admin = adminCredentials(config)
  try {
    return await connectAs(config, { user: admin.user, password: admin.password })
  } catch (error) {
    const hint = error?.code === 'ER_ACCESS_DENIED_ERROR'
      ? `管理员账号 ${admin.user} 登录被拒绝：请检查 config.json 的 mariadb.adminUser / adminPasswordEnv / adminPasswordFile（安装脚本会写好）`
      : (error?.code === 'ECONNREFUSED' ? '连不上 MariaDB：实例可能没有启动' : String(error?.message ?? error))
    throw new Error(`无法以管理员身份连接 MariaDB：${hint}`)
  }
}

function appHint(error) {
  const code = error?.code ?? ''
  if (code === 'ECONNREFUSED') return `无法连接 MariaDB（${error.message}）：实例可能没有启动。${MARIADB_INSTALL_HINT}`
  return String(error?.message ?? error)
}

/**
 * Where the list of accounts lives. Most MariaDB servers expose the `mysql.user` view, but a
 * hardened / hand-initialized instance may only have the underlying `mysql.global_priv` table
 * (no `mysql.user` view → ER_NO_SUCH_TABLE, 1146). Both expose `User` and `Host` columns.
 */
async function accountTable(conn) {
  try {
    await conn.query('SELECT 1 FROM mysql.user LIMIT 0')
    return 'mysql.user'
  } catch (error) {
    if (error?.code === 'ER_NO_SUCH_TABLE' || error?.errno === 1146) return 'mysql.global_priv'
    throw error
  }
}

/** Read-only server overview: version, databases, accounts (accounts only with admin credentials). */
export async function serverOverview(config) {
  const cfg = config?.mariadb ?? {}
  if (!String(cfg.host ?? '').trim()) {
    return { reachable: false, configured: false, error: '尚未配置 MariaDB 实例地址（mariadb.host 为空）', hint: MARIADB_INSTALL_HINT }
  }
  let conn = null
  let mode = 'admin'
  let adminError = ''
  try {
    conn = await openAdmin(config)
  } catch (error) {
    adminError = error.message
  }
  if (!conn) {
    mode = 'app'
    try {
      conn = await connectAs(config, { ...appCredentials(config), database: cfg.database || undefined })
    } catch (error) {
      return { reachable: false, configured: Boolean(cfg.user && cfg.database), error: appHint(error), adminError, hint: MARIADB_INSTALL_HINT }
    }
  }
  try {
    const [versionRows] = await conn.query('SELECT VERSION() AS version')
    const version = String(versionRows[0]?.version ?? '')
    let grantsText = ''
    if (mode === 'admin') {
      const [grants] = await conn.query('SHOW GRANTS')
      grantsText = grants.map((row) => Object.values(row).join(' ')).join('\n')
    }
    const isAdmin = /ALL PRIVILEGES ON \*\.\*/i.test(grantsText) || /GRANT OPTION/i.test(grantsText)
    const databases = await listDatabases(conn, config)
    let users = []
    let usersNote = ''
    if (mode === 'admin') {
      users = await listAccounts(conn)
    } else {
      usersNote = '未配置管理员凭据：仅能显示数据库，账号列表与建库/建账号需要管理员账号（安装脚本会配置 dsh_mem_admin）。'
    }
    return {
      reachable: true, configured: true, version, mode, isAdmin,
      adminError: mode === 'admin' ? '' : adminError,
      host: String(cfg.host ?? '').trim(), port: Number(cfg.port) || 3306,
      databases, users, usersNote,
    }
  } catch (error) {
    return { reachable: false, configured: true, error: String(error?.message ?? error), adminError, hint: MARIADB_INSTALL_HINT }
  } finally {
    try { await conn.end() } catch { /* already closed */ }
  }
}

async function listDatabases(conn, config) {
  const [rows] = await conn.query(
    `SELECT s.SCHEMA_NAME AS name, s.DEFAULT_CHARACTER_SET_NAME AS charset, s.DEFAULT_COLLATION_NAME AS collation,
            (SELECT COUNT(*) FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA = s.SCHEMA_NAME) AS tables_count,
            (SELECT ROUND(COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) / 1048576, 2) FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA = s.SCHEMA_NAME) AS size_mb
       FROM information_schema.SCHEMATA s ORDER BY s.SCHEMA_NAME`,
  )
  const current = String(config?.mariadb?.database ?? '').trim()
  const result = []
  for (const row of rows) {
    const name = String(row.name)
    const entry = {
      name,
      charset: String(row.charset ?? ''),
      collation: String(row.collation ?? ''),
      tables: Number(row.tables_count) || 0,
      sizeMb: Number(row.size_mb) || 0,
      system: SYSTEM_DATABASES.has(name.toLowerCase()),
      current: name === current,
      utf8mb4: String(row.charset ?? '').toLowerCase() === 'utf8mb4',
      memoryEntries: null,
      activeEntries: null,
    }
    if (!entry.system && IDENT_RE.test(name)) {
      try {
        const [counts] = await conn.query(
          `SELECT COUNT(*) AS total, SUM(status = 'active') AS active FROM \`${name}\`.memory_entries`,
        )
        entry.memoryEntries = Number(counts[0]?.total) || 0
        entry.activeEntries = Number(counts[0]?.active) || 0
      } catch { /* no memory_entries table or no privilege: keep null */ }
    }
    result.push(entry)
  }
  return result
}

async function listAccounts(conn) {
  const table = await accountTable(conn)
  const [rows] = await conn.query(`SELECT User AS user, Host AS host FROM ${table} ORDER BY User, Host`)
  const systemNames = ['root', 'mariadb.sys', 'mysql', 'public', 'healthcheck']
  return rows.map((row) => ({ user: String(row.user), host: String(row.host), system: systemNames.includes(String(row.user).toLowerCase()) }))
}

/* ------------------------------------------------------------------ *
 * Mutating actions (always through the admin connection)
 * ------------------------------------------------------------------ */

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS memory_entries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    project VARCHAR(64) NOT NULL,
    kind VARCHAR(24) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body MEDIUMTEXT NOT NULL,
    tags VARCHAR(255) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    superseded_by BIGINT UNSIGNED NULL,
    verified_at DATETIME(3) NULL,
    session_tag VARCHAR(16) NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_project_kind (project, kind),
    KEY idx_updated (updated_at),
    KEY idx_status_updated (status, updated_at),
    KEY idx_kind_updated (kind, updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
  `CREATE TABLE IF NOT EXISTS memory_kit_meta (
    k VARCHAR(64) NOT NULL PRIMARY KEY,
    v LONGTEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
]

export async function createDatabase(config, { name, collation = 'utf8mb4_general_ci', initSchema = true } = {}) {
  const dbName = requireDatabaseName(name)
  const coll = COLLATIONS.includes(collation) ? collation : 'utf8mb4_general_ci'
  const conn = await openAdmin(config)
  try {
    const [exists] = await conn.query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [dbName])
    if (exists.length) {
      return { ok: true, created: false, name: dbName, message: `数据库 ${dbName} 已存在，未改动它` }
    }
    await conn.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE ${coll}`)
    let schemaInitialized = false
    if (initSchema) {
      await conn.query(`USE \`${dbName}\``)
      for (const sql of SCHEMA_STATEMENTS) await conn.query(sql)
      schemaInitialized = true
    }
    // Make a freshly created database usable as the memory database right away by granting the
    // kit's current app account (only accounts that already exist; never creates users here).
    let grantedTo = []
    let grantWarning = ''
    try {
      grantedTo = await grantAppAccountOnDatabase(conn, config, dbName)
    } catch (error) {
      grantWarning = String(error?.message ?? error)
    }
    const grantNote = grantedTo.length
      ? `，并授权给当前记忆账号 ${grantedTo.join('、')}`
      : (grantWarning ? `；但授权给当前记忆账号失败（${grantWarning}），请在「数据库账号」里为该库创建账号并勾选切换` : '')
    return {
      ok: true, created: true, name: dbName, collation: coll, schemaInitialized, grantedTo, grantWarning,
      message: `已建立数据库 ${dbName}（utf8mb4 / ${coll}）${schemaInitialized ? '，并建好记忆表 memory_entries 与 memory_kit_meta' : ''}${grantNote}`,
    }
  } finally {
    try { await conn.end() } catch { /* ignore */ }
  }
}

/**
 * The remote counterpart of a self-installed instance: when the kit talks to a MariaDB server on
 * another machine, an account at 'localhost' would be useless. Use the exact address this computer
 * connects from (MySQL reports it in USER()) — never '%' (any host).
 */
async function detectAccountHost(config, conn) {
  const serverHost = String(config?.mariadb?.host ?? '').trim().toLowerCase()
  if (!serverHost || serverHost === 'localhost' || serverHost === '127.0.0.1' || serverHost === '::1') return 'localhost'
  try {
    const [[row]] = await conn.query('SELECT USER() AS u')
    const raw = String(row?.u ?? '')
    const at = raw.lastIndexOf('@')
    const client = at >= 0 ? raw.slice(at + 1).trim() : ''
    if (client && client !== 'localhost' && HOST_RE.test(client)) return client
  } catch { /* fall through to the explicit error below */ }
  throw new Error('无法识别本机连接 MariaDB 所用的来源地址，请在请求里显式指定账号主机 host（例如本机局域网 IP）')
}

/**
 * Grant the kit's current app account read/write privileges on one database (for every host
 * where that account exists). Returns the list of granted account@host entries.
 * The admin account itself is left untouched.
 */
async function grantAppAccountOnDatabase(conn, config, dbName) {
  const appUser = String(config?.mariadb?.user ?? '').trim()
  if (!appUser || appUser === adminCredentials(config).user) return []
  const table = await accountTable(conn)
  const [rows] = await conn.query(`SELECT Host AS host FROM ${table} WHERE User = ? ORDER BY Host`, [appUser])
  const hosts = rows.map((row) => String(row.host)).filter((host) => HOST_RE.test(host))
  if (!hosts.length) return []
  const grantedTo = []
  for (const h of hosts) {
    await conn.query(`GRANT ${PRIVILEGE_MODES.readwrite} ON \`${dbName}\`.* TO '${appUser}'@'${h}'`)
    grantedTo.push(`${appUser}@${h}`)
  }
  await conn.query('FLUSH PRIVILEGES')
  return grantedTo
}

function secretFilePath(home, user) {
  return path.join(home, 'secrets', `mariadb-${user}.pw`)
}

export async function createAccount(config, home, {
  user, host = '', database, mode = 'readwrite', password = '', switchKit = false,
} = {}) {
  const account = requireAccountName(user)
  const explicitHost = String(host ?? '').trim()
  const dbName = requireDatabaseName(database)
  const privileges = PRIVILEGE_MODES[mode]
  if (!privileges) throw new Error('权限模式只能是 readwrite（读写）/ readonly（只读）/ all（该库全部权限）')
  const provided = String(password ?? '')
  if (provided && (provided.length < 10 || provided.length > 128)) throw new Error('自定义密码长度需在 10–128 个字符之间；留空则自动生成 32 位字母+数字随机密码')
  const secret = provided || randomAlnumPassword(32)
  const conn = await openAdmin(config)
  // One account per chosen host (default localhost). On a normal instance (skip_name_resolve=0)
  // a TCP connection to 127.0.0.1 resolves back to localhost and matches 'user'@'localhost';
  // a server with skip_name_resolve=1 would never match it, so refuse early instead of
  // creating an account that cannot log in.
  // Remote instance: host defaults to the address this computer connects from.
  try {
    const accountHost = explicitHost ? requireHost(explicitHost) : await detectAccountHost(config, conn)
    const accounts = [accountHost]
    if (accountHost === 'localhost') {
      const [[flag]] = await conn.query('SELECT @@skip_name_resolve AS snr')
      if (Number(flag?.snr) === 1) {
        throw new Error("这个实例启用了 skip_name_resolve，'账号'@'localhost' 无法匹配 TCP 连接；请把主机改成 127.0.0.1 再创建。本次未做改动。")
      }
    }
    const [dbExists] = await conn.query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [dbName])
    if (!dbExists.length) throw new Error(`数据库 ${dbName} 不存在，请先建立数据库`)
    const table = await accountTable(conn)
    for (const h of accounts) {
      const [existing] = await conn.query(`SELECT 1 FROM ${table} WHERE User = ? AND Host = ?`, [account, h])
      if (existing.length) throw new Error(`账号 '${account}'@'${h}' 已存在；为避免覆盖已有密码，本次未做改动，请换一个账号名`)
    }
    for (const h of accounts) {
      await conn.query(`CREATE USER '${account}'@'${h}' IDENTIFIED BY ?`, [secret])
      await conn.query(`GRANT ${privileges} ON \`${dbName}\`.* TO '${account}'@'${h}'`)
    }
    await conn.query('FLUSH PRIVILEGES')

    const passwordFile = secretFilePath(home, account)
    fs.mkdirSync(path.dirname(passwordFile), { recursive: true, mode: 0o700 })
    fs.writeFileSync(passwordFile, `${secret}\n`, { encoding: 'utf8', mode: 0o600 })
    try { fs.chmodSync(passwordFile, 0o600) } catch { /* best effort on Windows */ }

    let switched = false
    if (switchKit) {
      saveConfig(home, {
        ...config,
        adapter: 'mariadb',
        mariadb: {
          ...config.mariadb,
          database: dbName,
          user: account,
          passwordFile,
          // 密码由本工作台生成的受限文件承载；清空 env 名称，避免进程里遗留的同名变量（如旧账号的）盖过它。
          passwordEnv: '',
        },
      })
      switched = true
    }
    return {
      ok: true, user: account, accounts: accounts.map((h) => `${account}@${h}`),
      database: dbName, mode, passwordFile, switched,
      password: secret, passwordShownOnce: true,
      message: `已创建账号 ${accounts.map((h) => `${account}@${h}`).join('、')} 并授予 ${dbName} 的${mode === 'readonly' ? '只读' : mode === 'all' ? '全部' : '读写'}权限${switched ? '；记忆系统已切换到这个库和账号' : ''}`,
    }
  } finally {
    try { await conn.end() } catch { /* ignore */ }
  }
}

/**
 * One-step "new memory database + its own account": creates the database (memory tables
 * optional), then creates the account (default: same name as the database) with the supplied
 * password or a generated mixed-case letter+digit password, grants it read/write on that
 * database and writes the password into the restricted secrets file. Never switches the kit to
 * the new database. If the account step fails, the freshly created (empty) database is dropped
 * again so nothing half-made is left behind.
 */
export async function createDatabaseWithAccount(config, home, {
  name, collation = 'utf8mb4_general_ci', initSchema = true, username = '', password = '', mode = 'readwrite',
} = {}) {
  const dbName = requireDatabaseName(name)
  const account = requireAccountName(String(username ?? '').trim() || dbName)
  const privileges = PRIVILEGE_MODES[mode]
  if (!privileges) throw new Error('权限模式只能是 readwrite（读写）/ readonly（只读）/ all（该库全部权限）')
  const provided = String(password ?? '')
  if (provided && (provided.length < 10 || provided.length > 128)) throw new Error('密码长度需在 10–128 个字符之间；留空则自动生成字母（含大小写）与数字的随机密码')
  const created = await createDatabase(config, { name: dbName, collation, initSchema })
  if (!created.created) return { ...created, account: null }
  let made
  try {
    made = await createAccount(config, home, {
      user: account, database: dbName, mode, password: provided || randomAlnumPassword(20), switchKit: false,
    })
  } catch (error) {
    let rollback = '回滚失败，请管理员手工检查并删除刚创建的空数据库'
    try {
      const conn = await openAdmin(config)
      try {
        await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``)
        rollback = `已回滚刚创建的空数据库 ${dbName}，未改动其它任何库`
      } finally {
        try { await conn.end() } catch { /* ignore */ }
      }
    } catch { /* keep the original failure */ }
    throw new Error(`建立账号 ${account} 失败（${error?.message ?? error}）；${rollback}`)
  }
  return {
    ...created, created: true, switched: false,
    account: { user: made.user, accounts: made.accounts, mode: made.mode, passwordFile: made.passwordFile },
    password: made.password, passwordFile: made.passwordFile,
    message: `${created.message}；已创建账号 ${made.accounts.join('、')} 并授予 ${dbName} 的${mode === 'readonly' ? '只读' : mode === 'all' ? '全部' : '读写'}权限。密码只显示这一次，同时写入受限文件 ${made.passwordFile}；记忆系统仍使用原来的记忆库，未被切换。`,
  }
}

/** Point the kit's own connection at an existing database (keeps current user unless user/passwordFile are given). */
export async function useDatabase(config, home, { database, user, passwordFile } = {}) {
  const dbName = requireDatabaseName(database)
  const conn = await openAdmin(config)
  try {
    const [dbExists] = await conn.query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [dbName])
    if (!dbExists.length) throw new Error(`数据库 ${dbName} 不存在`)
  } finally {
    try { await conn.end() } catch { /* ignore */ }
  }
  const nextMariadb = { ...config.mariadb, database: dbName }
  if (user) nextMariadb.user = requireAccountName(user)
  if (passwordFile) nextMariadb.passwordFile = String(passwordFile)
  // Prove that the account which would be saved can actually open the target database.
  // Switching without that check would turn a working memory system into "access denied".
  const probe = { ...config, adapter: 'mariadb', mariadb: nextMariadb }
  let appConn
  try {
    appConn = await connectAs(probe, { ...appCredentials(probe), database: dbName })
    await appConn.query('SELECT 1')
  } catch (error) {
    const denied = ['ER_DBACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_ERROR', 'ER_TABLEACCESS_DENIED_ERROR'].includes(error?.code)
    const who = nextMariadb.user
    throw new Error(denied
      ? `不能把记忆库切换到 ${dbName}：当前记忆账号 ${who} 无权访问这个库（${error.code || 'access denied'}）。请在「数据库账号」用 ${dbName} 创建一个账号并勾选「创建后让记忆系统使用这个账号与数据库」，或先由管理员给 ${who} 授予该库权限。现有配置未改动。`
      : `不能把记忆库切换到 ${dbName}：用记忆账号 ${who} 连接目标库失败（${error?.message ?? error}）。现有配置未改动。`)
  } finally {
    try { await appConn?.end() } catch { /* ignore */ }
  }
  saveConfig(home, { ...config, adapter: 'mariadb', mariadb: nextMariadb })
  return { ok: true, database: dbName, user: nextMariadb.user, message: `记忆系统已指向数据库 ${dbName}（账号 ${nextMariadb.user}）；若该库尚无记忆表，下一次读写会自动建立` }
}
