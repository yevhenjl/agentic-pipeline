import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { createMockFeed } from './orderbook/mockFeed'
import { realScheduler } from './orderbook/transport'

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
    expect(screen.getByRole('status')).toBeInTheDocument()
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

describe('App with the mock feed', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('syncs to live and fills both sides, then recovers from Kill feed', async () => {
    vi.useFakeTimers()
    render(<App />)
    expect(screen.getByRole('status')).toHaveTextContent('connecting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(screen.getByRole('status')).toHaveTextContent('live')
    // 150 mock levels at tick 0.1 group into about 30 rows at step 0.5; the top-15 cut applies (header row + 15 rows)
    expect(within(screen.getByRole('table', { name: 'Asks' })).getAllByRole('row')).toHaveLength(16)
    expect(within(screen.getByRole('table', { name: 'Bids' })).getAllByRole('row')).toHaveLength(16)

    fireEvent.click(screen.getByRole('button', { name: 'Kill feed' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.getByRole('status')).toHaveTextContent('live')
  })
})
