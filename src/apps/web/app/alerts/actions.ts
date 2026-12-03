'use server'

import type { SignInState } from '../../src/server/identity'

export async function signIn(_previous: SignInState, _formData: FormData): Promise<SignInState> {
  return { error: null }
}
