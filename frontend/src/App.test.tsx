import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { FakeTransport } from './leaderboard/fakeTransport'
import { createMockFeed } from './orderbook/mockFeed'
import { realScheduler } from './orderbook/transport'

/** The leaderboard builds a real WebSocket by default; tests must not touch the network. */
class SilentSocket {
  onopen = null
  onmessage = null
  onclose = null
  onerror = null
  close(): void {
    // nothing to close
  }
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', SilentSocket)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const orderBookStatus = (): HTMLElement => within(screen.getByRole('region', { name: 'Order book' })).getByRole('status')

describe('App', () => {
  it('renders the trading pair heading', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'BTC/USDT' })).toBeInTheDocument()
  })
})

describe('App demo controls', () => {
  it('renders the order book tables, Grouping select and status badge', () => {
    render(<App />)
    expect(screen.getByRole('table', { name: 'Asks' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Bids' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Grouping' })).toBeInTheDocument()
    expect(orderBookStatus()).toBeInTheDocument()
  })

  it('toggles the pause button between Pause feed and Resume feed', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Pause feed' }))
    expect(screen.getByRole('button', { name: 'Resume feed' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Resume feed' }))
    expect(screen.getByRole('button', { name: 'Pause feed' })).toBeInTheDocument()
  })

  it('has a separate Kill feed button', () => {
    render(<App />)
    expect(screen.getByRole('button', { name: 'Kill feed' })).toBeInTheDocument()
  })

  it('drives the controls of the mock feed it mounts', async () => {
    const feed = createMockFeed({ scheduler: realScheduler })
    const pause = vi.spyOn(feed, 'pause')
    const resume = vi.spyOn(feed, 'resume')
    const kill = vi.spyOn(feed, 'kill')
    render(<App feed={feed} />)
    await userEvent.click(screen.getByRole('button', { name: 'Pause feed' }))
    await userEvent.click(screen.getByRole('button', { name: 'Resume feed' }))
    await userEvent.click(screen.getByRole('button', { name: 'Kill feed' }))
    expect(pause).toHaveBeenCalledTimes(1)
    expect(resume).toHaveBeenCalledTimes(1)
    expect(kill).toHaveBeenCalledTimes(1)
  })
})

describe('App leaderboard', () => {
  it('renders the demo leaderboard for demo-user next to the order book', () => {
    const transport = new FakeTransport()
    render(<App leaderboardTransport={transport} />)
    expect(screen.getByRole('region', { name: 'Order book' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Tournament leaderboard' })).toHaveAttribute('data-tournament-id', 'demo')
    expect(screen.getByRole('table', { name: 'Leaderboard' })).toBeInTheDocument()
    expect(transport.connectCalls).toBe(1)
  })

  it('highlights demo-user in the leaderboard', async () => {
    const transport = new FakeTransport()
    render(<App leaderboardTransport={transport} />)
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[0].resolve(
        JSON.stringify({
          seq: 1,
          entries: [{ rank: 1, user_id: 'bot-01', pnl_pct: '1.00' }],
          standing: { rank: 31, user_id: 'demo-user', pnl_pct: '-0.50' },
        }),
      )
      await Promise.resolve()
    })
    const pinned = screen.getByTestId('pinned-standing')
    expect(pinned).toHaveTextContent('demo-user')
    expect(pinned).toHaveTextContent('-0.50%')
  })

  it('opens the real feed of tournament demo for demo-user by default', () => {
    const urls: string[] = []
    class RecordingSocket extends SilentSocket {
      constructor(url: string) {
        super()
        urls.push(url)
      }
    }
    vi.stubGlobal('WebSocket', RecordingSocket)
    render(<App />)
    expect(urls).toEqual([`ws://${window.location.host}/api/tournaments/demo/ws?user_id=demo-user`])
  })
})

describe('App with the mock feed', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('syncs to live and fills both sides, then recovers from Kill feed', async () => {
    vi.useFakeTimers()
    render(<App />)
    expect(orderBookStatus()).toHaveTextContent('connecting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(orderBookStatus()).toHaveTextContent('live')
    // 150 mock levels at tick 0.1 group into about 30 rows at step 0.5; the top-15 cut applies (header row + 15 rows)
    expect(within(screen.getByRole('table', { name: 'Asks' })).getAllByRole('row')).toHaveLength(16)
    expect(within(screen.getByRole('table', { name: 'Bids' })).getAllByRole('row')).toHaveLength(16)

    fireEvent.click(screen.getByRole('button', { name: 'Kill feed' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(orderBookStatus()).toHaveTextContent('reconnecting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(orderBookStatus()).toHaveTextContent('live')
  })
})
