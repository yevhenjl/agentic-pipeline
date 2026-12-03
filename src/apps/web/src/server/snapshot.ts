import type { AlertListResponse } from '@alerts/contracts'

export type SnapshotOptions = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  baseUrl: string
  timeoutMs: number
}

export async function fetchSnapshot(
  _uid: string,
  _options: SnapshotOptions,
): Promise<AlertListResponse | null> {
  return await Promise.resolve(null)
}
