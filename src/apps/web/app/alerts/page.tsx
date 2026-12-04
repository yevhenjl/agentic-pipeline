import { cookies } from 'next/headers'
import { AlertsPage } from '../../src/alerts/AlertsPage'
import { readUid, UID_COOKIE } from '../../src/server/identity'
import { loadSnapshot } from '../../src/server/upstream'
import { signIn } from './actions'
import { SignInForm } from './sign-in'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const store = await cookies()
  // An invalid cookie is deleted by proxy.ts; the page only has to treat it as no identity.
  const uid = readUid(store.get(UID_COOKIE)?.value)
  if (uid === null) {
    return (
      <main>
        <h1>Price alerts</h1>
        <SignInForm action={signIn} />
      </main>
    )
  }
  return <AlertsPage initial={await loadSnapshot(uid)} uid={uid} />
}
