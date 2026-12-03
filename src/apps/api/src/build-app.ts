import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Type } from '@nestjs/common'
import { AppModule } from './app.module'
import { defaultDeps, type AppDeps } from './common/deps'

/** Feature modules. Ticket 02 adds `AlertsModule`, ticket 03 adds `PricesModule`. */
const MODULES: Type<unknown>[] = []

export interface BuildAppOptions {
  /** Extra modules, for tests (a test-only route). */
  readonly extraModules?: readonly Type<unknown>[]
  /** `false` silences Nest's logger. */
  readonly logger?: false
}

// Naive stub: default body parser, no error filter. Replaced in the next commit.
export async function buildApp(deps: Partial<AppDeps> = {}, options: BuildAppOptions = {}): Promise<NestExpressApplication> {
  const modules = [...MODULES, ...(options.extraModules ?? [])]
  return NestFactory.create<NestExpressApplication>(AppModule.register({ ...defaultDeps(), ...deps }, modules), {
    logger: options.logger ?? ['error'],
  })
}
