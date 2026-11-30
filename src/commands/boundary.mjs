#!/usr/bin/env node
import { commandProject, parseArgs } from '../project/config.mjs'
import { knowledgeConstraintFindings } from '../knowledge/constraints.mjs'
import {
  hookIndexFromEnvironment,
  runBoundaryAuditCommand,
  runBoundaryCheckCommand,
  runBoundaryInstallHooksCommand,
  runBoundaryPushCheckCommand,
} from '../boundary/policy.mjs'
import { runBoundaryDelegationCommand } from '../boundary/delegation-command.mjs'

const args = parseArgs(process.argv.slice(2))
const subcommand = args._[0] || 'check'
const rest = (...names) => process.argv.slice(2).filter((arg) => !names.includes(arg))

if (subcommand === 'check' || subcommand === 'doctor') {
  const argv = rest('check', 'doctor')
  // Opt-in knowledge constraints (RFC-0001): empty unless the workspace has a
  // knowledge-constraints.json beside its project config, or stages a change
  // to its rule files.
  let extraFindings = []
  try {
    extraFindings = knowledgeConstraintFindings(commandProject({ argv }), { staged: Boolean(args.staged), hookIndex: args.staged ? hookIndexFromEnvironment() : null })
  } catch (error) {
    extraFindings = [{ severity: 'error', code: 'knowledge-constraints-unevaluable', message: `knowledge constraints could not be evaluated: ${error.message}` }]
  }
  runBoundaryCheckCommand(argv, { extraFindings })
} else if (subcommand === 'push-check') {
  runBoundaryPushCheckCommand(rest('push-check'))
} else if (subcommand === 'audit') {
  runBoundaryAuditCommand(rest('audit'))
} else if (subcommand === 'install-hooks') {
  runBoundaryInstallHooksCommand(rest('install-hooks'))
} else if (subcommand === 'delegation') {
  runBoundaryDelegationCommand(rest('delegation'))
} else {
  console.error(`Unknown boundary command: ${subcommand}`)
  process.exit(1)
}
