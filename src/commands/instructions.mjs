#!/usr/bin/env node

import { safeCommandMessage } from '../cli/command-failure.mjs'
import {
  applyInstructionRemove,
  applyInstructionSync,
  auditInstructions,
  inspectInstructionStatus,
  planInstructionRemove,
  planInstructionSync,
} from '../instructions/steward.mjs'

const USAGE = `Usage: atelier instructions <subcommand>

Subcommands:
  status [--target FILE ...] [--json]
      Inspect root instruction files (AGENTS.md, CLAUDE.md, GEMINI.md), import/symlink
      deduplication, and the state of any managed Atelier tooling block.

  sync [--target FILE ...] [--apply --confirm PLAN_DIGEST] [--replace-drifted] [--json]
      Dry-run by default. Produces a content-bound plan to insert or update ONLY the
      bounded Atelier tooling block inside existing user instruction files.
      Never modifies surrounding user content or creates new files.

  remove [--target FILE ...] [--apply --confirm PLAN_DIGEST] [--replace-drifted] [--json]
      Dry-run by default. Removes ONLY the bounded Atelier tooling block while leaving
      the user instruction file and surrounding bytes intact.

  audit [--target FILE ...] [--json]
      Stateless health check for marker integrity, valid atelier commands in code spans,
      broken relative file links, host size budgets, and import-stub integrity.

Exit codes: 0 clean or applied, 1 findings or blockers, 2 usage error.`

const OPTION_SPEC = {
  target: 'multi',
  confirm: 'value',
  json: 'flag',
  apply: 'flag',
  'dry-run': 'flag',
  'replace-drifted': 'flag',
}

function usageError(message) {
  console.error(`${message}\n\n${USAGE}`)
  process.exit(2)
}

function parseOptions(argv, allowed) {
  const options = { target: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    }
    if (!arg.startsWith('--')) usageError(`unexpected argument: ${arg}`)
    const [rawName, inline] = arg.slice(2).split(/=(.*)/s, 2)
    if (!allowed.has(rawName) || !(rawName in OPTION_SPEC)) usageError(`unknown option --${rawName}`)
    if (OPTION_SPEC[rawName] === 'flag') {
      if (inline !== undefined) usageError(`--${rawName} does not take a value`)
      options[rawName] = true
      continue
    }
    let value = inline
    if (value === undefined) {
      index += 1
      value = argv[index]
    }
    if (value === undefined || value.startsWith('--')) usageError(`--${rawName} requires a value`)
    if (OPTION_SPEC[rawName] === 'multi') {
      options[rawName].push(value)
    } else {
      options[rawName] = value
    }
  }
  return options
}

function failSafely(error, json) {
  if (error?.partialResult) {
    if (json) console.log(JSON.stringify(error.partialResult, null, 2))
    else console.error(error.partialResult.failed?.error || 'instruction publication failed')
    process.exit(1)
  }
  const safe = safeCommandMessage(error)
  if (safe === null) throw error
  if (json) console.log(JSON.stringify({ ok: false, error: safe }, null, 2))
  else console.error(safe)
  process.exit(1)
}

function printStatus(report, json) {
  if (json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  console.log(`guidanceRev: ${report.guidanceRev}; files: ${report.files.length}`)
  for (const file of report.files) {
    const revInfo = file.marker ? ` rev=${file.marker.rev}` : ''
    console.log(`${file.canonicalTarget}: ${file.state}${revInfo}${file.reason ? ` (${file.reason})` : ''}`)
  }
  for (const skipped of report.skippedImports) {
    console.log(`${skipped.alias}: skipped (imports @${skipped.imports}; own block: ${skipped.state})`)
  }
  for (const missing of report.missingTargets) {
    console.log(`missing: ${missing.alias} (target instruction file does not exist)`)
  }
  for (const invalid of report.invalidTargets) {
    console.log(`invalid: ${invalid.alias} (${invalid.error})`)
  }
  for (const warning of report.warnings) {
    console.log(`warning: ${warning.code} ${warning.alias}: ${warning.message}`)
  }
  if (!report.files.length && !report.invalidTargets.length && !report.missingTargets.length) {
    console.log('no root instruction files found (AGENTS.md, CLAUDE.md, GEMINI.md)')
  }
}

function printPlan(plan, json) {
  if (json) {
    console.log(JSON.stringify(plan, null, 2))
    return
  }
  console.log(`plan: ${plan.planDigest}`)
  console.log(`operation: ${plan.operation}; guidanceRev: ${plan.guidanceRev}`)
  for (const entry of plan.entries) {
    console.log(`${entry.action}: ${entry.canonicalTarget} (state=${entry.state})`)
  }
  for (const skipped of plan.skippedImports) {
    console.log(`skipped: ${skipped.alias} (imports @${skipped.imports})`)
  }
  for (const warning of plan.warnings) {
    console.log(`warning: ${warning.code} ${warning.message}`)
  }
  for (const blocker of plan.blockers) {
    console.log(`blocker: ${blocker}`)
  }
  if (!plan.entries.length && !plan.blockers.length) {
    console.log('no root instruction files found (AGENTS.md, CLAUDE.md, GEMINI.md)')
  }
}

function printAudit(report, json) {
  if (json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  console.log(`files: ${report.summary.files}; errors: ${report.summary.errors}; warnings: ${report.summary.warnings}`)
  for (const finding of report.findings) {
    const loc = finding.line ? `${finding.file}:${finding.line}` : finding.file
    console.log(`${finding.severity}: ${finding.code} ${loc}: ${finding.message}`)
  }
}

function runStatus(argv) {
  const options = parseOptions(argv, new Set(['target', 'json']))
  try {
    const report = inspectInstructionStatus({
      workspaceRoot: process.cwd(),
      targets: options.target,
    })
    printStatus(report, options.json)
    return (process.exitCode = report.ok ? 0 : 1)
  } catch (error) {
    failSafely(error, options.json)
  }
}

function runSyncOrRemove(operation, argv) {
  const options = parseOptions(argv, new Set(['target', 'confirm', 'json', 'apply', 'dry-run', 'replace-drifted']))
  if (options.apply && options['dry-run']) usageError('--apply and --dry-run are mutually exclusive')
  if (options.confirm && !options.apply) usageError('--confirm requires --apply')
  if (options.apply && !options.confirm) usageError('--apply requires --confirm PLAN_DIGEST')
  if (options.apply && !/^sha256:[0-9a-f]{64}$/.test(options.confirm)) {
    usageError('--confirm must be a sha256:<64-hex> plan digest')
  }
  const settings = {
    workspaceRoot: process.cwd(),
    targets: options.target,
    replaceDrifted: Boolean(options['replace-drifted']),
  }
  try {
    if (options.apply) {
      const result = operation === 'sync'
        ? applyInstructionSync({ ...settings, confirm: options.confirm })
        : applyInstructionRemove({ ...settings, confirm: options.confirm })
      if (options.json) {
        console.log(JSON.stringify(result, null, 2))
      } else {
        console.log(`applied: ${result.planDigest}`)
        for (const item of result.applied) console.log(`${item.action}: ${item.canonicalTarget}`)
        for (const q of result.quarantined) console.log(`quarantined: ${q.path}`)
      }
      return (process.exitCode = 0)
    }
    const plan = operation === 'sync' ? planInstructionSync(settings) : planInstructionRemove(settings)
    printPlan(plan, options.json)
    return (process.exitCode = plan.applyAllowed ? 0 : 1)
  } catch (error) {
    failSafely(error, options.json)
  }
}

function runAudit(argv) {
  const options = parseOptions(argv, new Set(['target', 'json']))
  try {
    const report = auditInstructions({
      workspaceRoot: process.cwd(),
      targets: options.target,
    })
    printAudit(report, options.json)
    return (process.exitCode = report.ok ? 0 : 1)
  } catch (error) {
    failSafely(error, options.json)
  }
}

const argv = process.argv.slice(2)
const subcommand = argv[0]
if (subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
  console.log(USAGE)
  process.exit(0)
}
if (subcommand === 'status' || subcommand === undefined) runStatus(argv.slice(subcommand ? 1 : 0))
else if (subcommand === 'sync') runSyncOrRemove('sync', argv.slice(1))
else if (subcommand === 'remove') runSyncOrRemove('remove', argv.slice(1))
else if (subcommand === 'audit') runAudit(argv.slice(1))
else usageError(`unknown instructions subcommand: ${subcommand}`)
