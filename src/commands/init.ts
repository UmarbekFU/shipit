import * as fs from 'fs'
import * as path from 'path'
import { input, confirm } from '@inquirer/prompts'
import { writeConfig, type ShipitConfig } from '../core/config.js'
import { detectStack, generateDockerfile } from '../core/detector.js'
import { log } from '../ui/logger.js'

export async function initCommand(): Promise<void> {
  log.banner()

  const cwd = process.cwd()
  const configPath = path.join(cwd, 'shipit.yml')

  if (fs.existsSync(configPath)) {
    const overwrite = await confirm({
      message: 'shipit.yml already exists. Overwrite?',
      default: false,
    })
    if (!overwrite) {
      log.info('Aborted.')
      return
    }
  }

  console.log('  Answer a few questions to get started.\n')

  const app = await input({
    message: 'App name',
    default: path.basename(cwd).replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
    validate: (v) => /^[a-z0-9-]+$/.test(v) || 'Only lowercase letters, numbers, and hyphens',
  })

  const server = await input({
    message: 'Server (user@host or user@ip)',
    validate: (v) => v.includes('@') || 'Expected format: root@123.456.789.0',
  })

  const domain = await input({
    message: 'Domain name',
    default: `${app}.example.com`,
    validate: (v) => v.length > 0 || 'Domain is required',
  })

  const portStr = await input({
    message: 'Port your app listens on',
    default: '3000',
    validate: (v) => (!isNaN(Number(v)) && Number(v) > 0) || 'Must be a valid port number',
  })

  const healthCheck = await input({
    message: 'Health check path (optional, press enter to skip)',
    default: '',
  })

  const config: ShipitConfig = {
    app,
    server,
    domain,
    port: parseInt(portStr, 10),
    health_check: healthCheck || undefined,
    env: {},
  }

  writeConfig(config, cwd)
  log.blank()
  log.succeed(`Created shipit.yml`)

  // Detect or generate Dockerfile
  const detection = detectStack(cwd)

  if (detection.dockerfile) {
    log.info(`Found existing Dockerfile — using it.`)
  } else if (detection.stack !== 'unknown') {
    const generate = await confirm({
      message: `Detected ${detection.stack} app. Generate a Dockerfile?`,
      default: true,
    })

    if (generate) {
      const dockerfile = generateDockerfile(detection.stack, cwd)
      fs.writeFileSync(path.join(cwd, 'Dockerfile'), dockerfile, 'utf8')
      log.succeed(`Generated Dockerfile for ${detection.stack}`)
    }
  } else {
    log.warn(`Could not detect your stack. You'll need a Dockerfile before deploying.`)
  }

  log.blank()
  log.box([
    `App: ${app}`,
    `Server: ${server}`,
    `URL: https://${domain}`,
    ``,
    `Next: shipit deploy`,
  ])
  log.blank()
  log.info(`Tip: add secrets to shipit.yml under env:`)
  log.info(`     DATABASE_URL: postgres://...`)
  log.blank()
}
