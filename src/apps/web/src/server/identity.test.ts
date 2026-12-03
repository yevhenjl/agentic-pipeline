import { describe, expect, test } from 'vitest'
import { readUid, readUidFromCookieHeader } from './identity'

describe('readUid', () => {
  test.each(['alice_1-x', 'a', 'A-Z_09', 'x'.repeat(64)])('accepts %s', (value) => {
    expect(readUid(value)).toBe(value)
  })

  test.each([
    ['empty', ''],
    ['space inside', 'a b'],
    ['65 characters', 'x'.repeat(65)],
    ['dot', 'a.b'],
    ['slash', 'a/b'],
    ['non-ASCII letter', 'алиса'],
    ['newline at the end', 'alice\n'],
  ])('rejects %s', (_name, value) => {
    expect(readUid(value)).toBeNull()
  })

  test('missing value is no identity', () => {
    expect(readUid(null)).toBeNull()
    expect(readUid(undefined)).toBeNull()
  })
})

describe('readUidFromCookieHeader', () => {
  test('reads uid among other cookies', () => {
    expect(readUidFromCookieHeader('theme=dark; uid=alice; other=1')).toBe('alice')
  })

  test('no cookie header, no uid cookie and an invalid uid all mean no identity', () => {
    expect(readUidFromCookieHeader(null)).toBeNull()
    expect(readUidFromCookieHeader('theme=dark')).toBeNull()
    expect(readUidFromCookieHeader('uid=a b')).toBeNull()
    expect(readUidFromCookieHeader('uid=')).toBeNull()
    expect(readUidFromCookieHeader('xuid=alice')).toBeNull()
  })

  test('the first uid cookie decides', () => {
    expect(readUidFromCookieHeader('uid=alice; uid=bob')).toBe('alice')
    expect(readUidFromCookieHeader('uid=a b; uid=bob')).toBeNull()
  })
})
