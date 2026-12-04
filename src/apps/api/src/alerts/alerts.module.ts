import { Module } from '@nestjs/common'
import { APP_DEPS, type AppDeps } from '../common/deps'
import { newEpoch } from '../common/ids'
import { AlertTriggers } from './alert-triggers'
import { AlertsController } from './alerts.controller'
import { AlertsService } from './alerts.service'
import { UserStates } from './user-states'

@Module({
  controllers: [AlertsController],
  providers: [
    {
      provide: UserStates,
      inject: [APP_DEPS],
      useFactory: (deps: AppDeps) => new UserStates(deps.clock, deps.newId, newEpoch(deps.random)),
    },
    AlertsService,
    AlertTriggers,
  ],
  exports: [UserStates, AlertsService],
})
export class AlertsModule {}
