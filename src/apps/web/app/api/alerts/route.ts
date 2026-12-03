import { getRelay } from '../../../src/server/upstream'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  return getRelay().forward(request, '/alerts')
}

export async function POST(request: Request): Promise<Response> {
  return getRelay().forward(request, '/alerts')
}
