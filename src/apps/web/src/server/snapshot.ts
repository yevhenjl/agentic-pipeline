import { AlertListResponse } from '@alerts/contracts'

export type SnapshotOptions = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  baseUrl: string
  /** How long to wait for the whole answer (FR-037: 5 s). */
  timeoutMs: number
}

/**
 * Fetches the user's alert list straight from the alerts API (FR-037).
 * Any failure (timeout, refused, non-200, invalid body) is `null`: the page renders without a list.
 */
export async function fetchSnapshot(
  uid: string,
  options: SnapshotOptions,
): Promise<AlertListResponse | null> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null)
      controller.abort()
    }, options.timeoutMs)
  })

  const load = async (): Promise<AlertListResponse | null> => {
    const response = await options.fetch(`${options.baseUrl.replace(/\/+$/, '')}/alerts`, {
      method: 'GET',
      headers: { 'x-user-id': uid },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (response.status !== 200) {
      void response.body?.cancel()
      return null
    }
    const parsed = AlertListResponse.safeParse(await response.json())
    return parsed.success ? parsed.data : null
  }

  const loading = load().catch(() => null)
  try {
    return await Promise.race([loading, timedOut])
  } finally {
    clearTimeout(timer)
  }
}
