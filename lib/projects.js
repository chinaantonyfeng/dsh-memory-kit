/**
 * Project master data helpers for dsh-memory-kit.
 *
 * The project registry lives in the MariaDB memory library (`memory_projects`).
 * A project can be bound to a workspace directory and to its file-based
 * memory ledger directory (`*-ledger-memory/` with `LEDGER.md` inside).
 * The ledger itself is owned by the ledger plugin; this module only reads a
 * short, read-only summary of its active ledger for display in the workbench.
 */

import fs from 'node:fs'
import path from 'node:path'

const STATUS = new Set(['active', 'paused', 'archived'])
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

export function normalizeProjectInput(raw = {}) {
  const key = String(raw.key ?? '').trim()
  if (!KEY_RE.test(key)) {
    throw new Error('项目键必须以字母或数字开头，只含字母、数字、下划线、短横线或点，最长 64 个字符')
  }
  const name = String(raw.name ?? '').trim() || key
  if (name.length > 200) throw new Error('项目名称不能超过 200 个字符')
  const description = String(raw.description ?? '').trim().slice(0, 4000)
  const category = String(raw.category ?? '').trim().slice(0, 64)
  let tags = raw.tags
  if (Array.isArray(tags)) tags = tags.join(',')
  tags = String(tags ?? '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20).join(',')
  if (tags.length > 255) tags = tags.slice(0, 255)
  const status = STATUS.has(String(raw.status ?? '').trim()) ? String(raw.status).trim() : 'active'
  const normPath = (value, label) => {
    const p = String(value ?? '').trim()
    if (!p) return ''
    if (p.length > 512) throw new Error(`${label}不能超过 512 个字符`)
    if (!path.isAbsolute(p)) throw new Error(`${label}必须是绝对路径（例如 C:\\Users\\you\\project）`)
    let stat
    try { stat = fs.statSync(p) } catch { throw new Error(`${label}不存在或无法访问：${p}`) }
    if (!stat.isDirectory()) throw new Error(`${label}不是目录：${p}`)
    return path.resolve(p)
  }
  const workspacePath = normPath(raw.workspacePath, '工作区路径')
  const ledgerDir = normPath(raw.ledgerDir, '记忆台账目录')
  if (ledgerDir && !fs.existsSync(path.join(ledgerDir, 'LEDGER.md'))) {
    throw new Error(`记忆台账目录中没有 LEDGER.md：${ledgerDir}`)
  }
  return { key, name, description, category, tags, status, workspacePath, ledgerDir }
}

function findLedgerDir(workspacePath) {
  if (!workspacePath) return ''
  let entries
  try { entries = fs.readdirSync(workspacePath, { withFileTypes: true }) } catch { return '' }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('-ledger-memory')) continue
    const dir = path.join(workspacePath, entry.name)
    const ledgerFile = path.join(dir, 'LEDGER.md')
    try {
      const st = fs.statSync(ledgerFile)
      if (st.isFile()) candidates.push({ dir, mtime: st.mtimeMs })
    } catch { /* not a ledger dir */ }
  }
  candidates.sort((a, b) => b.mtime - a.mtime)
  return candidates.length ? candidates[0].dir : ''
}

function extractSection(text, titles) {
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^##\s+(.+?)\s*$/.exec(lines[i])
    if (!m) continue
    if (!titles.some((t) => m[1].includes(t))) continue
    const collected = []
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^##\s+/.test(lines[j])) break
      const cleaned = lines[j].replace(/^\s*(?:[-*+]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()
      if (!cleaned) continue
      collected.push(cleaned)
      if (collected.length >= 4) break
    }
    const joined = collected.join('；')
    return joined.length > 320 ? joined.slice(0, 317) + '…' : joined
  }
  return ''
}

function countMarkdownFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(md|markdown)$/i.test(e.name) && !/^readme/i.test(e.name)).length
  } catch { return undefined }
}

/** Read-only short summary of a project's memory ledger. Never writes anything. */
export function readLedgerSummary(project) {
  try {
    const dir = (project.ledgerDir && fs.existsSync(project.ledgerDir))
      ? project.ledgerDir
      : findLedgerDir(project.workspacePath)
    if (!dir) return { found: false, dir: '', note: project.workspacePath ? '工作区内未找到 *-ledger-memory 目录（或尚无 LEDGER.md）' : '尚未绑定工作区 / 台账目录' }
    const file = path.join(dir, 'LEDGER.md')
    let stat
    try { stat = fs.statSync(file) } catch { return { found: false, dir, note: '目录中没有 LEDGER.md' } }
    if (stat.size > 1024 * 1024) return { found: false, dir, note: 'LEDGER.md 超过 1 MB，工作台不作摘要' }
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    const revMatch = /修订号[^\d]{0,8}(\d+)/.exec(text)
    const decisions = countMarkdownFiles(path.join(dir, 'decisions'))
    const lessons = countMarkdownFiles(path.join(dir, 'lessons'))
    return {
      found: true,
      dir,
      lineCount: lines.length,
      revision: revMatch ? Number(revMatch[1]) : null,
      updatedAt: stat.mtime.toISOString(),
      currentState: extractSection(text, ['当前状态']),
      nextStep: extractSection(text, ['下一步']),
      decisions,
      lessons,
    }
  } catch (error) {
    return { found: false, dir: '', note: `读取失败：${String(error?.message ?? error)}` }
  }
}

/** Merge registry rows + per-project memory stats + ledger summaries for the workbench. */
export function buildProjectViews(projects, stats) {
  const byKey = new Map()
  for (const p of projects) {
    byKey.set(p.key, {
      key: p.key, name: p.name || p.key, description: p.description || '', category: p.category || '',
      tags: p.tags ? String(p.tags).split(',').map((t) => t.trim()).filter(Boolean) : [],
      status: p.status || 'active', workspacePath: p.workspacePath || '', ledgerDir: p.ledgerDir || '',
      createdAt: p.createdAt || null, updatedAt: p.updatedAt || null,
      counts: { active: 0, superseded: 0, archived: 0, other: 0, total: 0 }, lastUpdated: null,
      ledger: null,
    })
  }
  for (const s of stats) {
    if (!byKey.has(s.project)) {
      byKey.set(s.project, {
        key: s.project, name: s.project, description: '', category: '', tags: [], status: 'active',
        workspacePath: '', ledgerDir: '', createdAt: null, updatedAt: null, unregistered: true,
        counts: { active: 0, superseded: 0, archived: 0, other: 0, total: 0 }, lastUpdated: null, ledger: null,
      })
    }
    const item = byKey.get(s.project)
    const bucket = ['active', 'superseded', 'archived'].includes(s.status) ? s.status : 'other'
    item.counts[bucket] += s.count
    item.counts.total += s.count
    if (s.lastUpdated && (!item.lastUpdated || String(s.lastUpdated) > String(item.lastUpdated))) item.lastUpdated = s.lastUpdated
  }
  const items = [...byKey.values()].map((item) => ({ ...item, ledger: readLedgerSummary(item) }))
  items.sort((a, b) => String(b.lastUpdated || b.updatedAt || '').localeCompare(String(a.lastUpdated || a.updatedAt || '')) || a.key.localeCompare(b.key))
  return items
}
