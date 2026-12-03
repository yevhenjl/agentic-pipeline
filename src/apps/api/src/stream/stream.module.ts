import { Global, Module } from '@nestjs/common'
import { StreamHub } from './stream-hub'

/** The stream hub is global: the alerts side publishes into it, the stream controller registers connections in it. */
@Global()
@Module({ providers: [StreamHub], exports: [StreamHub] })
export class StreamModule {}
