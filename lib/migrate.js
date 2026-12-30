/**
 * Agent-driven SQLite → MariaDB migration.
 *
 * Safety rules:
 *   • dry-run by default; preflight writes nothing;
 *   • the source SQLite file is opened read-only and never deleted;
 *   • text always migrates without needing an embedding model; vectors are
 *     copied only when the target can hold the same dimension;
 *   • per-batch transactions + content hashes make reruns idempotent and
 *     interrupted runs resumable;
 *   • adapter switching happens only after a clean verification.
 */

import fs from 'node:fs'
import path from 'node:path'
import { SqliteStore } from './sqlite-store.js'
import { MariaDbStore } from './mariadb-store.js'
import { contentHash } from './util.js'
import { saveConfig } from './config.js'

function targetSnapshotText(info) {
  return `MariaDB ${info.version} · ${info.charset}/${info.collation} · VECTOR ${info.supportsVector ? 'supported' : 'not supported (<11.8)'}`
}

/**
 * @param {{config: object, home: string, service?: object}} runtime
 * @param {object} options
 */
export async function runMigration(runtime, options = {}) {
  const { config, home } = runtime
  const dryRun = options.dryRun !== false
  const conflictPolicy = ['skip', 'update', 'error'].includes(options.conflictPolicy) ? options.conflictPolicy : 'skip'
  const batchSize = Math.min(Math.max(Number(options.batchSize) || 100, 1), 500)
  const includeEmbeddings = options.includeEmbeddings !== false
  const switchAdapter = Boolean(options.switchAdapter)
  if (!config.mariadb?.host || !config.mariadb?.user || !config.mariadb?.database) {
    throw new Error('memory-kit: configure mariadb.host / user / database in ~/.dsh/memory/config.json first (password via env or passwordFile)')
  }
  const sourcePath = path.resolve(home, options.sourcePath?.trim() || config.sqlite.path)
  if (!fs.existsSync(sourcePath)) throw new Error(`memory-kit: source SQLite file not found: ${sourcePath}`)

  // Open exactly the requested source file, read-only. The configured adapter
  // may already point at MariaDB, so never let SqliteStore fall back to the
  // default sqlite path.
  const source = new SqliteStore({ ...config, sqlite: { ...config.sqlite, path: sourcePath } }, { readOnly: true })
  const sourceEntries = []
  let sourceMeta = { model: null, dim: null }
  let sourceVectorDims = new Set()
  try {
    await source.init()
    sourceMeta = { model: await source.getMeta('embedding_model'), dim: Number(await source.getMeta('embedding_dim')) || null }
    for (const entry of await source.listEntries()) {
      sourceEntries.push(entry)
      if (Array.isArray(entry.embedding)) sourceVectorDims.add(entry.embedding.length)
    }
  } finally {
    // Read-only source is closed after reading; it is kept untouched on disk.
  }
  const sourceVectorCount = sourceEntries.filter((row) => Array.isArray(row.embedding)).length
  if (sourceVectorDims.size > 1) throw new Error('memory-kit: source SQLite contains vectors of different dimensions; cannot migrate them together')
  const sourceDim = sourceVectorDims.size === 1 ? [...sourceVectorDims][0] : null

  const target = new MariaDbStore(config)
  let info
  let existingEntries = []
  let report
  try {
    info = await target.probe()
    if (info.hasEntriesTable) {
      target.info = info
      const rows = await target._query(`SELECT ${target._selectColumns()} FROM memory_entries ORDER BY id`)
      existingEntries = rows.map((row) => target._row(row))
    }
    const existingById = new Map(existingEntries.map((entry) => [entry.id, entry]))
    const conflictIds = []
    let wouldInsert = 0
    let wouldUpdate = 0
    let identical = 0
    for (const entry of sourceEntries) {
      const existing = existingById.get(entry.id)
      if (!existing) { wouldInsert += 1; continue }
      if (contentHash(existing) === contentHash(entry)) { identical += 1; continue }
      conflictIds.push(entry.id)
      if (conflictPolicy === 'update') wouldUpdate += 1
    }

    let vectorMode = 'none'
    let vectorReason = 'source contains no vectors'
    if (sourceVectorCount > 0) {
      if (!includeEmbeddings) {
        vectorMode = 'skipped'; vectorReason = 'includeEmbeddings=false (text fields only; vectors can be backfilled later)'
      } else if (info.hasEmbedding) {
        if (info.vectorDim === sourceDim) { vectorMode = 'copy'; vectorReason = `target VECTOR(${info.vectorDim}) matches source` }
        else { vectorMode = 'skipped'; vectorReason = `target is VECTOR(${info.vectorDim}), source vectors are ${sourceDim}-dim` }
      } else if (!info.supportsVector) {
        vectorMode = 'skipped'; vectorReason = `MariaDB ${info.version} does not support VECTOR (needs >= 11.8 LTS)`
      } else {
        vectorMode = 'copy'; vectorReason = info.hasEntriesTable ? 'a VECTOR column will be added' : 'table will be created with a VECTOR column'
      }
    } else if (!includeEmbeddings) {
      vectorMode = 'none'; vectorReason = 'source contains no vectors; includeEmbeddings=false'
    }
    const reportBase = {
      dryRun, sourcePath, target: info, sourceRows: sourceEntries.length,
      sourceVectors: sourceVectorCount, sourceVectorDim: sourceDim,
      sourceEmbeddingModel: sourceMeta.model,
      targetEntriesBefore: existingEntries.length,
      wouldInsert, wouldUpdate, identical, conflicts: conflictIds,
      conflictPolicy, vectorMode, vectorReason,
    }

    if (dryRun) {
      const lines = [
        `迁移预检（dry-run，未写入任何内容）`,
        `源：${sourcePath} · ${sourceEntries.length} 条${sourceVectorCount ? `，${sourceVectorCount} 条带 ${sourceDim} 维向量` : '，无向量'}`,
        `目标：${targetSnapshotText(info)} · 表${info.hasEntriesTable ? '已存在' : '将新建'}${info.hasEntriesTable ? `，现有 ${info.entriesCount} 条` : ''}`,
        `预计：新增 ${wouldInsert} · 更新 ${wouldUpdate} · 已一致跳过 ${identical}${conflictIds.length ? ` · 冲突 ${conflictIds.length}（id: ${conflictIds.slice(0, 12).join(', ')}${conflictIds.length > 12 ? '…' : ''}）` : ''}`,
        `向量：${vectorMode === 'copy' ? `将复制 ${sourceVectorCount} 条（${vectorReason}）` : vectorMode === 'skipped' ? `将跳过向量（${vectorReason}）；文本照常迁移，稍后可用 memory_backfill 补齐` : `不涉及（${vectorReason}）`}`,
        `冲突策略：${conflictPolicy}`,
      ]
      if (conflictIds.length && conflictPolicy === 'skip') lines.push('提示：冲突条目将保留目标库原样（不覆盖）；如需完全迁移请改用 conflictPolicy:"update"，或换空数据库。')
      if (conflictIds.length && conflictPolicy === 'error') lines.push('注意：按 conflictPolicy:"error"，正式迁移会在写入前因冲突失败。')
      if (sourceEntries.length === 0) lines.push('源数据库没有记忆；正式迁移只会建表和写迁移记录。')
      if (conflictIds.length) {
        const sample = sourceEntries.find((entry) => entry.id === conflictIds[0])
        if (sample) lines.push(`示例冲突：#${sample.id} ${sample.title}`)
      }
      lines.push('确认无误后调用 memory_migrate({ dryRun:false, switchAdapter:true })；切换前请确保本机已配置好目标库凭据，源 SQLite 文件会保留。')
      return { ok: true, dryRun: true, report: reportBase, lines }
    }

    if (conflictIds.length && conflictPolicy === 'error') {
      throw new Error(`memory-kit: ${conflictIds.length} conflicting target entr(ies) (ids: ${conflictIds.slice(0, 12).join(', ')}); nothing was written`)
    }

    // From here on we deliberately write. init() creates tables if needed.
    await target.init({ vectorDim: vectorMode === 'copy' ? sourceDim : null })
    // When vectors are not copied (includeEmbeddings:false or a dimension the
    // target column cannot hold), write text only. Leaving source vectors on
    // the row would make VEC_FromText fail against a differently sized column.
    const entriesToWrite = sourceEntries.map((row) => (vectorMode === 'copy' ? row : { ...row, embedding: null }))
    info = await target.probe()
    const startedAt = new Date().toISOString()
    await target.setMeta('migration_source', sourcePath)
    await target.setMeta('migration_status', 'running')
    await target.setMeta('migration_started_at', startedAt)
    await target.setMeta('migration_total', String(sourceEntries.length))
    await target.setMeta('migration_conflict_policy', conflictPolicy)
    const totals = { inserted: 0, updated: 0, identical: 0, conflicts: [] }
    try {
      for (let offset = 0; offset < entriesToWrite.length; offset += batchSize) {
        const batch = entriesToWrite.slice(offset, offset + batchSize)
        const result = await target.importEntries(batch, { conflictPolicy })
        totals.inserted += result.inserted
        totals.updated += result.updated
        totals.identical += result.identical
        totals.conflicts.push(...result.conflicts)
        await target.setMeta('migration_progress', String(Math.min(offset + batchSize, entriesToWrite.length)))
        await target.setMeta('migration_updated_at', new Date().toISOString())
      }
    } catch (error) {
      await target.setMeta('migration_status', 'failed').catch(() => {})
      await target.setMeta('migration_updated_at', new Date().toISOString()).catch(() => {})
      throw error
    }

    const after = await target.listEntries()
    const afterById = new Map(after.map((row) => [row.id, row]))
    const missing = []
    const mismatched = []
    let matched = 0
    let targetVectorCount = 0
    const skippedConflicts = new Set(totals.conflicts)
    for (const entry of sourceEntries) {
      const targetEntry = afterById.get(entry.id)
      if (!targetEntry) { missing.push(entry.id); continue }
      if (contentHash(targetEntry) === contentHash(entry)) matched += 1
      else if (!skippedConflicts.has(entry.id)) mismatched.push(entry.id)
      if (vectorMode === 'copy' && Array.isArray(targetEntry.embedding)
        && Array.isArray(entry.embedding) && targetEntry.embedding.length === entry.embedding.length) {
        targetVectorCount += 1
      }
    }
    const vectorOk = vectorMode !== 'copy' || targetVectorCount === sourceVectorCount
    const fullyTransferred = missing.length === 0 && mismatched.length === 0 && totals.conflicts.length === 0
    const ok = fullyTransferred && vectorOk
    const finishedAt = new Date().toISOString()
    await target.setMeta('migration_status', fullyTransferred && vectorOk ? 'completed' : 'needs-attention')
    await target.setMeta('migration_completed_at', finishedAt)
    await target.setMeta('migration_inserted', String(totals.inserted))
    await target.setMeta('migration_updated', String(totals.updated))
    await target.setMeta('migration_identical', String(totals.identical))
    await target.setMeta('migration_conflicts', JSON.stringify(totals.conflicts))
    if (vectorMode === 'copy' && sourceDim) {
      if (sourceMeta.model) await target.setMeta('embedding_model', sourceMeta.model)
      await target.setMeta('embedding_dim', String(sourceDim))
    }

    let switched = false
    let switchSkippedReason = ''
    if (switchAdapter) {
      if (dryRun) switchSkippedReason = 'dry-run 不切换'
      else if (!fullyTransferred) switchSkippedReason = '仍有冲突或未完全迁移，不能切换后端'
      else if (!vectorOk) switchSkippedReason = '向量校验未通过，不能切换后端'
      else {
        saveConfig(home, { ...config, adapter: 'mariadb' })
        switched = true
      }
    }

    const lines = [
      `SQLite → MariaDB 迁移结果（${finishedAt}）`,
      `源：${sourceEntries.length} 条，${sourceVectorCount} 条带向量 · 目标：${targetSnapshotText(info)}`,
      `本次写入：新增 ${totals.inserted} · 更新 ${totals.updated} · 已一致 ${totals.identical}${totals.conflicts.length ? ` · 冲突保留原样 ${totals.conflicts.length}（id: ${totals.conflicts.slice(0, 12).join(', ')}${totals.conflicts.length > 12 ? '…' : ''}）` : ''}`,
      `校验：内容哈希一致 ${matched}/${sourceEntries.length}${missing.length ? ` · 缺失 ${missing.length}` : ''}${mismatched.length ? ` · 不一致 ${mismatched.length}` : ''}${vectorMode === 'copy' ? ` · 向量复制 ${targetVectorCount}/${sourceVectorCount}` : vectorMode === 'skipped' ? ` · 向量跳过（${vectorReason}）` : ''}`,
      `源 SQLite 文件保留未删：${sourcePath}`,
    ]
    if (vectorMode === 'skipped' && sourceVectorCount > 0) lines.push('向量未迁移：配置好目标库的 embedding 后运行 memory_backfill 补齐即可；纯文本检索与全部字段已迁移。')
    if (totals.conflicts.length) lines.push('有冲突条目未覆盖：用 conflictPolicy:"update" 再跑一次即可更新这些条目（其余会按哈希幂等跳过）。')
    if (switchAdapter) {
      lines.push(switched
        ? `已把配置 adapter 切到 mariadb：${path.join(home, 'config.json')}；后续 memory_* 与 3D 图谱会读取 MariaDB。`
        : `未切换 adapter：${switchSkippedReason}`)
    } else if (fullyTransferred && vectorOk) {
      lines.push('校验通过。若确认切换，可再次运行 memory_migrate({ dryRun:false, switchAdapter:true })；已一致的条目会全部幂等跳过。')
    } else {
      lines.push('校验未完全通过：暂不要切换 adapter；处理冲突/不一致后重跑即可（幂等续传）。')
    }
    if (vectorMode === 'copy' && sourceDim) lines.push(`向量已复制为 ${sourceDim} 维；如要启用配置里的 embedding，请确保 endpoint/model 与源一致或之后执行 memory_backfill force:true。`)
    report = {
      ok, dryRun: false, sourcePath, target: info, sourceRows: sourceEntries.length,
      sourceVectors: sourceVectorCount, targetVectorCount, vectorMode, vectorReason,
      ...totals, matched, missing, mismatched, vectorOk, fullyTransferred, switched,
      switchSkippedReason, finishedAt, targetEntriesAfter: after.length,
    }
    return { ok, dryRun: false, report, lines }
  } finally {
    await source.close().catch(() => {})
    await target.close().catch(() => {})
  }
}
