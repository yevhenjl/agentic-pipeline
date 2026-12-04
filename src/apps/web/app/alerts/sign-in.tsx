'use client'

import { useActionState } from 'react'
import type { SignInState } from '../../src/server/identity'

type SignInAction = (previous: SignInState, formData: FormData) => Promise<SignInState>

export function SignInForm({ action }: { action: SignInAction }) {
  const [state, formAction] = useActionState(action, { error: null })
  return (
    <form aria-label="Sign in" action={formAction}>
      <label htmlFor="uid">Sign in as</label>
      <input
        id="uid"
        name="uid"
        type="text"
        autoComplete="username"
        aria-invalid={state.error !== null}
        aria-describedby={state.error !== null ? 'uid-error' : undefined}
      />
      {state.error !== null ? <p id="uid-error">{state.error}</p> : null}
      <button type="submit">Sign in</button>
    </form>
  )
}
