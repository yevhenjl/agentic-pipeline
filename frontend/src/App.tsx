import { useState } from 'react'
import { createMockFeed, type MockFeed } from './orderbook/mockFeed'
import { OrderBook } from './orderbook/OrderBook'
import { realScheduler } from './orderbook/transport'

interface AppProps {
  /** The mock feed to mount; tests pass one to observe the controls. */
  feed?: MockFeed
}

function App({ feed }: AppProps) {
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
    </main>
  )
}

export default App
