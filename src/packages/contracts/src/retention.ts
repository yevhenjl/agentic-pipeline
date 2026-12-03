// Retention rule (FR-023, D16): one pure definition used by the API and by the page's live list.

export interface RetainableAlert {
  readonly id: string
  readonly status: 'active' | 'triggered' | 'cancelled'
  readonly createdAt: string
}

export function retain<A extends RetainableAlert>(alerts: readonly A[]): A[] {
  return [...alerts]
}
