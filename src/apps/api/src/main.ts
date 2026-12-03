import { bootstrap } from './bootstrap'
import { ConfigError, loadConfig } from './config'

try {
  const config = loadConfig(process.env)
  const { address } = await bootstrap(config)
  console.log(`alerts api listening on http://${address.host}:${address.port} (price mode: ${config.priceMode})`)
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`Invalid configuration: ${error.message}`)
  } else {
    console.error(error)
  }
  process.exit(1)
}
