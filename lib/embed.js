/**
 * Optional embeddings over an OpenAI-compatible /v1/embeddings API.
 * Works with hosted providers and local Ollama (/v1/embeddings) alike.
 * Disabled unless both endpoint and model are configured.
 */

import { resolveSecret } from './config.js'

function isLocalEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

export class Embedder {
  constructor(config) {
    this.config = config.embedding ?? {}
    this.endpoint = String(this.config.endpoint ?? '').trim().replace(/\/+$/, '')
    this.model = String(this.config.model ?? '').trim()
    this.enabled = Boolean(this.endpoint && this.model)
    // "openai" uses POST {model, input} -> {data:[{embedding}]}; "minimax" uses the
    // MiniMax native embeddings API POST {model, type:"db"|"query", texts} -> {vectors}.
    // Default: auto-detect MiniMax from the endpoint host, otherwise OpenAI-compatible.
    const explicit = String(this.config.protocol ?? '').trim().toLowerCase()
    this.protocol = explicit || (/minimax/i.test(this.endpoint) ? 'minimax' : 'openai')
    this.expectedDimensions = Number.isInteger(Number(this.config.dimensions)) && Number(this.config.dimensions) > 0
      ? Number(this.config.dimensions) : null
  }

  describe() {
    return this.enabled
      ? `${this.model} @ ${this.endpoint}`
      : 'text-only (no embedding endpoint/model configured)'
  }

  key(required = true) {
    const local = isLocalEndpoint(this.endpoint)
    const value = resolveSecret({
      envName: this.config.apiKeyEnv,
      file: this.config.apiKeyFile || undefined,
      fileKey: this.config.apiKeyEnv,
      label: 'embedding API key',
      // A loopback embedding server (Ollama, LM Studio, a test mock) needs no key.
      allowMissing: !required || local,
    })
    if (!value && required && !local) {
      throw new Error(`memory-kit: embedding API key is not configured (set ${this.config.apiKeyEnv || 'apiKeyEnv'})`)
    }
    return value
  }

  /**
   * @param {string[]} texts
   * @param {{signal?: AbortSignal}} [options]
   * @returns {Promise<number[][]>}
   */
  async embed(texts, { signal, purpose = 'db' } = {}) {
    if (!this.enabled) throw new Error('memory-kit: embeddings are not configured (text-only mode)')
    const inputs = texts.map((text) => String(text ?? ''))
    const auth = this.key(true)
    const headers = { 'content-type': 'application/json' }
    if (auth) headers.authorization = `Bearer ${auth}`
    const timeout = Number(this.config.timeoutMs) || 20000
    const payload = this.protocol === 'minimax'
      ? { model: this.model, type: purpose === 'query' ? 'query' : 'db', texts: inputs }
      : { model: this.model, input: inputs }
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: signal ?? AbortSignal.timeout(timeout),
    })
    const body = await response.json().catch(() => undefined)
    if (this.protocol === 'minimax' && body?.base_resp?.status_code) {
      throw new Error(`memory-kit: embedding refused (${body.base_resp.status_code}: ${body.base_resp.status_msg ?? ''})`)
    }
    if (!response.ok) {
      const detail = body?.error?.message ?? body?.message ?? ''
      throw new Error(`memory-kit: embedding request failed with HTTP ${response.status}${detail ? ` (${String(detail).slice(0, 160)})` : ''}`)
    }
    const rawVectors = this.protocol === 'minimax'
      ? (Array.isArray(body?.vectors) ? body.vectors : [])
      : (Array.isArray(body?.data) ? [...body.data].sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0)) : []).map((item) => item?.embedding)
    if (rawVectors.length !== inputs.length) {
      throw new Error(`memory-kit: embedding response returned ${rawVectors.length} vector(s) for ${inputs.length} input(s)`)
    }
    const vectors = rawVectors.map((vector) => {
      if (!Array.isArray(vector) || vector.length === 0 || !vector.every((n) => Number.isFinite(Number(n)))) {
        throw new Error('memory-kit: embedding response contained an invalid vector')
      }
      return vector.map(Number)
    })
    if (this.expectedDimensions && vectors.some((vector) => vector.length !== this.expectedDimensions)) {
      throw new Error(`memory-kit: embedding dimension mismatch (configured ${this.expectedDimensions}, got ${vectors[0].length})`)
    }
    return vectors
  }
}

export function embeddingInput(title, body) {
  return `${String(title ?? '')}\n${String(body ?? '')}`.slice(0, 6000)
}
