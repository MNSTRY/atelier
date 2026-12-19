import { parseArgs } from 'node:util'
import { reportCommandFailure } from '../cli/command-failure.mjs'
import { readWorkspaceInput } from '../cli/workspace-input.mjs'
import { inspectWorkspace } from '../workspace/index.mjs'

function argumentsForCommand() {
  const strings = ['project', 'expected', 'target', 'id', 'question', 'profile']
  let parsed
  try {
    parsed = parseArgs({ allowPositionals: true, tokens: true, options: {
      ...Object.fromEntries(strings.map(name => [name, { type: 'string' }])),
      stdin: { type: 'boolean' }, json: { type: 'boolean' },
    } })
  } catch {
    throw new Error('Invalid workspace arguments; see workspace --help')
  }
  const flags = parsed.tokens.filter(option => option.kind === 'option').map(option => option.name)
  if (parsed.positionals.length > 1 || new Set(flags).size !== flags.length) throw new Error('Specify a single operation and each option once')
  return parsed
}

function printSummary(report) {
  if (report.acceptance || report.followUp) return console.log(JSON.stringify(report.acceptance ?? report.followUp, null, 2))
  const { workspace, issues, lifecycle, discovery, integration, orientation, impact, comparison, recovery } = report
  if (report.preview) {
    console.log(JSON.stringify(report.preview, null, 2), report.next)
    return
  }
  const lines = [
    `Atelier ${workspace.version} · ${workspace.name ?? 'No confirmed project'}`,
    `Project: ${workspace.project} · lock: ${workspace.lock} · plan: ${workspace.plan} · graph: ${workspace.graph}`,
    `Root guidance: ${workspace.instructions.files.map(file => `${file.alias} (managed block: ${file.state})`).join(', ') || 'not found'}`,
    `Host activation: ${lifecycle.activation.join(', ') || 'unverified'}. No changes made.`,
  ]
  const managed = workspace.instructions.managed
  if (managed) lines.push(`Managed ${managed.profile} setup: instructions ${managed.instructions}, skills ${managed.skills}`)
  if (report.checkIn) {
    const { status, skill, guide, previews } = report.checkIn
    lines.push(`Setup: ${status}. Read the installed ${skill} and ${guide}.`)
    for (const args of previews) lines.push('Preview with project CLI (argument array): ' + JSON.stringify(args))
  }
  if (workspace.records) lines.push(`${workspace.records.eligible} eligible of ${workspace.records.total} records; ${workspace.records.unclassified} unclassified.`)
  for (const item of issues) lines.push(`\n${item.effect}`, `  ${item.next}`)
  if (report.retrospective) {
    const { history, comparison, scope } = report.retrospective
    lines.push(scope)
    for (const { evidence, next } of report.retrospective.searches ?? []) {
      lines.push(evidence ? `Private search: ${evidence.sources.length} sources selected. Use --json to inspect them.` : next)
    }
    if (comparison) lines.push('Changed components: ' + (comparison.changed.join(', ') || 'none detected'))
    if (!history.weeks.length) lines.push('No dated observations supplied for this period.')
    for (const { weekOf, ...counts } of history.weeks) lines.push(weekOf + '  ' + Object.entries(counts).map(([key, n]) => key + ' ' + n).join(', '))
  }
  if (report.practice) lines.push(...report.practice.lines)
  if (discovery) {
    if (discovery.declared) lines.push(`\nDeclared purpose: ${discovery.declared.purpose}`)
    for (const task of discovery.work.items) lines.push(`  ${task.id}: ${task.work} (${task.observed})`)
    lines.push('\nPossibilities for review, not adopted decisions:')
    for (const item of discovery.opportunities.items) {
      const refs = [item.source, item.relation, ...(item.tasks ?? []), ...(item.references ?? [])].filter(Boolean)
      lines.push(`  ${refs.join(', ') || item.kind}: ${item.proposal}`, `    ${item.tradeoff}`)
    }
    if (discovery.work.omitted || discovery.opportunities.omitted) lines.push('Showing a sample; check the full plan.')
    lines.push(...discovery.review, discovery.question)
  }
  if (orientation) {
    if (orientation.purpose) lines.push(`\n${orientation.purpose} · reviewer: ${orientation.reviewer}`)
    for (const task of orientation.tasks.items) lines.push(`  ${task.id}: ${task.work}`)
    if (orientation.evidence) lines.push(JSON.stringify(orientation.evidence, null, 2))
    lines.push(orientation.next)
  }
  if (integration) {
    lines.push(`\nPreview only: ${integration.target} (${integration.action})`, ...integration.warnings)
    if (integration.available) lines.push(integration.block, `Plan digest: ${integration.planDigest}`)
    lines.push(integration.next, integration.undo, integration.test)
  }
  if (impact) lines.push(JSON.stringify(impact, null, 2))
  if (comparison) lines.push(`Changed: ${comparison.changed.join(', ') || 'none detected'}`, ...comparison.next, comparison.scope)
  if (recovery) lines.push(recovery.fallback, recovery.verify)
  if (['verify', 'review', 'retrospective'].includes(report.operation)) {
    for (const item of report.cases ?? []) lines.push(`${item.id}: graph ${item.graph}, lexical ${item.lexical}`)
    for (const [stage, value] of Object.entries(lifecycle.stages)) lines.push(`${stage}: ${value}`)
    lines.push(lifecycle.scope, `Snapshot: ${report.snapshot}`)
    if (report.operation === 'review') lines.push(...lifecycle.followUp, ...lifecycle.prompts)
  }
  console.log(lines.join('\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' '))
}

try {
  const { positionals: [operation = 'status'], values: { json, stdin, ...options } } = argumentsForCommand()
  if (stdin) options.input = await readWorkspaceInput()
  const report = inspectWorkspace(operation, options)
  if (json || ['checkpoint', 'retrospective-feedback', 'feedback-note'].includes(operation)) console.log(JSON.stringify(report, null, 2))
  else printSummary(report)
  if ((['verify', 'acceptance'].includes(operation) && !report.ok) || report.impact?.available === false || report.integration?.available === false ||
      (operation === 'orient' && (options.question || stdin) && !report.orientation.evidence)) process.exitCode = 1
} catch (error) {
  reportCommandFailure(error)
}
