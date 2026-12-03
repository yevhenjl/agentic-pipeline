import { getRelay } from '../../../../src/server/upstream'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  return getRelay().forwardStream(request, '/alerts/stream')
}
