import { describe, expect, test } from 'vitest'
import { decodeSse } from './sse-decoder'

describe('decodeSse (FR-039, R11)', () => {
  test('one frame with id, event and data', () => {
    const { frames, rest } = decodeSse('id: k3j9x0aa-8\nevent: alert.triggered\ndata: {"a":1}\n\n')
    expect(frames).toEqual([{ id: 'k3j9x0aa-8', event: 'alert.triggered', data: '{"a":1}' }])
    expect(rest).toBe('')
  })

  test('several frames in one chunk come out in order', () => {
    const { frames, rest } = decodeSse(
      'event: price\ndata: {"p":1}\n\nid: k3j9x0aa-9\nevent: alert.created\ndata: {"b":2}\n\nevent: price\ndata: {"p":3}\n\n',
    )
    expect(frames.map((f) => [f.id, f.event, f.data])).toEqual([
      [null, 'price', '{"p":1}'],
      ['k3j9x0aa-9', 'alert.created', '{"b":2}'],
      [null, 'price', '{"p":3}'],
    ])
    expect(rest).toBe('')
  })

  test('a frame split across chunks is delivered once complete, from the rest of the first call', () => {
    const first = decodeSse('id: k3j9x0aa-8\nevent: alert.tri')
    expect(first.frames).toEqual([])
    const second = decodeSse(first.rest + 'ggered\ndata: {"a":1}\n')
    expect(second.frames).toEqual([])
    const third = decodeSse(second.rest + '\n')
    expect(third.frames).toEqual([{ id: 'k3j9x0aa-8', event: 'alert.triggered', data: '{"a":1}' }])
    expect(third.rest).toBe('')
  })

  test('a complete frame followed by the start of the next keeps the start as rest', () => {
    const { frames, rest } = decodeSse('event: price\ndata: {}\n\nevent: pr')
    expect(frames).toHaveLength(1)
    expect(rest).toBe('event: pr')
  })

  test('comment lines (heartbeats) produce no frame', () => {
    const { frames, rest } = decodeSse(': hb\n\nevent: price\ndata: {}\n\n: hb\n\n')
    expect(frames).toEqual([{ id: null, event: 'price', data: '{}' }])
    expect(rest).toBe('')
  })

  test('a comment line inside a frame is skipped', () => {
    const { frames } = decodeSse('event: price\n: note\ndata: {}\n\n')
    expect(frames).toEqual([{ id: null, event: 'price', data: '{}' }])
  })

  test('CRLF line ends are tolerated', () => {
    const { frames, rest } = decodeSse('id: k3j9x0aa-8\r\nevent: alert.created\r\ndata: {"a":1}\r\n\r\n')
    expect(frames).toEqual([{ id: 'k3j9x0aa-8', event: 'alert.created', data: '{"a":1}' }])
    expect(rest).toBe('')
  })

  test('a CRLF split between chunks (CR at the end of one, LF at the start of the next) still ends the frame', () => {
    const first = decodeSse('event: resync\r\n\r')
    expect(first.frames).toEqual([])
    const second = decodeSse(first.rest + '\n')
    expect(second.frames).toEqual([{ id: null, event: 'resync', data: null }])
  })

  test('event without data is a frame with data null (resync)', () => {
    const { frames } = decodeSse('event: resync\n\n')
    expect(frames).toEqual([{ id: null, event: 'resync', data: null }])
  })

  test('several data lines are joined with a newline', () => {
    const { frames } = decodeSse('event: x\ndata: a\ndata: b\n\n')
    expect(frames[0]?.data).toBe('a\nb')
  })

  test('only one leading space after the colon is removed, and none is needed', () => {
    const { frames } = decodeSse('event:price\ndata:  {"a":1}\n\n')
    expect(frames).toEqual([{ id: null, event: 'price', data: ' {"a":1}' }])
  })

  test('unknown fields (retry:) are ignored; a frame of only unknown fields is dropped', () => {
    const { frames } = decodeSse('retry: 3000\n\nevent: price\nretry: 1\ndata: {}\n\n')
    expect(frames).toEqual([{ id: null, event: 'price', data: '{}' }])
  })

  test('empty input and blank lines give nothing', () => {
    expect(decodeSse('')).toEqual({ frames: [], rest: '' })
    expect(decodeSse('\n\n\n')).toEqual({ frames: [], rest: '' })
  })
})
