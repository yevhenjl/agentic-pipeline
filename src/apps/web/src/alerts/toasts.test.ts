import { describe, expect, test } from 'vitest'
import {
  EMPTY_TOASTS,
  expireToasts,
  hiddenToastCount,
  nextToastExpiry,
  pushToast,
  visibleToasts,
} from './toasts'
import type { ToastQueue } from './toasts'

function toast(n: number) {
  return { id: `t${String(n)}`, text: `toast ${String(n)}`, note: null }
}

function pushAll(count: number, now = 0): ToastQueue {
  let queue = EMPTY_TOASTS
  for (let n = 1; n <= count; n += 1) queue = pushToast(queue, toast(n), now)
  return queue
}

const ids = (queue: ToastQueue) => visibleToasts(queue).map((t) => t.id)

describe('toast queue (FR-046, D38)', () => {
  test('a pushed toast is visible and expires 8 s later', () => {
    const queue = pushToast(EMPTY_TOASTS, { id: 'a', text: 'hi', note: 'n' }, 1000)
    expect(visibleToasts(queue)).toEqual([{ id: 'a', text: 'hi', note: 'n', expiresAt: 9000 }])
    expect(nextToastExpiry(queue)).toBe(9000)
  })

  test('not expired one millisecond before 8 s, gone at 8 s', () => {
    const queue = pushToast(EMPTY_TOASTS, toast(1), 0)
    expect(ids(expireToasts(queue, 7999))).toEqual(['t1'])
    expect(ids(expireToasts(queue, 8000))).toEqual([])
  })

  test('at most 3 are visible, in arrival order; the rest are counted', () => {
    const queue = pushAll(5)
    expect(ids(queue)).toEqual(['t1', 't2', 't3'])
    expect(hiddenToastCount(queue)).toBe(2)
  })

  test('3 or fewer: nothing hidden', () => {
    expect(hiddenToastCount(EMPTY_TOASTS)).toBe(0)
    expect(hiddenToastCount(pushAll(3))).toBe(0)
  })

  test('expiring toasts reveal queued ones, each of which then lasts 8 s from its reveal', () => {
    let queue = pushAll(4)
    queue = expireToasts(queue, 8000)
    expect(ids(queue)).toEqual(['t4'])
    expect(hiddenToastCount(queue)).toBe(0)
    expect(nextToastExpiry(queue)).toBe(16000)
    expect(ids(expireToasts(queue, 15999))).toEqual(['t4'])
    expect(ids(expireToasts(queue, 16000))).toEqual([])
  })

  test('toasts pushed at different times expire one by one and reveal queued ones', () => {
    let queue = pushToast(EMPTY_TOASTS, toast(1), 0)
    queue = pushToast(queue, toast(2), 2000)
    queue = pushToast(queue, toast(3), 4000)
    queue = pushToast(queue, toast(4), 5000)
    expect(ids(queue)).toEqual(['t1', 't2', 't3'])
    queue = expireToasts(queue, 8000)
    expect(ids(queue)).toEqual(['t2', 't3', 't4'])
    expect(nextToastExpiry(queue)).toBe(10000)
    expect(hiddenToastCount(queue)).toBe(0)
  })

  test('a toast pushed while 3 are visible waits and the count grows', () => {
    let queue = pushAll(3)
    queue = pushToast(queue, toast(4), 1000)
    queue = pushToast(queue, toast(5), 1000)
    queue = pushToast(queue, toast(6), 1000)
    expect(hiddenToastCount(queue)).toBe(3)
    queue = expireToasts(queue, 8000)
    expect(ids(queue)).toEqual(['t4', 't5', 't6'])
    expect(hiddenToastCount(queue)).toBe(0)
  })

  test('nextToastExpiry is null when empty', () => {
    expect(nextToastExpiry(EMPTY_TOASTS)).toBeNull()
  })

  test('the input queue is not modified', () => {
    const queue = pushAll(2)
    const before = JSON.stringify(queue)
    expireToasts(queue, 99999)
    pushToast(queue, toast(9), 5)
    expect(JSON.stringify(queue)).toBe(before)
  })
})
