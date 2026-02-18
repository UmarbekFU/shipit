import { loadConfig } from '../core/config.js'
import { SSHClient } from '../core/ssh.js'
import { readState, getLogs, getLogsCommand } from '../core/docker.js'
import { log } from '../ui/logger.js'

export interface LogsOptions {
  follow?: boolean
  lines?: string
}

export async function logsCommand(options: LogsOptions = {}): Promise<void> {
  let config
  try {
    config = loadConfig()
  } catch (err: unknown) {
    log.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
  const ssh = new SSHClient(config.server)

  try {
    await ssh.connect()

    const state = await readState(ssh, config.app)
    if (!state) {
      log.error(`No deployment found for "${config.app}". Run shipit deploy first.`)
      process.exit(1)
    }

    const slot = state.active
    const lines = parseInt(options.lines ?? '100', 10)

    if (options.follow) {
      log.info(`Following logs for ${config.app} (${slot}) — Ctrl+C to stop\n`)
      const cmd = getLogsCommand(config.app, slot)
      await ssh.execStream(cmd)
    } else {
      const output = await getLogs(ssh, config.app, slot, lines)
      if (output) {
        process.stdout.write(output + '\n')
      } else {
        log.info('No logs yet.')
      }
    }
  } finally {
    ssh.disconnect()
  }
}
