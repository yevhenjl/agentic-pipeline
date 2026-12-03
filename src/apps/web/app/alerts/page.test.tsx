import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

let uidCookie: string | undefined
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'uid' && uidCookie !== undefined ? { name, value: uidCookie } : undefined,
    set: vi.fn<() => void>(),
  }),
}))

import Page from './page'
import { SignInForm } from './sign-in'

type SignInAction = (
  previous: { error: string | null },
  formData: FormData,
) => Promise<{ error: string | null }>

describe('/alerts page', () => {
  beforeEach(() => {
    uidCookie = undefined
  })

  test('without a cookie it renders the Sign in form', async () => {
    render(await Page())
    expect(screen.getByRole('heading', { name: 'Price alerts', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('form', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Sign in as' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  test('with an invalid cookie it renders the Sign in form too', async () => {
    uidCookie = 'a b'
    render(await Page())
    expect(screen.getByRole('form', { name: 'Sign in' })).toBeInTheDocument()
  })

  test('with a valid cookie it renders the alerts page, not the form', async () => {
    uidCookie = 'alice'
    render(await Page())
    expect(screen.getByRole('heading', { name: 'Price alerts', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Sign in' })).not.toBeInTheDocument()
  })
})

describe('SignInForm', () => {
  test('submitting calls the action with the typed value', async () => {
    const action = vi.fn<SignInAction>(async () => ({ error: null }))
    render(<SignInForm action={action} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Sign in as' }), 'alice')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(action).toHaveBeenCalledTimes(1)
    expect(action.mock.calls[0]?.[1].get('uid')).toBe('alice')
  })

  test('a field error is shown and linked to the textbox', async () => {
    const message = 'Use 1 to 64 letters, digits, "_" or "-"'
    const action = vi.fn<SignInAction>(async () => ({ error: message }))
    render(<SignInForm action={action} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Sign in as' }), 'a b')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    const textbox = await screen.findByRole('textbox', { name: 'Sign in as' })
    expect(textbox).toHaveAccessibleDescription(message)
    expect(textbox).toBeInvalid()
  })
})
