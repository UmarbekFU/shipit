import chalk from 'chalk'
import { loadConfig } from '../core/config.js'
import { SSHClient } from '../core/ssh.js'
import { readState, isContainerRunning } from '../core/docker.js'
import { checkHttp } from '../core/health.js'
import { log } from '../ui/logger.js'

export async function statusCommand(): Promise<void> {
  let config
  try {
    config = loadConfig()
  } catch (err: unknown) {
    log.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }

  console.log()
  console.log(chalk.bold(`  ${config.app}`))
  console.log(chalk.dim(`  ${config.server} · https://${config.domain}`))
  console.log()

  const ssh = new SSHClient(config.server)

  try {
    await ssh.connect()

    const state = await readState(ssh, config.app)

    if (!state) {
      log.warn(`Not deployed yet. Run: shipit deploy`)
      return
    }

    // Check active container
    const activeRunning = await isContainerRunning(ssh, config.app, state.active)
    const activeInfo = state[state.active]

    // Check HTTP
    const httpStatus = await checkHttp(`https://${config.domain}`, 5000)

    // Display
    const statusIcon = activeRunning ? chalk.green('●') : chalk.red('●')
    const httpIcon = httpStatus && httpStatus < 400 ? chalk.green('●') : chalk.red('●')

    console.log(`  ${statusIcon} Container   ${chalk.bold(config.app + '-' + state.active)}`)
    console.log(`     Slot:      ${state.active}`)
    console.log(`     Image:     ${activeInfo?.image ?? 'unknown'}`)
    console.log(`     Deployed:  ${formatTime(activeInfo?.deployed_at)}`)
    console.log()
    console.log(`  ${httpIcon} HTTP         ${httpStatus ? chalk.bold(String(httpStatus)) : chalk.dim('unreachable')}`)
    console.log(`     URL:       https://${config.domain}`)
    console.log()

    // Previous slot info (for rollback awareness)
    const prevSlot = state.active === 'blue' ? 'green' : 'blue'
    const prevInfo = state[prevSlot]
    if (prevInfo) {
      console.log(chalk.dim(`  Previous: ${prevSlot} · ${prevInfo.image} · deployed ${formatTime(prevInfo.deployed_at)}`))
      console.log(chalk.dim(`  Run "shipit rollback" to revert.`))
      console.log()
    }
  } finally {
    ssh.disconnect()
  }
}

function formatTime(iso?: string): string {
  if (!iso) return 'unknown'
  const d = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMins = Math.floor(diffMs / 60000)

  if (diffMins < 1) return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`
  return `${Math.floor(diffMins / 1440)}d ago`
}
