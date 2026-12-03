'use server'

import { cookies } from 'next/headers'
import { readUid, UID_COOKIE } from '../../src/server/identity'
import type { SignInState } from '../../src/server/identity'

const INVALID_USER_ID = 'Use 1 to 64 letters, digits, "_" or "-"'

export async function signIn(_previous: SignInState, formData: FormData): Promise<SignInState> {
  const value = formData.get('uid')
  const uid = typeof value === 'string' ? readUid(value) : null
  if (uid === null) return { error: INVALID_USER_ID }
  const store = await cookies()
  store.set(UID_COOKIE, uid, { httpOnly: true, sameSite: 'lax', path: '/' })
  return { error: null }
}
