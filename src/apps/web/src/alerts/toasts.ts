export const TOAST_DURATION_MS = 8000
export const MAX_VISIBLE_TOASTS = 3

export type Toast = { id: string; text: string; note: string | null; expiresAt: number | null }
export type ToastQueue = readonly Toast[]
export type NewToast = { id: string; text: string; note: string | null }

export const EMPTY_TOASTS: ToastQueue = []

export function pushToast(queue: ToastQueue, _toast: NewToast, _now: number): ToastQueue {
  return queue
}
export function expireToasts(queue: ToastQueue, _now: number): ToastQueue {
  return queue
}
export function visibleToasts(queue: ToastQueue): Toast[] {
  return [...queue]
}
export function hiddenToastCount(_queue: ToastQueue): number {
  return -1
}
export function nextToastExpiry(_queue: ToastQueue): number | null {
  return null
}
