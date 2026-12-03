import type { SignInState } from '../../src/server/identity'

export function SignInForm(_props: {
  action: (previous: SignInState, formData: FormData) => Promise<SignInState>
}) {
  return null
}
