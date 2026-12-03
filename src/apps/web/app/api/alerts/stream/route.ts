export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(_request: Request): Response {
  return new Response('stub', { status: 500 })
}
