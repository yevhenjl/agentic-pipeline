import type { NestExpressApplication } from '@nestjs/platform-express'
import { buildApp } from './build-app'
import type { Config } from './config'
import type { AppDeps } from './common/deps'

export interface RunningApp {
  readonly app: NestExpressApplication
  readonly address: { readonly host: string; readonly port: number }
}

// Naive stub: listens on every interface. Replaced in the next commit.
export async function bootstrap(config: Config, deps: Partial<AppDeps> = {}): Promise<RunningApp> {
  const app = await buildApp(deps)
  await app.listen(config.port)
  const address = app.getHttpServer().address() as { address: string; port: number }
  return { app, address: { host: address.address, port: address.port } }
}
