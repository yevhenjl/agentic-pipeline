export type PnlTone = 'positive' | 'negative' | 'neutral'

export interface FormattedPnl {
  text: string
  tone: PnlTone
}

/**
 * Formats the server's `pnl_pct` string (already validated, two decimals) with a sign and a
 * tone. String operations only: the value is never converted to a number (D29).
 */
export function formatPnl(pnlPct: string): FormattedPnl {
  const negative = pnlPct.startsWith('-')
  const magnitude = negative ? pnlPct.slice(1) : pnlPct
  if (magnitude === '0.00') {
    return { text: '0.00%', tone: 'neutral' }
  }
  return negative ? { text: `-${magnitude}%`, tone: 'negative' } : { text: `+${magnitude}%`, tone: 'positive' }
}
