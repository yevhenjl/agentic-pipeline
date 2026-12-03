import { useState } from 'react'
import { Leaderboard } from './leaderboard/Leaderboard'
import type { LeaderboardTransport } from './leaderboard/transport'
import { createMockFeed, type MockFeed } from './orderbook/mockFeed'
import { OrderBook } from './orderbook/OrderBook'
import { realScheduler } from './orderbook/transport'

interface AppProps {
  /** The mock feed to mount; tests pass one to observe the controls. */
  feed?: MockFeed
  /** Replaces the real backend transport of the leaderboard; tests pass a fake one. */
  leaderboardTransport?: LeaderboardTransport
}

function App({ feed, leaderboardTransport }: AppProps) {
  const [mock] = useState<MockFeed>(() => feed ?? createMockFeed({ scheduler: realScheduler, seed: 1 }))
  const [paused, setPaused] = useState(false)

  return (
    <main>
      <h1>BTC/USDT</h1>
      <div className="demo-controls">
        <button
          type="button"
          onClick={() => {
            if (paused) {
              mock.resume()
            } else {
              mock.pause()
            }
            setPaused(!paused)
          }}
        >
          {paused ? 'Resume feed' : 'Pause feed'}
        </button>
        <button
          type="button"
          onClick={() => {
            mock.kill()
          }}
        >
          Kill feed
        </button>
      </div>
      <OrderBook transport={mock} />
      <Leaderboard tournamentId="demo" currentUserId="demo-user" transport={leaderboardTransport} />
    </main>
  )
}

export default App
