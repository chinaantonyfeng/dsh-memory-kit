import { loadConfig } from '../../lib/config.js'
import { MemoryService } from '../../lib/service.js'
import path from 'node:path'

const [home, worker, countText] = process.argv.slice(2)
const { config } = loadConfig({ home })
const service = new MemoryService(config)
await service.init()
const count = Number(countText) || 40
const jobs = []
for (let i = 0; i < count; i += 1) {
  jobs.push(service.write({
    title: `worker-${worker}-entry-${i}`,
    body: `concurrent write from worker ${worker}, item ${i}`,
    kind: i % 2 === 0 ? 'note' : 'fact',
    tags: `contention,worker-${worker}`,
  }))
  if (i % 4 === 0) jobs.push(service.search({ query: `worker ${worker} ${i}` }))
}
const results = await Promise.all(jobs)
const writes = results.filter((item) => item && item.id)
console.log(JSON.stringify({ worker, writes: writes.length, ids: writes.map((item) => item.id) }))
await service.close()
