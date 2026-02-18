import chalk from 'chalk'
import ora, { type Ora } from 'ora'

let currentSpinner: Ora | null = null

function stopCurrent() {
  if (currentSpinner) {
    currentSpinner.stop()
    currentSpinner = null
  }
}

export const log = {
  step(msg: string) {
    stopCurrent()
    currentSpinner = ora({ text: chalk.cyan(msg), color: 'cyan' }).start()
  },

  substep(msg: string) {
    if (currentSpinner) {
      currentSpinner.text = chalk.cyan(msg)
    } else {
      process.stdout.write(chalk.dim(`  → ${msg}\n`))
    }
  },

  succeed(msg?: string) {
    if (currentSpinner) {
      currentSpinner.succeed(chalk.green(msg ?? currentSpinner.text))
      currentSpinner = null
    } else if (msg) {
      console.log(chalk.green(`✓ ${msg}`))
    }
  },

  fail(msg?: string) {
    if (currentSpinner) {
      currentSpinner.fail(chalk.red(msg ?? currentSpinner.text))
      currentSpinner = null
    } else if (msg) {
      console.error(chalk.red(`✗ ${msg}`))
    }
  },

  info(msg: string) {
    stopCurrent()
    console.log(chalk.dim(`  ${msg}`))
  },

  warn(msg: string) {
    stopCurrent()
    console.log(chalk.yellow(`⚠ ${msg}`))
  },

  error(msg: string) {
    stopCurrent()
    console.error(chalk.red(`✗ ${msg}`))
  },

  success(msg: string) {
    stopCurrent()
    console.log(chalk.bold.green(`\n✓ ${msg}`))
  },

  blank() {
    stopCurrent()
    console.log()
  },

  banner() {
    console.log(chalk.bold.white('\n  🚀 shipit') + chalk.dim(' — deploy without the drama\n'))
  },

  box(lines: string[]) {
    stopCurrent()
    const width = Math.max(...lines.map((l) => l.length)) + 4
    const border = chalk.dim('─'.repeat(width))
    console.log(chalk.dim('┌') + border + chalk.dim('┐'))
    for (const line of lines) {
      const pad = ' '.repeat(width - line.length - 2)
      console.log(chalk.dim('│') + '  ' + line + pad + chalk.dim('│'))
    }
    console.log(chalk.dim('└') + border + chalk.dim('┘'))
  },

  raw(msg: string) {
    stopCurrent()
    process.stdout.write(msg)
  },
}
