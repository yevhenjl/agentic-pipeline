import { Alert } from '@alerts/contracts'
import type { CreateAlertPayload } from '@alerts/contracts'

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>

export type Issue = { path: string; message: string }

/** What went wrong with a request. `status` is `null` when there was no usable answer (network error, malformed 2xx). */
export type Failure = {
  status: number | null
  code: string | null
  retryAfterSeconds: number | null
  issues: Issue[]
}

export type Outcome = { ok: true; alert: Alert } | { ok: false; failure: Failure }

const NO_ANSWER: Failure = { status: null, code: null, retryAfterSeconds: null, issues: [] }

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : null
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function readIssues(body: Record<string, unknown> | null): Issue[] {
  const raw = body?.['issues']
  if (!Array.isArray(raw)) return []
  const issues: Issue[] = []
  for (const item of raw as unknown[]) {
    const record = asRecord(item)
    if (typeof record?.['path'] === 'string' && typeof record['message'] === 'string') {
      issues.push({ path: record['path'], message: record['message'] })
    }
  }
  return issues
}

async function toOutcome(response: Response, successStatus: number): Promise<Outcome> {
  const body = await readJson(response)
  if (response.status === successStatus) {
    const parsed = Alert.safeParse(body)
    return parsed.success ? { ok: true, alert: parsed.data } : { ok: false, failure: NO_ANSWER }
  }
  const record = asRecord(body)
  const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
  return {
    ok: false,
    failure: {
      status: response.status,
      code: typeof record?.['code'] === 'string' ? record['code'] : null,
      retryAfterSeconds: Number.isNaN(retryAfter) ? null : retryAfter,
      issues: readIssues(record),
    },
  }
}

async function send(fetcher: Fetcher, url: string, init: RequestInit, successStatus: number): Promise<Outcome> {
  let response: Response
  try {
    response = await fetcher(url, init)
  } catch {
    return { ok: false, failure: NO_ANSWER }
  }
  return toOutcome(response, successStatus)
}

/** `POST /api/alerts` (FR-043); the key makes a retry safe (FR-044). */
export function postAlert(fetcher: Fetcher, body: CreateAlertPayload, idempotencyKey: string): Promise<Outcome> {
  return send(
    fetcher,
    '/api/alerts',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify(body),
    },
    201,
  )
}

/** `DELETE /api/alerts/:id`; the cancelled alert comes back on 200 (FR-045). */
export function deleteAlert(fetcher: Fetcher, id: string): Promise<Outcome> {
  return send(fetcher, `/api/alerts/${id}`, { method: 'DELETE' }, 200)
}
