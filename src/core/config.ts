import * as fs from 'fs'
import * as path from 'path'
import * as yaml from 'js-yaml'

export interface ShipitConfig {
  app: string
  server: string           // user@host
  domain: string
  port: number             // port your app listens on inside the container
  health_check?: string    // path to hit, e.g. /health
  build?: {
    dockerfile?: string    // path to Dockerfile, default ./Dockerfile
    args?: Record<string, string>
  }
  env?: Record<string, string>
}

const CONFIG_FILE = 'shipit.yml'

export function loadConfig(cwd = process.cwd()): ShipitConfig {
  const configPath = path.join(cwd, CONFIG_FILE)

  if (!fs.existsSync(configPath)) {
    throw new Error(
      `No shipit.yml found in ${cwd}\nRun ${chalk_bold('shipit init')} to get started.`
    )
  }

  const raw = fs.readFileSync(configPath, 'utf8')
  const config = yaml.load(raw) as Partial<ShipitConfig>

  if (!config.app) throw new Error('shipit.yml: missing required field "app"')
  if (!config.server) throw new Error('shipit.yml: missing required field "server"')
  if (!config.domain) throw new Error('shipit.yml: missing required field "domain"')

  return {
    app: config.app,
    server: config.server,
    domain: config.domain,
    port: config.port ?? 3000,
    health_check: config.health_check,
    build: config.build,
    env: config.env ?? {},
  }
}

function chalk_bold(s: string): string {
  return `\x1b[1m${s}\x1b[0m`
}

export function writeConfig(config: ShipitConfig, cwd = process.cwd()) {
  const configPath = path.join(cwd, CONFIG_FILE)
  const out: Record<string, unknown> = {
    app: config.app,
    server: config.server,
    domain: config.domain,
  }
  if (config.port !== 3000) out.port = config.port
  if (config.health_check) out.health_check = config.health_check
  if (config.env && Object.keys(config.env).length > 0) out.env = config.env

  const content = yaml.dump(out, { lineWidth: 80 })
  fs.writeFileSync(configPath, content, 'utf8')
}

export function parseServerString(server: string): { user: string; host: string } {
  const [user, host] = server.split('@')
  if (!user || !host) {
    throw new Error(`Invalid server format: "${server}". Expected user@host`)
  }
  return { user, host }
}
