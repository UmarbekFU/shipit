import { SSHClient } from './ssh.js'
import { ShipitConfig } from './config.js'
import { log } from '../ui/logger.js'

/**
 * Ensure the server has everything shipit needs:
 * - Docker
 * - Caddy
 * - Required directories
 * - UFW firewall rules (80 + 443 open)
 *
 * This is idempotent — safe to run on every deploy.
 */
export async function bootstrapServer(ssh: SSHClient, config: ShipitConfig): Promise<void> {
  await ensureDocker(ssh)
  await ensureCaddy(ssh)
  await ensureDirectories(ssh, config.app)
  await ensureFirewall(ssh)
}

async function ensureDocker(ssh: SSHClient): Promise<void> {
  const result = await ssh.exec('docker --version 2>/dev/null')
  if (result.code === 0) return

  log.substep('Installing Docker...')

  // Use official install script (works on Ubuntu/Debian)
  const code = await ssh.execStream(
    'curl -fsSL https://get.docker.com | sh'
  )

  if (code !== 0) {
    throw new Error('Failed to install Docker. Install it manually and try again.')
  }

  // Enable + start
  await ssh.exec('systemctl enable --now docker')
}

async function ensureCaddy(ssh: SSHClient): Promise<void> {
  const result = await ssh.exec('caddy version 2>/dev/null')
  if (result.code === 0) return

  log.substep('Installing Caddy...')

  // Detect distro
  const osResult = await ssh.exec('cat /etc/os-release | grep "^ID=" | cut -d= -f2 | tr -d \'"\'')
  const distro = osResult.stdout.toLowerCase()

  let installCmd: string

  if (distro.includes('ubuntu') || distro.includes('debian')) {
    installCmd = [
      'apt-get update -qq',
      'apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl',
      'curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg',
      'curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | tee /etc/apt/sources.list.d/caddy-stable.list',
      'apt-get update -qq',
      'apt-get install -y caddy',
      'systemctl enable --now caddy',
    ].join(' && ')
  } else if (distro.includes('fedora') || distro.includes('centos') || distro.includes('rhel')) {
    installCmd = [
      'dnf install -y \'dnf-command(copr)\'',
      'dnf copr enable -y @caddy/caddy',
      'dnf install -y caddy',
      'systemctl enable --now caddy',
    ].join(' && ')
  } else {
    throw new Error(
      `Unsupported distro: ${distro}\n` +
      'Please install Caddy manually: https://caddyserver.com/docs/install\n' +
      'Then run shipit deploy again.'
    )
  }

  const code = await ssh.execStream(installCmd)
  if (code !== 0) {
    throw new Error('Failed to install Caddy. Install it manually and try again.')
  }
}

async function ensureDirectories(ssh: SSHClient, app: string): Promise<void> {
  await ssh.exec(`mkdir -p /opt/shipit/${app}/releases`)
  await ssh.exec(`mkdir -p /var/log/caddy`)
}

async function ensureFirewall(ssh: SSHClient): Promise<void> {
  // Check if ufw is available
  const result = await ssh.exec('which ufw 2>/dev/null')
  if (result.code !== 0) return

  // Allow HTTP, HTTPS, SSH
  await ssh.exec('ufw allow 22/tcp 2>/dev/null || true')
  await ssh.exec('ufw allow 80/tcp 2>/dev/null || true')
  await ssh.exec('ufw allow 443/tcp 2>/dev/null || true')

  // Enable ufw if not already (non-interactive)
  await ssh.exec('ufw --force enable 2>/dev/null || true')
}

/** Check if this is the first deploy for this app */
export async function isFirstDeploy(ssh: SSHClient, app: string): Promise<boolean> {
  const result = await ssh.exec(`test -f /opt/shipit/${app}/state.json && echo yes || echo no`)
  return result.stdout.trim() === 'no'
}
