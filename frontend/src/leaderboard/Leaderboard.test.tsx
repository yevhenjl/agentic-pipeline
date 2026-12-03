import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeTransport } from './fakeTransport'
import { Leaderboard } from './Leaderboard'
import type { Entry } from './messages'

const entry = (rank: number, user_id: string, pnl_pct = '0.00'): Entry => ({ rank, user_id, pnl_pct })
const body = (seq: number, entries: Entry[], standing: Entry | null = null) => ({ seq, entries, standing })
const top = (count: number): Entry[] => Array.from({ length: count }, (_, i) => entry(i + 1, `bot-${String(i + 1)}`))

function mount(currentUserId = 'me') {
  const transport = new FakeTransport()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  render(<Leaderboard tournamentId="demo" currentUserId={currentUserId} transport={transport} />)
  return transport
}

async function load(transport: FakeTransport, entries: Entry[], standing: Entry | null = null, seq = 10) {
  act(() => {
    transport.open()
  })
  await act(async () => {
    transport.snapshotRequests[0].resolve(JSON.stringify(body(seq, entries, standing)))
    await Promise.resolve()
  })
}

function push(transport: FakeTransport, seq: number, entries: Entry[], standing: Entry | null = null): void {
  act(() => {
    transport.send(JSON.stringify({ type: 'update', ...body(seq, entries, standing) }))
  })
}

function dataRows(): HTMLElement[] {
  return within(screen.getByRole('table', { name: 'Leaderboard' }))
    .getAllByRole('row')
    .slice(1)
}

const cells = (row: HTMLElement): (string | null)[] => within(row).getAllByRole('cell').map((c) => c.textContent)

describe('Leaderboard', () => {
  it('renders a table labelled Leaderboard with Rank / User / PnL % / indicator columns', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'bot-1', '0.49')])
    const table = screen.getByRole('table', { name: 'Leaderboard' })
    const headers = within(table).getAllByRole('columnheader')
    expect(headers.map((h) => h.textContent)).toEqual(['Rank', 'User', 'PnL %', ''])
    expect(headers[3]).toHaveAccessibleName('Movement')
  })

  it('shows one row per entry with rank, user and signed PnL', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'bot-1', '0.49'), entry(2, 'bot-2', '-1.25'), entry(3, 'bot-3', '0.00')])
    expect(dataRows().map(cells)).toEqual([
      ['1', 'bot-1', '+0.49%', ''],
      ['2', 'bot-2', '-1.25%', ''],
      ['3', 'bot-3', '0.00%', ''],
    ])
  })

  it('colours PnL green, red and neutral', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'a', '0.49'), entry(2, 'b', '-1.25'), entry(3, 'c', '0.00')])
    expect(screen.getByText('+0.49%')).toHaveClass('pnl-positive')
    expect(screen.getByText('-1.25%')).toHaveClass('pnl-negative')
    expect(screen.getByText('0.00%')).toHaveClass('pnl-neutral')
  })

  it('shows the top 20 as received and no pinned row when the user is in the top', async () => {
    const transport = mount('bot-5')
    await load(transport, top(20), entry(5, 'bot-5'))
    expect(dataRows()).toHaveLength(20)
    expect(screen.queryByTestId('pinned-standing')).not.toBeInTheDocument()
  })

  it('highlights the current user row in the top', async () => {
    const transport = mount('bot-5')
    await load(transport, top(20), entry(5, 'bot-5'))
    const rows = dataRows()
    expect(rows[4]).toHaveClass('current')
    expect(rows[4]).toHaveAttribute('aria-current', 'true')
    expect(rows.filter((r) => r.classList.contains('current'))).toHaveLength(1)
  })

  it('pins the standing under the table after a separator when the user is outside the top', async () => {
    const transport = mount()
    await load(transport, top(20), entry(23, 'me', '-0.50'))
    const table = screen.getByRole('table', { name: 'Leaderboard' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(1 + 20 + 1) // the separator is hidden from assistive technology
    const pinned = rows[21]
    const separator = table.querySelector('tr.separator')
    expect(separator).not.toBeNull()
    expect(separator?.compareDocumentPosition(pinned)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(separator?.previousElementSibling).toBeNull()
    expect(cells(pinned)).toEqual(['23', 'me', '-0.50%', ''])
    expect(pinned).toHaveClass('current')
    expect(pinned).toHaveAttribute('data-testid', 'pinned-standing')
  })

  it('shows "You have not traded in this tournament yet" when standing is null', async () => {
    const transport = mount()
    await load(transport, top(3), null)
    expect(screen.getByText('You have not traded in this tournament yet')).toBeInTheDocument()
  })

  it('does not show the not-traded text when the user has a standing', async () => {
    const transport = mount()
    await load(transport, top(3), entry(23, 'me'))
    expect(screen.queryByText('You have not traded in this tournament yet')).not.toBeInTheDocument()
  })

  it('shows "No participants yet" for an empty leaderboard', async () => {
    const transport = mount()
    await load(transport, [], null)
    expect(screen.getByText('No participants yet')).toBeInTheDocument()
    expect(dataRows()).toHaveLength(0)
  })

  it('shows no empty-state texts before the snapshot arrives', () => {
    const transport = mount()
    act(() => {
      transport.open()
    })
    expect(screen.queryByText('No participants yet')).not.toBeInTheDocument()
    expect(screen.queryByText('You have not traded in this tournament yet')).not.toBeInTheDocument()
  })

  it('shows the status badge connecting, syncing and live and dims the table until live', async () => {
    const transport = mount()
    const badge = screen.getByRole('status')
    expect(badge).toHaveTextContent('connecting')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).toHaveClass('dimmed')
    act(() => {
      transport.open()
    })
    expect(badge).toHaveTextContent('syncing')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).toHaveClass('dimmed')
    await act(async () => {
      transport.snapshotRequests[0].resolve(JSON.stringify(body(1, top(2))))
      await Promise.resolve()
    })
    expect(badge).toHaveTextContent('live')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).not.toHaveClass('dimmed')
  })

  it('follows updates: rows, PnL and rank indicators change', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'a', '1.00'), entry(2, 'b', '0.50'), entry(3, 'c', '0.10')])
    push(transport, 11, [entry(1, 'b', '1.50'), entry(2, 'a', '1.00'), entry(3, 'c', '0.10'), entry(4, 'd', '0.00')])
    expect(dataRows().map(cells)).toEqual([
      ['1', 'b', '+1.50%', '▲'],
      ['2', 'a', '+1.00%', '▼'],
      ['3', 'c', '+0.10%', ''],
      ['4', 'd', '0.00%', '▲'],
    ])
  })

  it('shows the indicator for the pinned standing row', async () => {
    const transport = mount()
    await load(transport, top(2), entry(23, 'me'))
    push(transport, 11, top(2), entry(25, 'me'))
    expect(cells(screen.getByTestId('pinned-standing'))[3]).toBe('▼')
    push(transport, 12, top(2), entry(21, 'me'))
    expect(cells(screen.getByTestId('pinned-standing'))[3]).toBe('▲')
  })

  it('keeps the indicators until the next applied state, through stale and invalid messages', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'a'), entry(2, 'b')])
    push(transport, 11, [entry(1, 'b'), entry(2, 'a')])
    push(transport, 11, [entry(1, 'a'), entry(2, 'b')])
    act(() => {
      transport.send('not json')
    })
    expect(dataRows().map(cells)).toEqual([
      ['1', 'b', '0.00%', '▲'],
      ['2', 'a', '0.00%', '▼'],
    ])
    push(transport, 12, [entry(1, 'b'), entry(2, 'a')])
    expect(dataRows().map(cells)).toEqual([
      ['1', 'b', '0.00%', ''],
      ['2', 'a', '0.00%', ''],
    ])
  })

  it('shows no indicators after the first snapshot', async () => {
    const transport = mount()
    await load(transport, top(3))
    expect(dataRows().map((r) => cells(r)[3])).toEqual(['', '', ''])
  })

  it('ignores a message that fails validation: the view stays as it was', async () => {
    const transport = mount()
    await load(transport, [entry(1, 'a', '1.00')])
    act(() => {
      transport.send(JSON.stringify({ type: 'update', seq: 11, entries: [entry(1, 'z', '0.5')], standing: null }))
    })
    expect(dataRows().map(cells)).toEqual([['1', 'a', '+1.00%', '']])
    expect(screen.getByRole('status')).toHaveTextContent('live')
  })

  it('moves a user from the pinned row into the top rows without duplicates', async () => {
    const transport = mount()
    await load(transport, top(2), entry(23, 'me'))
    push(transport, 11, [...top(2), entry(3, 'me')], entry(3, 'me'))
    expect(dataRows().map((r) => cells(r)[1])).toEqual(['bot-1', 'bot-2', 'me'])
    expect(screen.queryByTestId('pinned-standing')).not.toBeInTheDocument()
  })
})

describe('Leaderboard: connection loss', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows reconnecting, keeps the last rows visible and dimmed, and goes live again after the reconnect', async () => {
    vi.useFakeTimers()
    const transport = mount()
    await load(transport, [entry(1, 'a', '1.00'), entry(2, 'b', '0.50')])
    act(() => {
      transport.drop()
    })
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).toHaveClass('dimmed')
    expect(dataRows().map((r) => cells(r)[1])).toEqual(['a', 'b'])

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600) // first backoff step is 400 to 600 ms
    })
    expect(transport.connectCalls).toBe(2)
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[1].resolve(JSON.stringify(body(20, [entry(1, 'b', '2.00'), entry(2, 'a', '1.00')])))
      await Promise.resolve()
    })
    expect(screen.getByRole('status')).toHaveTextContent('live')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).not.toHaveClass('dimmed')
    expect(dataRows().map(cells)).toEqual([
      ['1', 'b', '+2.00%', '▲'],
      ['2', 'a', '+1.00%', '▼'],
    ])
  })
})

describe('Leaderboard: real transport by default', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens the feed of the tournament for the current user when no transport is injected', () => {
    const urls: string[] = []
    class StubSocket {
      onopen = null
      onmessage = null
      onclose = null
      onerror = null
      constructor(url: string) {
        urls.push(url)
      }
      close(): void {
        // nothing to close
      }
    }
    vi.stubGlobal('WebSocket', StubSocket)
    render(<Leaderboard tournamentId="demo" currentUserId="demo-user" />)
    expect(urls).toEqual([`ws://${window.location.host}/api/tournaments/demo/ws?user_id=demo-user`])
  })
})
