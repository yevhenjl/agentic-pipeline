import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { readUid, UID_COOKIE } from './src/server/identity'

/** Server Components cannot modify cookies, so an invalid `uid` cookie is deleted here (FR-002). */
export function proxy(request: NextRequest): NextResponse {
  const response = NextResponse.next()
  const cookie = request.cookies.get(UID_COOKIE)
  if (cookie !== undefined && readUid(cookie.value) === null) {
    response.cookies.delete(UID_COOKIE)
  }
  return response
}

export const config = { matcher: ['/alerts', '/api/alerts/:path*'] }
