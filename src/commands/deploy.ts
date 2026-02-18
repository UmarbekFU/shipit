import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'
import archiver from 'archiver'
import { loadConfig } from '../core/config.js'
import { SSHClient } from '../core/ssh.js'
import { bootstrapServer } from '../core/bootstrap.js'
import { deployCaddyConfig } from '../core/caddy.js'
import { waitForHealth } from '../core/health.js'
import { detectStack, generateDockerfile } from '../core/detector.js'
import {
  buildImage,
  startContainer,
  stopContainer,
  readState,
  writeState,
  inactiveSlot,
  portForSlot,
  pruneImages,
  type DeployState,
  type Slot,
} from '../core/docker.js'
import { log } from '../ui/logger.js'

export interface DeployOptions {
  env?: string
  skipBuild?: boolean
}

export async function deployCommand(options: DeployOptions = {}): Promise<void> {
  log.banner()

  // ── 1. Load config ────────────────────────────────────────────────────────
  log.step('Loading config')
  let config
  try {
    config = loadConfig()
  } catch (err: unknown) {
    log.fail()
    log.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
  log.succeed(`${config.app} → ${config.domain}`)

  // ── 2. Check Dockerfile exists ────────────────────────────────────────────
  const cwd = process.cwd()
  if (!fs.existsSync(path.join(cwd, 'Dockerfile'))) {
    const detection = detectStack(cwd)
    if (detection.stack === 'unknown') {
      log.error('No Dockerfile found and could not detect stack.')
      log.info('Run: shipit init  — to generate one.')
      process.exit(1)
    }
    log.info(`No Dockerfile found — generating for ${detection.stack}`)
    const dockerfile = generateDockerfile(detection.stack, cwd)
    fs.writeFileSync(path.join(cwd, 'Dockerfile'), dockerfile, 'utf8')
    log.succeed(`Generated Dockerfile`)
  }

  // ── 3. Connect to server ──────────────────────────────────────────────────
  log.step(`Connecting to ${config.server}`)
  const ssh = new SSHClient(config.server)
  try {
    await ssh.connect()
  } catch (err: unknown) {
    log.fail()
    log.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
  log.succeed(`Connected`)

  try {
    // ── 4. Bootstrap server ───────────────────────────────────────────────
    log.step('Checking server setup')
    await bootstrapServer(ssh, config)
    log.succeed('Server ready')

    // ── 5. Upload code ────────────────────────────────────────────────────
    log.step('Uploading code')
    const sha = await getCurrentSha(cwd)
    const buildDir = `/opt/shipit/${config.app}/releases/${sha}`

    await ssh.exec(`mkdir -p ${buildDir}`)
    const tarPath = await createArchive(cwd)

    log.substep(`Uploading ${(fs.statSync(tarPath).size / 1024 / 1024).toFixed(1)} MB...`)
    await ssh.uploadFile(tarPath, `${buildDir}/app.tar.gz`)
    fs.unlinkSync(tarPath)

    await ssh.execOrThrow(`cd ${buildDir} && tar -xzf app.tar.gz && rm app.tar.gz`)
    log.succeed('Code uploaded')

    // ── 6. Build image ────────────────────────────────────────────────────
    let imageTag: string
    if (options.skipBuild) {
      log.info('Skipping build (--skip-build)')
      imageTag = `${config.app}:${sha}`
    } else {
      log.step(`Building image`)
      log.blank()
      imageTag = await buildImage(ssh, config, buildDir, sha)
      log.blank()
      log.succeed(`Built ${imageTag}`)
    }

    // ── 7. Zero-downtime deploy ───────────────────────────────────────────
    const currentState = await readState(ssh, config.app)
    const targetSlot: Slot = currentState ? inactiveSlot(currentState.active) : 'blue'
    const targetPort = portForSlot(targetSlot)

    log.step(`Deploying to ${targetSlot} slot (port ${targetPort})`)

    await startContainer(ssh, config, targetSlot, imageTag)

    // Health check
    log.substep('Waiting for health check...')
    await waitForHealth(ssh, targetPort, {
      path: config.health_check ?? '/',
      maxAttempts: 30,
      interval: 2000,
    })
    log.succeed(`Container healthy`)

    // ── 8. Swap Caddy upstream ─────────────────────────────────────────────
    log.step('Updating routing (zero downtime)')
    await deployCaddyConfig(ssh, config.domain, targetPort)
    log.succeed('Traffic switched')

    // ── 9. Stop old container ──────────────────────────────────────────────
    if (currentState) {
      const oldSlot = currentState.active
      log.step(`Stopping old container (${oldSlot})`)
      await stopContainer(ssh, config.app, oldSlot)
      log.succeed('Old container stopped')
    }

    // ── 10. Save state + cleanup ───────────────────────────────────────────
    const newState: DeployState = {
      active: targetSlot,
      [targetSlot]: {
        container: `${config.app}-${targetSlot}`,
        port: targetPort,
        image: imageTag,
        deployed_at: new Date().toISOString(),
      },
      // Carry over old slot info (for rollback)
      ...(currentState && {
        [currentState.active]: currentState[currentState.active],
      }),
    }
    await writeState(ssh, config.app, newState)

    // Prune old images
    await pruneImages(ssh, config.app)

    // ── Done ───────────────────────────────────────────────────────────────
    log.blank()
    log.success(`Deployed successfully!`)
    log.blank()
    log.box([
      `URL:    https://${config.domain}`,
      `Slot:   ${targetSlot}`,
      `Image:  ${imageTag}`,
      ``,
      `shipit logs    — view logs`,
      `shipit status  — check status`,
      `shipit rollback — undo this deploy`,
    ])
    log.blank()
  } finally {
    ssh.disconnect()
  }
}

/** Get a short SHA for the current state (git sha or hash of files) */
async function getCurrentSha(cwd: string): Promise<string> {
  try {
    const { execSync } = await import('child_process')
    const sha = execSync('git rev-parse --short HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
    if (sha) return sha
  } catch {}

  // Fallback: hash of Dockerfile + package.json/requirements.txt etc.
  const hash = crypto.createHash('sha1')
  hash.update(Date.now().toString())
  return hash.digest('hex').slice(0, 7)
}

/** Create a .tar.gz of the project, respecting .gitignore/.dockerignore */
async function createArchive(cwd: string): Promise<string> {
  const tmpPath = path.join(os.tmpdir(), `shipit_${Date.now()}.tar.gz`)

  const ignorePatterns = getIgnorePatterns(cwd)

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(tmpPath)
    const archive = archiver('tar', { gzip: true })

    output.on('close', () => resolve(tmpPath))
    archive.on('error', reject)
    archive.pipe(output)

    archive.glob('**/*', {
      cwd,
      dot: true,
      ignore: [
        ...ignorePatterns,
        'node_modules/**',
        '.git/**',
        'dist/**',
        '__pycache__/**',
        '*.pyc',
        '.env',
        '.env.local',
        '.env.*.local',
        'tmp/**',
        '.DS_Store',
      ],
    })

    archive.finalize()
  })
}

function getIgnorePatterns(cwd: string): string[] {
  const patterns: string[] = []

  for (const ignoreFile of ['.dockerignore', '.gitignore', '.shipitignore']) {
    const p = path.join(cwd, ignoreFile)
    if (fs.existsSync(p)) {
      const lines = fs.readFileSync(p, 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
      patterns.push(...lines)
      break // prefer .dockerignore > .gitignore
    }
  }

  return patterns
}
