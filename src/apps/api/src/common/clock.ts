/** Time source in milliseconds since the epoch; injected so rules are testable without sleeping. */
export interface Clock {
  now(): number
}

/** Periodic tasks; injected so tickers and heartbeats are testable. `every` returns a function that stops the task. */
export interface Scheduler {
  every(intervalMs: number, task: () => void): () => void
}

export const systemClock: Clock = { now: () => Date.now() }

export const systemScheduler: Scheduler = {
  every(intervalMs, task) {
    const timer = setInterval(task, intervalMs)
    return () => {
      clearInterval(timer)
    }
  },
}
