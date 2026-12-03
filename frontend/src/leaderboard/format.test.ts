import { describe, expect, it } from 'vitest'
import { formatPnl } from './format'

describe('formatPnl', () => {
  it('shows a plus sign and the positive tone for gains', () => {
    expect(formatPnl('0.49')).toEqual({ text: '+0.49%', tone: 'positive' })
    expect(formatPnl('1234.56')).toEqual({ text: '+1234.56%', tone: 'positive' })
    expect(formatPnl('0.01')).toEqual({ text: '+0.01%', tone: 'positive' })
  })

  it('keeps the minus sign and the negative tone for losses', () => {
    expect(formatPnl('-1.25')).toEqual({ text: '-1.25%', tone: 'negative' })
    expect(formatPnl('-0.01')).toEqual({ text: '-0.01%', tone: 'negative' })
  })

  it('shows zero without a sign and neutral', () => {
    expect(formatPnl('0.00')).toEqual({ text: '0.00%', tone: 'neutral' })
    expect(formatPnl('-0.00')).toEqual({ text: '0.00%', tone: 'neutral' })
  })
})
