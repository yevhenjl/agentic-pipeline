// Configuration from the environment (FR-029, D22, R4). Invalid values stop startup with an error naming the variable.

export type PriceMode = 'random' | 'manual'

export interface Config {
  readonly priceMode: PriceMode
  readonly port: number
}

export const LOOPBACK_HOST = '127.0.0.1'

const DEFAULT_PORT = 4000
const PORT_PATTERN = /^[1-9][0-9]{0,4}$/

export class ConfigError extends Error {
  constructor(readonly variable: string, message: string) {
    super(`${variable}: ${message}`)
    this.name = 'ConfigError'
  }
}

function loadPriceMode(value: string | undefined): PriceMode {
  if (value === undefined) return 'random'
  if (value === 'random' || value === 'manual') return value
  throw new ConfigError('ALERTS_PRICE_MODE', `must be exactly "random" or "manual", got ${JSON.stringify(value)}`)
}

function loadPort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_PORT
  const port = PORT_PATTERN.test(value) ? Number(value) : 0
  if (port < 1 || port > 65535) {
    throw new ConfigError('ALERTS_API_PORT', `must be an integer from 1 to 65535, got ${JSON.stringify(value)}`)
  }
  return port
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  return { priceMode: loadPriceMode(env['ALERTS_PRICE_MODE']), port: loadPort(env['ALERTS_API_PORT']) }
}
