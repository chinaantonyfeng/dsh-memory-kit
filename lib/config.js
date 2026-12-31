/**
 * One user-level config for both halves of the kit (tools + graph):
 *   ~/.dsh/memory/config.json
 * No secrets live in this file — only env variable names or file paths.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stableStringify } from './util.js'

export function resolveHome(explicit) {
  if (typeof explicit === 'string' && explicit.trim()) return path.resolve(explicit.trim())
  if (process.env.DSH_MEMORY_KIT_HOME?.trim()) return path.resolve(process.env.DSH_MEMORY_KIT_HOME.trim())
  return path.join(os.homedir(), '.dsh', 'memory')
}

export function configPath(home) {
  return path.join(home, 'config.json')
}

export function defaultConfig(home) {
  return {
    // MariaDB 11.8.8 是默认后端；SQLite 仅作为旧数据来源/迁移兼容保留。
    adapter: 'mariadb',
    project: process.env.DSH_MEMORY_KIT_PROJECT?.trim() || 'default',
    sqlite: {
      path: path.join(home, 'memory.sqlite'),
      busyTimeoutMs: 5000,
      retryBudgetMs: 15000,
    },
    mariadb: {
      host: '',
      port: 3306,
      user: '',
      database: '',
      passwordEnv: 'MEMORY_KIT_MARIADB_PASSWORD',
      passwordFile: '',
      adminUser: 'root',
      adminPasswordEnv: 'MEMORY_KIT_MARIADB_ADMIN_PASSWORD',
      adminPasswordFile: '',
      connectTimeoutMs: 10000,
      queryTimeoutMs: 20000,
    },
    embedding: {
      endpoint: '',
      model: '',
      apiKeyEnv: 'MEMORY_KIT_EMBEDDING_KEY',
      apiKeyFile: '',
      dimensions: null,
      timeoutMs: 20000,
    },
    topK: 8,
    maxDistance: 0.92,
    relativeMargin: 0.18,
    decayPerDay: 0.003,
    decayCap: 0.30,
    staleDaysVolatile: 30,
    staleDaysStable: 365,
    dedupeDistance: 0.15,
    conflictDistance: 0.35,
    stalePenalty: 0.35,
    graph: {
      similarityThreshold: 0.32,
      similarityCap: 0.6,
      similarNeighbors: 4,
      cacheMs: 5000,
    },
  }
}

function mergeConfig(base, override) {
  const result = { ...base }
  for (const [key, value] of Object.entries(override ?? {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object' && !Array.isArray(base[key])) {
      result[key] = mergeConfig(base[key], value)
    } else if (value !== undefined) {
      result[key] = value
    }
  }
  return result
}

function normalize(config) {
  const next = structuredClone(config)
  // 任何非 sqlite 的取值都归到 MariaDB：它是产品默认后端，sqlite 只为旧数据与迁移测试保留。
  next.adapter = String(next.adapter ?? 'mariadb').toLowerCase() === 'sqlite' ? 'sqlite' : 'mariadb'
  next.project = String(next.project ?? 'default').trim() || 'default'
  next.topK = Math.min(Math.max(Number(next.topK) || 8, 1), 30)
  next.sqlite = next.sqlite ?? {}
  next.sqlite.busyTimeoutMs = Math.max(500, Number(next.sqlite.busyTimeoutMs) || 5000)
  next.sqlite.retryBudgetMs = Math.max(1000, Number(next.sqlite.retryBudgetMs) || 15000)
  next.mariadb = next.mariadb ?? {}
  next.mariadb.port = Number(next.mariadb.port) || 3306
  next.embedding = next.embedding ?? {}
  next.graph = { ...defaultConfig(os.homedir()).graph, ...(next.graph ?? {}) }
  return next
}

/** Load config, creating the default file on first use. */
export function loadConfig({ home, explicitHome } = {}) {
  const dir = home ?? resolveHome(explicitHome)
  const file = configPath(dir)
  let raw = {}
  if (fs.existsSync(file)) {
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
      throw new Error(`memory-kit: config file is not valid JSON: ${file} (${error.message})`)
    }
  } else {
    ensureConfigFile(dir)
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  }
  // Environment overrides are intentionally tiny: good for tests and throwaway runs.
  if (process.env.DSH_MEMORY_KIT_ADAPTER) raw.adapter = process.env.DSH_MEMORY_KIT_ADAPTER
  if (process.env.DSH_MEMORY_KIT_SQLITE_PATH) raw.sqlite = { ...(raw.sqlite ?? {}), path: process.env.DSH_MEMORY_KIT_SQLITE_PATH }
  if (process.env.DSH_MEMORY_KIT_PROJECT) raw.project = process.env.DSH_MEMORY_KIT_PROJECT
  const config = normalize(mergeConfig(defaultConfig(dir), raw))
  if (!path.isAbsolute(config.sqlite.path)) config.sqlite.path = path.resolve(dir, config.sqlite.path)
  return { config, home: dir, file }
}

export function ensureConfigFile(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const file = configPath(home)
  if (!fs.existsSync(file)) writeConfigFile(file, defaultConfig(home))
  return file
}

function writeConfigFile(file, config) {
  const temp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, file)
}

export function saveConfig(home, config) {
  const file = configPath(home)
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  writeConfigFile(file, normalize(config))
  return file
}

/** Changes here mean the runtime must rebuild its adapter/embedder. */
export function configSignature(config) {
  return stableStringify({
    adapter: config.adapter,
    project: config.project,
    sqlite: config.sqlite,
    mariadb: {
      host: config.mariadb?.host, port: config.mariadb?.port, user: config.mariadb?.user,
      database: config.mariadb?.database, passwordEnv: config.mariadb?.passwordEnv,
      passwordFile: config.mariadb?.passwordFile, connectTimeoutMs: config.mariadb?.connectTimeoutMs,
      queryTimeoutMs: config.mariadb?.queryTimeoutMs,
    },
    embedding: config.embedding,
    topK: config.topK,
    maxDistance: config.maxDistance,
    relativeMargin: config.relativeMargin,
    decayPerDay: config.decayPerDay,
    decayCap: config.decayCap,
    staleDaysVolatile: config.staleDaysVolatile,
    staleDaysStable: config.staleDaysStable,
    dedupeDistance: config.dedupeDistance,
    conflictDistance: config.conflictDistance,
    stalePenalty: config.stalePenalty,
  })
}

export function embeddingEnabled(config) {
  return Boolean(String(config.embedding?.endpoint ?? '').trim() && String(config.embedding?.model ?? '').trim())
}

/** Fields required to talk to the memory database. Admin credentials are optional (workbench only). */
export function mariadbMissingFields(config) {
  const cfg = config?.mariadb ?? {}
  const missing = []
  if (!String(cfg.host ?? '').trim()) missing.push('mariadb.host')
  if (!String(cfg.user ?? '').trim()) missing.push('mariadb.user')
  if (!String(cfg.database ?? '').trim()) missing.push('mariadb.database')
  return missing
}

export const MARIADB_INSTALL_HINT = '本记忆系统使用 MariaDB 11.8.8 实例作为后端。请加载技能 dsh-memory-kit-mariadb-install（或运行其中的 scripts/install-mariadb-11.8.8.ps1）安装并配置实例，安装脚本会写入 ~/.dsh/memory/config.json；也可以打开左侧菜单「记忆系统管理」工作台查看状态与建库建账号。旧 SQLite 数据请用迁移技能 dsh-memory-kit-migrate 导入。'

/** Read KEY=value / KEY: value / plain secret from a file; never log the value. */
export function parseSecretFile(file, key) {
  if (!file || !fs.existsSync(file)) return undefined
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim()
  if (!text) return undefined
  if (text.startsWith('{')) {
    // JSON credential files (e.g. ~/.mmx/config.json {"api_key":"..."}): look up the requested key first.
    try {
      const json = JSON.parse(text)
      for (const k of [key, 'api_key', 'apiKey', 'password']) {
        if (k && typeof json?.[k] === 'string' && json[k].trim()) return json[k].trim()
      }
    } catch { /* fall through to the line parser */ }
  }
  if (!text.includes('\n') && !text.includes('=') && !text.includes(':')) return text
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*[=:]\s*(.*)$/)
    if (match && (!key || match[1] === key)) return match[2].replace(/^["']|["']$/g, '')
  }
  return undefined
}

/** Resolve a secret from env first, then a file. Error text names the variable, never a value. */
export function resolveSecret({ envName, file, fileKey, label, allowMissing = false }) {
  if (envName && process.env[envName]) return process.env[envName]
  if (file) {
    const value = parseSecretFile(file, fileKey ?? envName)
    if (value) return value
  }
  if (allowMissing) return undefined
  const where = [envName ? `env ${envName}` : '', file ? `file ${file}` : ''].filter(Boolean).join(' or ')
  throw new Error(`memory-kit: ${label} is not configured (set ${where || 'the matching environment variable'})`)
}
