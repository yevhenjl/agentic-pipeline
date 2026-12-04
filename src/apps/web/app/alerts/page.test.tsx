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

let snapshotResult: unknown = null
const loadSnapshot = vi.fn<(uid: string) => Promise<unknown>>(async () => snapshotResult)
vi.mock('../../src/server/upstream', () => ({
  loadSnapshot: (uid: string) => loadSnapshot(uid),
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
    snapshotResult = null
    loadSnapshot.mockClear()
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

  test('without a valid cookie the snapshot is not fetched', async () => {
    uidCookie = 'a b'
    render(await Page())
    expect(loadSnapshot).not.toHaveBeenCalled()
  })

  test('with a valid cookie the list is fetched for that user and rendered in the page', async () => {
    uidCookie = 'alice'
    snapshotResult = {
      lastEventId: 'k3j9x0aa-7',
      alerts: [
        {
          id: '3b1f2c4e-0000-4000-8000-000000000000',
          symbol: 'BTCUSDT',
          condition: 'crossing_up',
          level: '100000.5',
          note: 'tp',
          status: 'active',
          createdAt: '2026-12-03T10:00:00.000Z',
          triggeredAt: null,
          triggeredPrice: null,
          cancelledAt: null,
        },
      ],
    }
    render(await Page())
    expect(loadSnapshot).toHaveBeenCalledWith('alice')
    expect(screen.getByText('100000.5')).toBeInTheDocument()
    expect(screen.queryByText('Could not load alerts')).not.toBeInTheDocument()
  })

  test('when the snapshot cannot be loaded the page still renders: banner, empty list, reconnecting', async () => {
    uidCookie = 'alice'
    snapshotResult = null
    render(await Page())
    expect(screen.getByRole('heading', { name: 'Price alerts', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Could not load alerts')).toBeInTheDocument()
    expect(screen.getByText('No alerts yet')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Connection' })).toHaveTextContent(/^reconnecting$/)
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
