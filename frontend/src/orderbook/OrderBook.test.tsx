import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { applySnapshot } from './book'
import { parseDecimal } from './decimal'
import { OrderBookPanel } from './OrderBook'
import { DEFAULT_STEP, EMPTY_PROJECTION, project } from './projection'
import type { OrderBookView } from './useOrderBook'
import type { PriceLevel } from './messages'

const D = (text: string): bigint => parseDecimal(text) ?? 0n

function levels(start: number, direction: 1 | -1, count: number): PriceLevel[] {
  return Array.from({ length: count }, (_, i) => ({
    price: D(String(start + direction * i * 0.5)),
    size: D('1.5'),
  }))
}

function fullView(status: OrderBookView['status'] = 'live'): OrderBookView {
  const book = applySnapshot({ type: 'snapshot', seq: 1, bids: levels(97000, -1, 30), asks: levels(97000.5, 1, 30) })
  return { ...project(book, DEFAULT_STEP), status, step: DEFAULT_STEP }
}

const emptyView: OrderBookView = { ...EMPTY_PROJECTION, status: 'syncing', step: DEFAULT_STEP }

describe('OrderBookPanel', () => {
  it('renders Asks and Bids tables with Price / Size / Total headers and 15 rows each', () => {
    render(<OrderBookPanel view={fullView()} onStepChange={vi.fn<(step: bigint) => void>()} />)
    for (const name of ['Asks', 'Bids']) {
      const table = screen.getByRole('table', { name })
      const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent)
      expect(headers).toEqual(['Price', 'Size', 'Total'])
      expect(within(table).getAllByRole('row')).toHaveLength(16) // header + 15
    }
  })

  it('shows prices, sizes and cumulative totals with the best ask nearest the middle', () => {
    render(<OrderBookPanel view={fullView()} onStepChange={vi.fn<(step: bigint) => void>()} />)
    const asks = within(screen.getByRole('table', { name: 'Asks' })).getAllByRole('row')
    const bottomAsk = within(asks[15]).getAllByRole('cell').map((c) => c.textContent)
    expect(bottomAsk).toEqual(['97,000.5', '1.5000', '1.5000'])
    const topAsk = within(asks[1]).getAllByRole('cell').map((c) => c.textContent)
    expect(topAsk).toEqual(['97,007.5', '1.5000', '22.5000'])
    const bids = within(screen.getByRole('table', { name: 'Bids' })).getAllByRole('row')
    const bestBid = within(bids[1]).getAllByRole('cell').map((c) => c.textContent)
    expect(bestBid).toEqual(['97,000.0', '1.5000', '1.5000'])
  })

  it('draws depth bars proportional to Total on a shared scale', () => {
    render(<OrderBookPanel view={fullView()} onStepChange={vi.fn<(step: bigint) => void>()} />)
    const bids = within(screen.getByRole('table', { name: 'Bids' })).getAllByRole('row')
    expect(bids[15].style.backgroundSize).toBe('100% 100%')
    expect(bids[1].style.backgroundSize).toBe('6.66% 100%')
  })

  it('shows spread with percent and mid between the tables', () => {
    render(<OrderBookPanel view={fullView()} onStepChange={vi.fn<(step: bigint) => void>()} />)
    expect(screen.getByText('Spread 0.5 (0.0005%)')).toBeInTheDocument()
    expect(screen.getByText('Mid 97,000.25')).toBeInTheDocument()
  })

  it('shows a status badge', () => {
    render(<OrderBookPanel view={fullView('resyncing')} onStepChange={vi.fn<(step: bigint) => void>()} />)
    expect(screen.getByRole('status')).toHaveTextContent('resyncing')
  })

  it('dims the book while the status is not live', () => {
    const { rerender } = render(<OrderBookPanel view={fullView('live')} onStepChange={vi.fn<(step: bigint) => void>()} />)
    expect(screen.getByRole('region', { name: 'Order book' })).not.toHaveClass('ob-stale')
    rerender(<OrderBookPanel view={fullView('reconnecting')} onStepChange={vi.fn<(step: bigint) => void>()} />)
    expect(screen.getByRole('region', { name: 'Order book' })).toHaveClass('ob-stale')
  })

  it('shows placeholders and dashes before the first snapshot', () => {
    render(<OrderBookPanel view={emptyView} onStepChange={vi.fn<(step: bigint) => void>()} />)
    expect(within(screen.getByRole('table', { name: 'Asks' })).getByText('No asks')).toBeInTheDocument()
    expect(within(screen.getByRole('table', { name: 'Bids' })).getByText('No bids')).toBeInTheDocument()
    expect(screen.getByText('Spread —')).toBeInTheDocument()
    expect(screen.getByText('Mid —')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('syncing')
  })

  it('offers the grouping steps 0.5, 1 and 10 with the current one selected', () => {
    render(<OrderBookPanel view={fullView()} onStepChange={vi.fn<(step: bigint) => void>()} />)
    const select = screen.getByRole('combobox', { name: 'Grouping' })
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['0.5', '1', '10'])
    expect(select).toHaveValue('0.5')
  })

  it('reports the chosen grouping step', async () => {
    const onStepChange = vi.fn<(step: bigint) => void>()
    render(<OrderBookPanel view={fullView()} onStepChange={onStepChange} />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Grouping' }), '10')
    expect(onStepChange).toHaveBeenCalledWith(D('10'))
  })
})
