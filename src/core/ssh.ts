import { NodeSSH } from 'node-ssh'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { parseServerString } from './config.js'

export interface ExecResult {
  stdout: string
  stderr: string
  code: number
}

export class SSHClient {
  private ssh: NodeSSH
  readonly user: string
  readonly host: string

  constructor(serverString: string) {
    this.ssh = new NodeSSH()
    const { user, host } = parseServerString(serverString)
    this.user = user
    this.host = host
  }

  async connect(): Promise<void> {
    // Try common key paths
    const keyPaths = [
      path.join(os.homedir(), '.ssh', 'id_ed25519'),
      path.join(os.homedir(), '.ssh', 'id_rsa'),
      path.join(os.homedir(), '.ssh', 'id_ecdsa'),
    ]

    const privateKeyPath = keyPaths.find((p) => fs.existsSync(p))

    try {
      await this.ssh.connect({
        host: this.host,
        username: this.user,
        privateKeyPath,
        // Falls back to SSH agent if privateKeyPath is undefined
        agentForward: true,
        agent: process.env['SSH_AUTH_SOCK'],
        readyTimeout: 15000,
      })
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`Failed to connect to ${this.user}@${this.host}: ${msg}\n\nMake sure:\n  • SSH key is set up (ssh-keygen)\n  • Your public key is in ~/.ssh/authorized_keys on the server`)
    }
  }

  async exec(command: string): Promise<ExecResult> {
    const result = await this.ssh.execCommand(command)
    return {
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
      code: result.code ?? 0,
    }
  }

  async execOrThrow(command: string): Promise<string> {
    const result = await this.exec(command)
    if (result.code !== 0) {
      throw new Error(
        `Remote command failed (exit ${result.code}):\n  $ ${command}\n\n${result.stderr || result.stdout}`
      )
    }
    return result.stdout
  }

  /** Run a command and stream stdout/stderr to the terminal */
  async execStream(command: string): Promise<number> {
    const result = await this.ssh.execCommand(command, {
      onStdout: (chunk) => process.stdout.write(chunk),
      onStderr: (chunk) => process.stderr.write(chunk),
    })
    return result.code ?? 0
  }

  async writeFile(remotePath: string, content: string): Promise<void> {
    const tmp = path.join(os.tmpdir(), `shipit_${Date.now()}.tmp`)
    fs.writeFileSync(tmp, content, 'utf8')
    try {
      await this.ssh.putFile(tmp, remotePath)
    } finally {
      fs.unlinkSync(tmp)
    }
  }

  async uploadFile(localPath: string, remotePath: string): Promise<void> {
    await this.ssh.putFile(localPath, remotePath)
  }

  async uploadDirectory(
    localDir: string,
    remoteDir: string,
    options?: { ignore?: (path: string) => boolean }
  ): Promise<void> {
    await this.ssh.putDirectory(localDir, remoteDir, {
      recursive: true,
      concurrency: 4,
      validate: options?.ignore ? (path) => !options.ignore!(path) : undefined,
    })
  }

  async mkdir(remotePath: string): Promise<void> {
    await this.execOrThrow(`mkdir -p ${remotePath}`)
  }

  async fileExists(remotePath: string): Promise<boolean> {
    const result = await this.exec(`test -f ${remotePath} && echo yes || echo no`)
    return result.stdout === 'yes'
  }

  async readFile(remotePath: string): Promise<string> {
    return this.execOrThrow(`cat ${remotePath}`)
  }

  disconnect(): void {
    this.ssh.dispose()
  }
}
