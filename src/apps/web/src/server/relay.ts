export type RelayOptions = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  baseUrl: string
  timeoutMs: number
}

export type Relay = {
  forward(request: Request, upstreamPath: string): Promise<Response>
}

export function alertPath(_id: string): string | null {
  return null
}

export function createRelay(_options: RelayOptions): Relay {
  return {
    forward: async () => new Response(null, { status: 500 }),
  }
}
