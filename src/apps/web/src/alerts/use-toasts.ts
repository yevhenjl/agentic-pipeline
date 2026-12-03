import { useCallback, useEffect, useRef, useState } from 'react'
import type { Timers } from './AlertsPage'
import { EMPTY_TOASTS, expireToasts, hiddenToastCount, nextToastExpiry, pushToast, visibleToasts } from './toasts'
import type { Toast } from './toasts'

type Deps = { clock: () => number; timers: Timers }

/** Toast state with its expiry timer; the timer is released on unmount (FR-048). */
export function useToasts({ clock, timers }: Deps): {
  visible: Toast[]
  hidden: number
  push: (text: string, note?: string | null) => void
} {
  const [queue, setQueue] = useState(EMPTY_TOASTS)
  const counter = useRef(0)

  const push = useCallback(
    (text: string, note: string | null = null) => {
      counter.current += 1
      const id = `toast-${String(counter.current)}`
      setQueue((current) => pushToast(current, { id, text, note }, clock()))
    },
    [clock],
  )

  useEffect(() => {
    const next = nextToastExpiry(queue)
    if (next === null) return undefined
    const handle = timers.setTimeout(() => {
      setQueue((current) => expireToasts(current, clock()))
    }, Math.max(0, next - clock()))
    return () => {
      timers.clearTimeout(handle)
    }
  }, [queue, clock, timers])

  return { visible: visibleToasts(queue), hidden: hiddenToastCount(queue), push }
}
