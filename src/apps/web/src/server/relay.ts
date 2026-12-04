import { readUidFromCookieHeader } from './identity'

export type RelayOptions = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  baseUrl: string
  /** How long to wait for the upstream response headers (FR-035: 5 s). */
  timeoutMs: number
}

export type Relay = {
  /** Relays `request` to `upstreamPath` of the alerts API, adding the identity from the cookie. */
  forward(request: Request, upstreamPath: string): Promise<Response>
  /** Like `forward` for the event stream: the browser's abort aborts the upstream, the body is passed through unbuffered. */
  forwardStream(request: Request, upstreamPath: string): Promise<Response>
}

// The only request headers that reach the alerts API (contracts/http-api.md, "Relay behaviour").
const FORWARDED_REQUEST_HEADERS = ['content-type', 'idempotency-key', 'last-event-id']
// The only response headers that reach the browser.
const PASSED_RESPONSE_HEADERS = ['content-type', 'retry-after']

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'

// An id made of anything but these could change the upstream path (`..`, `/`, `%2e%2e`, `?`).
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]+$/

/** Upstream path of one alert, or `null` when the id could escape `/alerts/` (T17). */
export function alertPath(id: string): string | null {
  return SAFE_ID_PATTERN.test(id) ? `/alerts/${id}` : null
}

export function errorResponse(status: number, code: string, detail: string): Response {
  return new Response(JSON.stringify({ code, detail }), {
    status,
    headers: { 'content-type': JSON_CONTENT_TYPE },
  })
}

/** The alerts API's own answer to an id that is not a UUID v4 (US2 #12), for ids the relay does not forward. */
export function invalidIdResponse(): Response {
  return new Response(
    JSON.stringify({
      code: 'validation_failed',
      detail: 'Alert id must be a UUID v4',
      issues: [{ path: 'id', message: 'Must be a UUID v4' }],
    }),
    { status: 422, headers: { 'content-type': JSON_CONTENT_TYPE } },
  )
}

export function createRelay(options: RelayOptions): Relay {
  const base = options.baseUrl.replace(/\/+$/, '')

  async function send(request: Request, upstreamPath: string, stream: boolean): Promise<Response> {
    const headers = new Headers()
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    // Identity comes from the cookie only; any X-User-Id from the browser is never copied (FR-003).
    const uid = readUidFromCookieHeader(request.headers.get('cookie'))
    if (uid !== null) headers.set('x-user-id', uid)

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    const body = hasBody ? await request.arrayBuffer() : null

    const controller = new AbortController()
    if (stream) {
      // The browser leaving closes the upstream stream too (FR-036); the listener lives as long as the request.
      if (request.signal.aborted) controller.abort()
      else {
        request.signal.addEventListener(
          'abort',
          () => {
            controller.abort()
          },
          { once: true },
        )
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        // Settle first: the abort makes `fetch` reject, which must not be read as "unavailable".
        resolve('timeout')
        controller.abort()
      }, options.timeoutMs)
    })

    const init: RequestInit = { method: request.method, headers, signal: controller.signal }
    if (body !== null && body.byteLength > 0) init.body = body

    let timeoutFired = false
    const upstream = options
      .fetch(`${base}${upstreamPath}`, init)
      .then((response) => {
        if (timeoutFired) void response.body?.cancel()
        return response
      })
    try {
      const outcome = await Promise.race([upstream, timedOut])
      if (outcome === 'timeout') {
        timeoutFired = true
        // The abandoned fetch may still reject; it has no listener left, so absorb it here.
        upstream.catch(() => undefined)
        return errorResponse(504, 'upstream_timeout', 'The alerts service did not answer in time')
      }
      return toBrowserResponse(outcome, stream)
    } catch {
      return errorResponse(502, 'upstream_unavailable', 'The alerts service is unavailable')
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    forward: (request, upstreamPath) => send(request, upstreamPath, false),
    forwardStream: (request, upstreamPath) => send(request, upstreamPath, true),
  }
}

function toBrowserResponse(upstream: Response, stream: boolean): Response {
  const headers = new Headers()
  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  if (stream) {
    // No caching, no compression, no proxy buffering: frames must reach the page as they are written.
    headers.set('cache-control', 'no-cache, no-transform')
    headers.set('x-accel-buffering', 'no')
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}
