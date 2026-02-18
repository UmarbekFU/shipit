import { confirm } from '@inquirer/prompts'
import { loadConfig } from '../core/config.js'
import { SSHClient } from '../core/ssh.js'
import { deployCaddyConfig } from '../core/caddy.js'
import { waitForHealth } from '../core/health.js'
import {
  readState,
  writeState,
  startContainer,
  stopContainer,
  isContainerRunning,
  portForSlot,
  type DeployState,
  type Slot,
} from '../core/docker.js'
import { log } from '../ui/logger.js'

export async function rollbackCommand(): Promise<void> {
  log.banner()

  const config = loadConfig()
  const ssh = new SSHClient(config.server)

  try {
    await ssh.connect()

    const state = await readState(ssh, config.app)
    if (!state) {
      log.error(`No deployment found for "${config.app}".`)
      process.exit(1)
    }

    const prevSlot: Slot = state.active === 'blue' ? 'green' : 'blue'
    const prevInfo = state[prevSlot]

    if (!prevInfo) {
      log.error('No previous deployment to roll back to.')
      log.info('This is the first deployment — nothing to roll back.')
      process.exit(1)
    }

    log.blank()
    log.info(`Current: ${state.active} · ${state[state.active]?.image}`)
    log.info(`Rollback target: ${prevSlot} · ${prevInfo.image} · deployed ${prevInfo.deployed_at}`)
    log.blank()

    const ok = await confirm({
      message: `Roll back to ${prevSlot} (${prevInfo.image})?`,
      default: true,
    })

    if (!ok) {
      log.info('Aborted.')
      return
    }

    const prevPort = portForSlot(prevSlot)

    // Check if the previous container is still running
    const prevRunning = await isContainerRunning(ssh, config.app, prevSlot)

    if (!prevRunning) {
      // Previous container was stopped — restart it from the saved image
      log.step(`Restarting ${prevSlot} container`)
      await startContainer(ssh, config, prevSlot, prevInfo.image)
      log.succeed('Container started')
    }

    // Health check
    log.step('Verifying rollback target is healthy')
    await waitForHealth(ssh, prevPort, {
      path: config.health_check ?? '/',
      maxAttempts: 15,
    })
    log.succeed('Healthy')

    // Swap Caddy to point at previous slot
    log.step('Updating routing')
    await deployCaddyConfig(ssh, config.domain, prevPort)
    log.succeed('Traffic switched to previous version')

    // Stop current slot
    log.step(`Stopping current container (${state.active})`)
    await stopContainer(ssh, config.app, state.active)
    log.succeed('Stopped')

    // Update state
    const newState: DeployState = {
      ...state,
      active: prevSlot,
    }
    await writeState(ssh, config.app, newState)

    log.blank()
    log.success(`Rolled back to ${prevSlot} (${prevInfo.image})`)
    log.blank()
    log.info(`https://${config.domain} now serves the previous version.`)
    log.blank()
  } finally {
    ssh.disconnect()
  }
}
