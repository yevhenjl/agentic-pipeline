import type { NestApplicationOptions, Type } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AlertsModule } from './alerts/alerts.module'
import { AppModule } from './app.module'
import { defaultDeps, type AppDeps } from './common/deps'
import { ErrorFilter } from './common/error.filter'
import type { PriceMode } from './config'
import { PricesModule } from './prices/prices.module'
import { StreamModule } from './stream/stream.module'

/** Feature modules. Ticket 02 adds `AlertsModule`, ticket 03 adds `PricesModule`. */
const MODULES: Type<unknown>[] = [AlertsModule, StreamModule]

export interface BuildAppOptions {
  /** `random` (default): generated ticks, no test endpoint. `manual`: no generated ticks, `POST /__test/ticks` exists. */
  readonly priceMode?: PriceMode
  /** Extra modules, for tests (a test-only route). */
  readonly extraModules?: readonly Type<unknown>[]
  /** `false` silences Nest's logger. */
  readonly logger?: false
}

/**
 * Builds the Nest application with injected dependencies (clock, ids, random, scheduler).
 * The built-in body parser is off: bodies are read inside the request pipeline so that
 * 401/429 come before 413/422 (R6, FR-019). It does not listen; `bootstrap` does.
 */
export async function buildApp(deps: Partial<AppDeps> = {}, options: BuildAppOptions = {}): Promise<NestExpressApplication> {
  const modules = [...MODULES, PricesModule.register(options.priceMode ?? 'random'), ...(options.extraModules ?? [])]
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- Nest declares its option bag as a class but takes plain objects
  const nestOptions: NestApplicationOptions = {
    bodyParser: false,
    logger: options.logger ?? ['error', 'warn', 'log'],
  }
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register({ ...defaultDeps(), ...deps }, modules),
    nestOptions,
  )
  app.useGlobalFilters(new ErrorFilter())
  return app
}
