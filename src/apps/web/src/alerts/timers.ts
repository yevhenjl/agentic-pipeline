/** Timers the page takes from the outside so tests can drive them (R10, FR-039). */
export type Timers = {
  setTimeout(callback: () => void, ms: number): number
  clearTimeout(handle: number): void
}
