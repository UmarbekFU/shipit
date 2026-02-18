import * as http from 'http'
import * as https from 'https'
import { SSHClient } from './ssh.js'

interface HealthOptions {
  path?: string
  timeout?: number      // ms per attempt, default 5000
  interval?: number     // ms between attempts, default 2000
  maxAttempts?: number  // default 30 (60s total)
}

/** Poll health check over SSH (curl inside the container's network) */
export async function waitForHealth(
  ssh: SSHClient,
  port: number,
  options: HealthOptions = {}
): Promise<void> {
  const {
    path = '/',
    timeout = 5000,
    interval = 2000,
    maxAttempts = 30,
  } = options

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await ssh.exec(
        `curl -sf --max-time ${Math.floor(timeout / 1000)} http://localhost:${port}${path} -o /dev/null -w "%{http_code}"`
      )

      const statusCode = parseInt(result.stdout, 10)

      if (statusCode >= 200 && statusCode < 400) {
        return // healthy
      }
    } catch {
      // connection refused or curl not available yet
    }

    if (attempt < maxAttempts) {
      await sleep(interval)
    }
  }

  throw new Error(
    `Health check failed after ${maxAttempts} attempts.\n` +
    `Checked: http://localhost:${port}${path}\n\n` +
    `Run "shipit logs" to see what went wrong.`
  )
}

/** Simple HTTP health check from local machine (for status command) */
export async function checkHttp(url: string, timeoutMs = 5000): Promise<number | null> {
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : http
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      resolve(res.statusCode ?? null)
      res.resume()
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
