import { SSHClient } from './ssh.js'
import { ShipitConfig } from './config.js'

// Blue gets the base port, green gets base+1
export const BLUE_PORT = 7001
export const GREEN_PORT = 7002

export type Slot = 'blue' | 'green'

export interface SlotInfo {
  container: string
  port: number
  image: string
  deployed_at: string
}

export interface DeployState {
  active: Slot
  blue?: SlotInfo
  green?: SlotInfo
}

function containerName(app: string, slot: Slot): string {
  return `${app}-${slot}`
}

function imageTag(app: string, sha: string): string {
  return `${app}:${sha}`
}

/** Read deployment state from server */
export async function readState(ssh: SSHClient, app: string): Promise<DeployState | null> {
  const statePath = `/opt/shipit/${app}/state.json`
  const exists = await ssh.fileExists(statePath)
  if (!exists) return null

  try {
    const raw = await ssh.readFile(statePath)
    return JSON.parse(raw) as DeployState
  } catch {
    return null
  }
}

/** Write deployment state to server */
export async function writeState(ssh: SSHClient, app: string, state: DeployState): Promise<void> {
  const statePath = `/opt/shipit/${app}/state.json`
  await ssh.writeFile(statePath, JSON.stringify(state, null, 2))
}

/** Build Docker image on the remote server */
export async function buildImage(
  ssh: SSHClient,
  config: ShipitConfig,
  buildDir: string,
  sha: string
): Promise<string> {
  const tag = imageTag(config.app, sha)
  const dockerfilePath = config.build?.dockerfile ?? 'Dockerfile'

  // Build args
  const buildArgStr = config.build?.args
    ? Object.entries(config.build.args).map(([k, v]) => `--build-arg ${k}=${v}`).join(' ')
    : ''

  const code = await ssh.execStream(
    `cd ${buildDir} && docker build -t ${tag} -f ${dockerfilePath} ${buildArgStr} .`
  )

  if (code !== 0) {
    throw new Error(`Docker build failed (exit ${code})`)
  }

  return tag
}

/** Start a container in the inactive slot */
export async function startContainer(
  ssh: SSHClient,
  config: ShipitConfig,
  slot: Slot,
  imageTag: string
): Promise<void> {
  const name = containerName(config.app, slot)
  const hostPort = slot === 'blue' ? BLUE_PORT : GREEN_PORT

  // Build -e flags for env vars
  const envStr = config.env
    ? Object.entries(config.env).map(([k, v]) => `-e ${k}="${v}"`).join(' ')
    : ''

  // Stop + remove if already exists
  await ssh.exec(`docker rm -f ${name} 2>/dev/null || true`)

  await ssh.execOrThrow(
    `docker run -d --name ${name} --restart=unless-stopped ` +
    `-p 127.0.0.1:${hostPort}:${config.port} ` +
    `${envStr} ` +
    `${imageTag}`
  )
}

/** Stop and remove a container slot */
export async function stopContainer(ssh: SSHClient, app: string, slot: Slot): Promise<void> {
  const name = containerName(app, slot)
  await ssh.exec(`docker rm -f ${name} 2>/dev/null || true`)
}

/** Check if a container is running */
export async function isContainerRunning(ssh: SSHClient, app: string, slot: Slot): Promise<boolean> {
  const name = containerName(app, slot)
  const result = await ssh.exec(`docker inspect -f '{{.State.Running}}' ${name} 2>/dev/null`)
  return result.stdout.trim() === 'true'
}

/** Get the inactive slot given the current active slot */
export function inactiveSlot(active: Slot): Slot {
  return active === 'blue' ? 'green' : 'blue'
}

/** Port for a slot */
export function portForSlot(slot: Slot): number {
  return slot === 'blue' ? BLUE_PORT : GREEN_PORT
}

/** Remove old images to save disk space (keep last 3) */
export async function pruneImages(ssh: SSHClient, app: string): Promise<void> {
  // List all images for this app sorted by creation time, keep newest 3
  await ssh.exec(
    `docker images ${app} --format '{{.ID}}' | tail -n +4 | xargs -r docker rmi -f 2>/dev/null || true`
  )
}

/** Get logs from the active container */
export async function getLogs(
  ssh: SSHClient,
  app: string,
  slot: Slot,
  lines: number
): Promise<string> {
  const name = containerName(app, slot)
  const result = await ssh.exec(`docker logs --tail ${lines} ${name} 2>&1`)
  return result.stdout
}

/** Stream logs (returns command to run in streaming mode) */
export function getLogsCommand(app: string, slot: Slot): string {
  return `docker logs -f --tail 50 ${app}-${slot}`
}
