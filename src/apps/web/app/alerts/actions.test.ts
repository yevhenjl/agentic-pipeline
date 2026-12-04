import { beforeEach, describe, expect, test, vi } from 'vitest'

const set = vi.fn<(name: string, value: string, options: object) => void>()
vi.mock('next/headers', () => ({
  cookies: async () => ({ set }),
}))

import { signIn } from './actions'

function form(uid: string | null): FormData {
  const data = new FormData()
  if (uid !== null) data.set('uid', uid)
  return data
}

describe('signIn Server Action', () => {
  beforeEach(() => {
    set.mockReset()
  })

  test('a valid user id sets the uid cookie as HttpOnly, SameSite=Lax, Path=/', async () => {
    const state = await signIn({ error: null }, form('alice_1-x'))
    expect(state).toEqual({ error: null })
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith('uid', 'alice_1-x', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    })
  })

  test.each([
    ['a space inside', 'a b'],
    ['empty', ''],
    ['65 characters', 'x'.repeat(65)],
  ])('%s gives a field error and no cookie', async (_name, value) => {
    const state = await signIn({ error: null }, form(value))
    expect(state.error).toEqual(expect.any(String))
    expect(state.error).not.toBe('')
    expect(set).not.toHaveBeenCalled()
  })

  test('a missing field gives a field error and no cookie', async () => {
    const state = await signIn({ error: null }, form(null))
    expect(state.error).toEqual(expect.any(String))
    expect(set).not.toHaveBeenCalled()
  })

  test('a file instead of text gives a field error and no cookie', async () => {
    const data = new FormData()
    data.set('uid', new File(['alice'], 'alice.txt'))
    const state = await signIn({ error: null }, data)
    expect(state.error).toEqual(expect.any(String))
    expect(set).not.toHaveBeenCalled()
  })
})
