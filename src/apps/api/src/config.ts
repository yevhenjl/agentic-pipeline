// Stub: replaced by the real loader in the next commit.

export type PriceMode = 'random' | 'manual'

export interface Config {
  readonly priceMode: PriceMode
  readonly port: number
}

export function loadConfig(_env: Readonly<Record<string, string | undefined>>): Config {
  return { priceMode: 'random', port: 4000 }
}
