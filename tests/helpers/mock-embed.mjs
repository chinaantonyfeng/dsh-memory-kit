/**
 * Tiny local OpenAI-compatible embedding server for tests.
 * No network access beyond 127.0.0.1; deterministic 4-dimensional vectors.
 */
import http from 'node:http'

const GROUPS = [
  ['语义', '向量', 'semantic', 'vector', '同义', '改写', '措辞', '近义', 'paraphrase', 'embedding', '嵌入', '表达', '合并', '召回'],
  ['sqlite', '本地', '单文件', 'local', '离线'],
  ['mariadb', '数据库', 'database', 'mysql', '后端'],
  ['迁移', '导入', 'migrat', 'import', '升级'],
]

export function mockVector(text, dims = 4) {
  const lower = String(text ?? '').toLowerCase()
  const counts = GROUPS.map((words) => words.reduce((sum, word) => (lower.includes(word) ? sum + 1 : sum), 0))
  const max = Math.max(...counts)
  if (!max) {
    const fallback = Array.from({ length: dims }, () => -0.5)
    const norm = Math.sqrt(fallback.reduce((s, v) => s + v * v, 0))
    return fallback.map((v) => v / norm)
  }
  const vector = counts.map((count) => count / max)
  const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0)) || 1
  while (vector.length < dims) vector.push(0)
  return vector.slice(0, dims).map((v) => v / norm)
}

/**
 * @param {{port?: number}} options
 */
export async function startMockEmbed({ port = 0 } = {}) {
  let failing = false
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.endsWith('/v1/embeddings')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not found' }))
        return
      }
      if (failing) {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'mock embedding temporarily unavailable' } }))
        return
      }
      let body
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'bad json' }))
        return
      }
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      requests.push({ model: body.model, inputs })
      const data = inputs.map((text, index) => ({ object: 'embedding', index, embedding: mockVector(text) }))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', model: body.model, data }))
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const actualPort = server.address().port
  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}/v1/embeddings`,
    requests,
    setFail(value) { failing = Boolean(value) },
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.() }),
  }
}
