import { Module, type DynamicModule, type Type } from '@nestjs/common'
import { APP_DEPS, type AppDeps } from './common/deps'

@Module({})
export class AppModule {
  /** Makes the dependency object injectable everywhere (`@Inject(APP_DEPS)`) and imports the feature modules. */
  static register(deps: AppDeps, modules: readonly (Type<unknown> | DynamicModule)[]): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [...modules],
      providers: [{ provide: APP_DEPS, useValue: deps }],
      exports: [APP_DEPS],
    }
  }
}
