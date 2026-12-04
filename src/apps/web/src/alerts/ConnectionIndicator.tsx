export type ConnectionState = 'connecting' | 'live' | 'reconnecting'

export function ConnectionIndicator({ state }: { state: ConnectionState }) {
  return (
    <p role="status" aria-label="Connection">
      {state}
    </p>
  )
}
