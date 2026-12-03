import { alertPath, invalidIdResponse } from '../../../../src/server/relay'
import { getRelay } from '../../../../src/server/upstream'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params
  const path = alertPath(id)
  if (path === null) return invalidIdResponse()
  return getRelay().forward(request, path)
}
