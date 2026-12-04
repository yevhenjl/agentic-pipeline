import { Global, Module } from '@nestjs/common'
import { AlertsModule } from '../alerts/alerts.module'
import { StreamController } from './stream.controller'
import { StreamHub } from './stream-hub'

/** The stream hub is global: the alerts side publishes into it, the stream controller registers connections in it. */
@Global()
@Module({ imports: [AlertsModule], controllers: [StreamController], providers: [StreamHub], exports: [StreamHub] })
export class StreamModule {}
