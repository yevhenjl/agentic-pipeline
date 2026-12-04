import type { NestExpressApplication } from '@nestjs/platform-express'
import { buildApp } from './build-app'
import { boundAddress, type BoundAddress } from './common/address'
import { LOOPBACK_HOST, type Config } from './config'
import type { AppDeps } from './common/deps'

export interface RunningApp {
  readonly app: NestExpressApplication
  readonly address: BoundAddress
}

/** Starts the service on the loopback interface only (FR-001) with shutdown hooks enabled (FR-034). */
export async function bootstrap(config: Config, deps: Partial<AppDeps> = {}): Promise<RunningApp> {
  const app = await buildApp(deps, { priceMode: config.priceMode })
  app.enableShutdownHooks()
  await app.listen(config.port, LOOPBACK_HOST)
  return { app, address: boundAddress(app.getHttpServer()) }
}
