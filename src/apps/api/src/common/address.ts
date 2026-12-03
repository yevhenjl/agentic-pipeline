import type { Server } from 'node:http'

export interface BoundAddress {
  readonly host: string
  readonly port: number
}

/** The address a listening HTTP server is bound to. */
export function boundAddress(server: Server): BoundAddress {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('HTTP server is not listening on a TCP port')
  }
  return { host: address.address, port: address.port }
}
