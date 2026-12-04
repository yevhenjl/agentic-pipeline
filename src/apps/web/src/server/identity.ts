import { USER_ID_PATTERN } from '@alerts/contracts'

export const UID_COOKIE = 'uid'

export type SignInState = { error: string | null }

/** A cookie or form value is an identity only when it is a valid user id (FR-002). */
export function readUid(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return USER_ID_PATTERN.test(value) ? value : null
}

/** Reads the `uid` cookie from a raw `Cookie` header; the first `uid` cookie decides. */
export function readUidFromCookieHeader(header: string | null): string | null {
  if (header === null) return null
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator === -1) continue
    if (part.slice(0, separator).trim() !== UID_COOKIE) continue
    return readUid(part.slice(separator + 1).trim())
  }
  return null
}
