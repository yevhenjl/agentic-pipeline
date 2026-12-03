import { alertPath, errorResponse } from '../../../../src/server/relay'
import { getRelay } from '../../../../src/server/upstream'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params
  const path = alertPath(id)
  if (path === null) return errorResponse(404, 'not_found', 'Not found')
  return getRelay().forward(request, path)
}
