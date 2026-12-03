import { NextRequest } from 'next/server'
import { describe, expect, test } from 'vitest'
import { config, proxy } from './proxy'

function request(path: string, cookie?: string): NextRequest {
  return new NextRequest(`http://web.test${path}`, cookie ? { headers: { cookie } } : {})
}

function setCookies(path: string, cookie?: string): string[] {
  return proxy(request(path, cookie)).headers.getSetCookie()
}

describe('proxy', () => {
  test.each(['/alerts', '/api/alerts', '/api/alerts/3b1f2c4e-0000-4000-8000-000000000000'])(
    'an invalid uid cookie is deleted on %s',
    (path) => {
      const deleted = setCookies(path, 'uid=a b')
      expect(deleted).toHaveLength(1)
      expect(deleted[0]).toMatch(/^uid=;/)
      expect(deleted[0]).toMatch(/Path=\//i)
      expect(deleted[0]).toMatch(/Expires=Thu, 01 Jan 1970/i)
    },
  )

  test('a 65-character uid cookie is deleted', () => {
    expect(setCookies('/alerts', `uid=${'x'.repeat(65)}`)).toHaveLength(1)
  })

  test('a valid uid cookie is left alone', () => {
    expect(setCookies('/alerts', 'uid=alice_1-x')).toEqual([])
  })

  test('no uid cookie, nothing to delete', () => {
    expect(setCookies('/alerts')).toEqual([])
    expect(setCookies('/alerts', 'theme=dark')).toEqual([])
  })

  test('the request continues to the page or relay route', () => {
    const response = proxy(request('/api/alerts', 'uid=a b'))
    expect(response.headers.get('x-middleware-next')).toBe('1')
  })

  test('the matcher covers the page and the relay routes only', () => {
    expect(config.matcher).toEqual(['/alerts', '/api/alerts/:path*'])
  })
})
