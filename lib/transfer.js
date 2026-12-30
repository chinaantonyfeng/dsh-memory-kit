/**
 * Portable JSONL export / import (backup, moving machines, backup before a
 * database switch). Embeddings are included when present; no credentials.
 */

import fs from 'node:fs'
import path from 'node:path'
import { contentHash, normalizeTags } from './util.js'

export async function exportJsonl(service, outputPath, { includeEmbeddings = true, home } = {}) {
  if (!outputPath || typeof outputPath !== 'string') throw new Error('outputPath is required')
  const target = path.resolve(home ?? process.cwd(), outputPath)
  await service.init()
  const entries = await service.store.listEntries()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const lines = []
  for (const entry of entries) {
    const row = { ...entry }
    if (!includeEmbeddings || !Array.isArray(entry.embedding)) delete row.embedding
    lines.push(JSON.stringify(row))
  }
  fs.writeFileSync(target, `${lines.join('\n')}${lines.length ? '\n' : ''}`, { encoding: 'utf8', mode: 0o600 })
  return { path: target, count: entries.length, withEmbeddings: includeEmbeddings ? entries.filter((entry) => entry.embedding).length : 0 }
}

export function parseJsonl(text) {
  const entries = []
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!line) continue
    let row
    try { row = JSON.parse(line) } catch (error) {
      throw new Error(`invalid JSONL at line ${index + 1}: ${error.message}`)
    }
    entries.push(normalizeImportedEntry(row, index + 1))
  }
  return entries
}

function normalizeImportedEntry(row, line) {
  if (!row || typeof row !== 'object') throw new Error(`line ${line}: expected an object`)
  const id = Number(row.id)
  if (!Number.isInteger(id) || id <= 0) throw new Error(`line ${line}: id must be a positive integer`)
  if (!row.title || !row.body) throw new Error(`line ${line}: title and body are required`)
  if (row.embedding !== undefined && row.embedding !== null) {
    if (!Array.isArray(row.embedding) || !row.embedding.every((value) => Number.isFinite(Number(value)))) {
      throw new Error(`line ${line}: embedding must be an array of numbers`)
    }
  }
  const now = new Date().toISOString()
  return {
    id,
    project: String(row.project ?? 'default'),
    kind: String(row.kind ?? 'note'),
    title: String(row.title),
    body: String(row.body),
    tags: row.tags === null || row.tags === undefined || String(row.tags).trim() === '' ? null : String(row.tags),
    status: ['active', 'superseded', 'archived'].includes(row.status) ? row.status : 'active',
    superseded_by: row.superseded_by === null || row.superseded_by === undefined ? null : Number(row.superseded_by),
    verified_at: row.verified_at ?? null,
    session_tag: row.session_tag ?? null,
    embedding: Array.isArray(row.embedding) ? row.embedding.map(Number) : null,
    created_at: row.created_at ?? now,
    updated_at: row.updated_at ?? now,
  }
}

export async function importJsonl(service, inputPath, { conflictPolicy = 'skip', home } = {}) {
  if (!inputPath || typeof inputPath !== 'string') throw new Error('inputPath is required')
  const source = path.resolve(home ?? process.cwd(), inputPath)
  if (!fs.existsSync(source)) throw new Error(`JSONL file not found: ${source}`)
  const entries = parseJsonl(fs.readFileSync(source, 'utf8'))
  if (!entries.length) return { path: source, count: 0, inserted: 0, updated: 0, identical: 0, conflicts: [], hashes: [] }
  const policy = ['skip', 'update', 'error'].includes(conflictPolicy) ? conflictPolicy : 'skip'
  const result = await service.importEntries(entries, { conflictPolicy: policy })
  return {
    path: source, count: entries.length, policy,
    inserted: result.inserted, updated: result.updated, identical: result.identical, conflicts: result.conflicts,
    sampleHashes: entries.slice(0, 3).map((entry) => contentHash(entry)),
  }
}

export { normalizeTags }
