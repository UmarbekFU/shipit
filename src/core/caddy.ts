import { SSHClient } from './ssh.js'

const CADDYFILE_PATH = '/etc/caddy/Caddyfile'

/**
 * Generate a Caddyfile that reverse-proxies to the given upstream port.
 * Caddy handles SSL termination + ACME automatically.
 */
export function buildCaddyfile(domain: string, upstreamPort: number): string {
  return `${domain} {
    reverse_proxy localhost:${upstreamPort}

    log {
        output file /var/log/caddy/${domain}.log
        format json
    }

    encode gzip
}
`
}

export async function deployCaddyConfig(
  ssh: SSHClient,
  domain: string,
  upstreamPort: number
): Promise<void> {
  const config = buildCaddyfile(domain, upstreamPort)

  // Ensure log dir exists
  await ssh.exec(`mkdir -p /var/log/caddy`)

  await ssh.writeFile(CADDYFILE_PATH, config)
  await reloadCaddy(ssh)
}

export async function reloadCaddy(ssh: SSHClient): Promise<void> {
  // `caddy reload` is zero-downtime — graceful config swap
  const result = await ssh.exec(`caddy reload --config ${CADDYFILE_PATH} 2>&1`)
  if (result.code !== 0) {
    throw new Error(`Caddy reload failed:\n${result.stdout || result.stderr}`)
  }
}

export async function validateCaddyConfig(ssh: SSHClient): Promise<void> {
  const result = await ssh.exec(`caddy validate --config ${CADDYFILE_PATH} 2>&1`)
  if (result.code !== 0) {
    throw new Error(`Invalid Caddy config:\n${result.stdout || result.stderr}`)
  }
}
