import { systemClock, systemScheduler, type Clock, type Scheduler } from './clock'

/** Everything non-deterministic the service depends on (R13). Tests replace any of it. */
export interface AppDeps {
  readonly clock: Clock
  /** Alert ids: UUID v4 strings. */
  readonly newId: () => string
  /** Uniform random number in [0, 1). */
  readonly random: () => number
  readonly scheduler: Scheduler
}

/** Injection token of the `AppDeps` object. */
export const APP_DEPS = Symbol('APP_DEPS')

export function defaultDeps(): AppDeps {
  return {
    clock: systemClock,
    newId: () => crypto.randomUUID(),
    random: () => Math.random(),
    scheduler: systemScheduler,
  }
}
