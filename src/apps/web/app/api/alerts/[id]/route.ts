export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(
  _request: Request,
  _context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return new Response(null, { status: 500 })
}
