#!/usr/bin/env node
import { Command } from 'commander'
import { initCommand } from './commands/init.js'
import { deployCommand } from './commands/deploy.js'
import { logsCommand } from './commands/logs.js'
import { statusCommand } from './commands/status.js'
import { rollbackCommand } from './commands/rollback.js'

const program = new Command()

program
  .name('shipit')
  .description('The deployment tool for teams of 1-5.\nNo Kubernetes, no Terraform, no 200 lines of YAML.')
  .version('0.1.0')
  .addHelpText('afterAll', `
Examples:
  $ shipit init              Set up a new project
  $ shipit deploy            Deploy to production
  $ shipit logs -f           Stream live logs
  $ shipit status            Check what's running
  $ shipit rollback          Undo last deploy
`)

program
  .command('init')
  .description('Initialize shipit in your project (creates shipit.yml + Dockerfile)')
  .action(async () => {
    await initCommand()
  })

program
  .command('deploy')
  .description('Deploy your app to production (zero-downtime)')
  .option('--skip-build', 'Skip building the Docker image (use existing image)')
  .action(async (opts: { skipBuild?: boolean }) => {
    await deployCommand({ skipBuild: opts.skipBuild })
  })

program
  .command('logs')
  .description('Show logs from your running app')
  .option('-f, --follow', 'Follow log output (stream)')
  .option('-n, --lines <n>', 'Number of lines to show', '100')
  .action(async (opts: { follow?: boolean; lines?: string }) => {
    await logsCommand(opts)
  })

program
  .command('status')
  .description('Show deployment status and health')
  .action(async () => {
    await statusCommand()
  })

program
  .command('rollback')
  .description('Rollback to the previous deployment')
  .action(async () => {
    await rollbackCommand()
  })

// Catch unknown commands
program.on('command:*', () => {
  console.error(`Unknown command: ${program.args.join(' ')}\nRun "shipit --help" for usage.`)
  process.exit(1)
})

program.parse(process.argv)
