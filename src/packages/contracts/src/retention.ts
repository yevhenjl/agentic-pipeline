// Retention rule (FR-023, D16): one pure definition used by the API and by the page's live list.

import { MAX_INACTIVE_ALERTS } from './formats'

export interface RetainableAlert {
  readonly id: string
  readonly status: 'active' | 'triggered' | 'cancelled'
  readonly createdAt: string
}

/** List order: `createdAt` desc, then `id` desc. Times share one fixed-width format, so strings compare in time order. */
function newestFirst(a: RetainableAlert, b: RetainableAlert): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  if (a.id !== b.id) return a.id < b.id ? 1 : -1
  return 0
}

/**
 * Keeps every active alert and the newest 100 inactive ones by (`createdAt`, `id`);
 * returns them in list order. The input is not modified and its order does not matter.
 */
export function retain<A extends RetainableAlert>(alerts: readonly A[]): A[] {
  const sorted = [...alerts].sort(newestFirst)
  let inactiveKept = 0
  return sorted.filter((alert) => {
    if (alert.status === 'active') return true
    inactiveKept += 1
    return inactiveKept <= MAX_INACTIVE_ALERTS
  })
}
