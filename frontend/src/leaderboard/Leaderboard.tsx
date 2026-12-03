import { useMemo } from 'react'
import { formatPnl } from './format'
import type { Entry } from './messages'
import type { RankMove } from './sync'
import { createHttpWsTransport, type LeaderboardTransport } from './transport'
import { useLeaderboard, type Logger } from './useLeaderboard'
import './Leaderboard.css'

export interface LeaderboardProps {
  tournamentId: string
  currentUserId: string
  /** The feed and snapshot source; defaults to the real backend through `/api`, tests pass a fake one. */
  transport?: LeaderboardTransport
  logger?: Logger
}

interface RowProps {
  entry: Entry
  current: boolean
  move: RankMove | undefined
  pinned?: boolean
}

function Row({ entry, current, move, pinned = false }: RowProps) {
  const pnl = formatPnl(entry.pnl_pct)
  return (
    <tr
      className={current ? 'lb-row current' : 'lb-row'}
      aria-current={current ? 'true' : undefined}
      data-testid={pinned ? 'pinned-standing' : undefined}
    >
      <td>{entry.rank}</td>
      <td>{entry.user_id}</td>
      <td>
        <span className={`pnl-${pnl.tone}`}>{pnl.text}</span>
      </td>
      <td className="lb-move">
        {move === 'up' && <span role="img" aria-label="moved up">▲</span>}
        {move === 'down' && <span role="img" aria-label="moved down">▼</span>}
      </td>
    </tr>
  )
}

export function Leaderboard({ tournamentId, currentUserId, transport: injected, logger }: LeaderboardProps) {
  const transport = useMemo(
    () => injected ?? createHttpWsTransport({ tournamentId, userId: currentUserId }),
    [injected, tournamentId, currentUserId],
  )
  const { status, applied, moves } = useLeaderboard({ transport, logger })
  const entries = applied?.entries ?? []
  const standing = applied?.standing ?? null
  const standingPinned = standing !== null && !entries.some((entry) => entry.user_id === standing.user_id)

  return (
    <section className="lb" aria-label="Tournament leaderboard" data-tournament-id={tournamentId}>
      <div className="lb-toolbar">
        <span role="status" className={`lb-status lb-status-${status}`}>
          {status}
        </span>
      </div>
      <table aria-label="Leaderboard" className={status === 'live' ? 'lb-table' : 'lb-table dimmed'}>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">User</th>
            <th scope="col">PnL %</th>
            <th scope="col" aria-label="Movement" />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <Row key={entry.user_id} entry={entry} current={entry.user_id === currentUserId} move={moves.get(entry.user_id)} />
          ))}
        </tbody>
        {standing !== null && standingPinned && (
          <tbody className="lb-pinned">
            <tr className="separator" aria-hidden="true">
              <td colSpan={4} />
            </tr>
            <Row entry={standing} current move={moves.get(standing.user_id)} pinned />
          </tbody>
        )}
      </table>
      {applied !== null && entries.length === 0 && <p className="lb-note">No participants yet</p>}
      {applied !== null && standing === null && <p className="lb-note">You have not traded in this tournament yet</p>}
    </section>
  )
}
