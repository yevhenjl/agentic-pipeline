import { describe, expect, test } from 'bun:test'
import { loadConfig } from './config'

describe('loadConfig: ALERTS_PRICE_MODE', () => {
  test('defaults to random', () => {
    expect(loadConfig({}).priceMode).toBe('random')
  })

  test.each(['random', 'manual'])('accepts %s', (mode) => {
    expect(loadConfig({ ALERTS_PRICE_MODE: mode }).priceMode).toBe(mode)
  })

  test.each(['Manual', 'RANDOM', '', 'test', ' manual', 'manual '])('rejects %p with an error naming the variable', (mode) => {
    expect(() => loadConfig({ ALERTS_PRICE_MODE: mode })).toThrow(/ALERTS_PRICE_MODE/)
  })
})

describe('loadConfig: ALERTS_API_PORT', () => {
  test('defaults to 4000', () => {
    expect(loadConfig({}).port).toBe(4000)
  })

  test.each([
    ['4000', 4000],
    ['1', 1],
    ['65535', 65535],
    ['8080', 8080],
  ])('accepts %s', (text, port) => {
    expect(loadConfig({ ALERTS_API_PORT: text }).port).toBe(port)
  })

  test.each(['', 'abc', '0', '-1', '65536', '4000.5', '04000', ' 4000', '4e3', '99999999'])(
    'rejects %p with an error naming the variable',
    (port) => {
      expect(() => loadConfig({ ALERTS_API_PORT: port })).toThrow(/ALERTS_API_PORT/)
    },
  )
})
