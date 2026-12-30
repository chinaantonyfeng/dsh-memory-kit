#!/usr/bin/env node
/**
 * Seed a disposable demo memory home.
 *
 *   node demo/seed.mjs                  → uses a fresh temp directory
 *   node demo/seed.mjs ./demo-memory    → uses that directory
 *
 * Refuses to write into the default live memory home (~/.dsh/memory).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig } from '../lib/config.js'
import { MemoryService } from '../lib/service.js'
import { importJsonl } from '../lib/transfer.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const arg = process.argv.slice(2).find((value) => !value.startsWith('--'))
const temp = !arg
const home = temp
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-memory-kit-demo-'))
  : path.resolve(arg)
const liveHome = path.resolve(path.join(os.homedir(), '.dsh', 'memory'))
if (!temp && home.toLowerCase() === liveHome.toLowerCase()) {
  console.error('拒绝写入默认的真实记忆目录；请换一个独立的演示目录，或省略参数使用临时目录。')
  process.exit(2)
}

const loaded = loadConfig({ home })
// 离线演示固定使用旧的 SQLite 数据源（不连接任何真实数据库）；正式使用请安装 MariaDB 11.8.8 实例。
const config = { ...loaded.config, adapter: 'sqlite', project: 'demo' }
saveConfig(home, config)
const service = new MemoryService(config)
await service.init()
try {
  const sample = path.join(here, 'sample-memories.jsonl')
  const imported = await importJsonl(service, sample, { conflictPolicy: 'skip', home })
  const status = await service.status()
  console.log(`已把演示记忆写入：${home}`)
  console.log(`导入 ${imported.count} 条：新增 ${imported.inserted}，一致 ${imported.identical}，冲突保留 ${imported.conflicts.length}`)
  console.log(`backend=${status.backend} · project=${status.project} · active ${status.counts.active} / superseded ${status.counts.superseded} · embedding ${status.embedding.enabled ? 'on' : 'off (text-only)'}`)
  console.log('说明：这是离线演示（SQLite 旧数据源）；正式使用请加载技能 dsh-memory-kit-mariadb-install 安装 MariaDB 11.8.8 实例。')
  console.log('试用检索：把 DSH_MEMORY_KIT_HOME 指向该目录后调用 memory_search({ query: "向量 可选" })，或打开记忆图谱查看节点与取代连线。')
  if (temp) console.log('这是临时演示目录，不想要时可以直接删除它。')
} finally {
  await service.close()
}
