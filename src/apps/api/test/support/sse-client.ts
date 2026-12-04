// A minimal SSE reader over fetch: collects raw frames (text between blank lines) with a read timeout.

export interface SseClient {
  readonly status: number
  readonly headers: Headers
  /** The next `count` frames, each as its raw text without the trailing blank line. */
  frames(count: number, timeoutMs?: number): Promise<string[]>
  /** `true` when the server ended the stream. */
  ended(timeoutMs?: number): Promise<boolean>
  close(): void
}

export interface OpenOptions {
  readonly user?: string | null
  readonly lastEventId?: string
}

export async function openStream(base: string, options: OpenOptions = {}): Promise<SseClient> {
  const headers: Record<string, string> = {}
  const user = options.user === undefined ? 'alice' : options.user
  if (user !== null) headers['X-User-Id'] = user
  if (options.lastEventId !== undefined) headers['Last-Event-ID'] = options.lastEventId
  const controller = new AbortController()
  const res = await fetch(`${base}/alerts/stream`, { headers, signal: controller.signal })
  const reader = res.body?.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false

  async function readChunk(timeoutMs: number): Promise<'chunk' | 'done' | 'timeout'> {
    if (reader === undefined) return 'done'
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs))
    const next = reader.read().then((r): 'chunk' | 'done' => {
      if (r.done) {
        done = true
        return 'done'
      }
      buffer += decoder.decode(r.value, { stream: true })
      return 'chunk'
    })
    return Promise.race([next, timeout])
  }

  return {
    status: res.status,
    headers: res.headers,
    async frames(count, timeoutMs = 2000) {
      const out: string[] = []
      while (out.length < count) {
        const end = buffer.indexOf('\n\n')
        if (end >= 0) {
          out.push(buffer.slice(0, end))
          buffer = buffer.slice(end + 2)
          continue
        }
        if (done) throw new Error(`stream ended after ${out.length} of ${count} frames`)
        const outcome = await readChunk(timeoutMs)
        if (outcome === 'timeout') throw new Error(`timeout after ${out.length} of ${count} frames; buffer: ${JSON.stringify(buffer)}`)
      }
      return out
    },
    async ended(timeoutMs = 2000) {
      while (!done) {
        const outcome = await readChunk(timeoutMs)
        if (outcome === 'timeout') return false
      }
      return true
    },
    close() {
      controller.abort()
    },
  }
}

/** A frame split into lines. */
export function linesOf(frame: string): string[] {
  return frame.split('\n')
}

/** The parsed `data:` line of an event frame. */
export function dataOf(frame: string): unknown {
  const line = linesOf(frame).find((l) => l.startsWith('data: '))
  if (line === undefined) throw new Error(`no data line in ${JSON.stringify(frame)}`)
  return JSON.parse(line.slice('data: '.length)) as unknown
}
