/** Toast queue (FR-046, D38): pure, the caller passes the clock. */

export const TOAST_DURATION_MS = 8000
export const MAX_VISIBLE_TOASTS = 3

/** `expiresAt` is set when the toast becomes visible, so a queued toast is not lost before it was seen. */
export type Toast = { id: string; text: string; note: string | null; expiresAt: number | null }
export type ToastQueue = readonly Toast[]
export type NewToast = { id: string; text: string; note: string | null }

export const EMPTY_TOASTS: ToastQueue = []

/** Starts the 8 s clock of every toast that is among the first `MAX_VISIBLE_TOASTS` and not yet started. */
function reveal(queue: ToastQueue, now: number): ToastQueue {
  return queue.map((toast, index) =>
    index < MAX_VISIBLE_TOASTS && toast.expiresAt === null
      ? { ...toast, expiresAt: now + TOAST_DURATION_MS }
      : toast,
  )
}

export function pushToast(queue: ToastQueue, toast: NewToast, now: number): ToastQueue {
  return reveal([...queue, { ...toast, expiresAt: null }], now)
}

/** Drops visible toasts whose time has come and reveals queued ones in their place. */
export function expireToasts(queue: ToastQueue, now: number): ToastQueue {
  const alive = queue.filter((toast) => toast.expiresAt === null || toast.expiresAt > now)
  return reveal(alive, now)
}

export function visibleToasts(queue: ToastQueue): Toast[] {
  return queue.slice(0, MAX_VISIBLE_TOASTS)
}

/** The "+N more" count. */
export function hiddenToastCount(queue: ToastQueue): number {
  return Math.max(0, queue.length - MAX_VISIBLE_TOASTS)
}

/** When the next visible toast expires, or `null` when none is visible. */
export function nextToastExpiry(queue: ToastQueue): number | null {
  let next: number | null = null
  for (const toast of visibleToasts(queue)) {
    if (toast.expiresAt !== null && (next === null || toast.expiresAt < next)) next = toast.expiresAt
  }
  return next
}
