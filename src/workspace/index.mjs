import { inspectRoot, inspectEvidence } from './inspect.mjs'
import { discover, orientation, traceImpact } from './discovery.mjs'
import { checkpoint, compareCheckpoints, contribution, lifecycle } from './return.mjs'
import { assessTrials } from './acceptance.mjs'
import { developPractice } from './practice.mjs'
import { followUpFeedback } from './feedback.mjs'
import { planInstructionSync, renderToolingBlock, ROOT_INSTRUCTION_NAMES } from '../instructions/index.mjs'

export { runWorkspaceTrials } from './acceptance.mjs'

export const WORKSPACE_SCHEMA = 'atelier-workspace/experimental-v1'
const operations = {
  status: [], discover: ['input'], orient: ['question', 'input'], impact: ['id', 'input'],
  integrate: ['target'], verify: [], recover: [], checkpoint: [],
  changes: ['input'], review: ['input'], contribute: ['input'],
  acceptance: ['input'], develop: ['input'], 'follow-up': ['input'],
}

function integration({ root, summary, issues }, target) {
  const plan = planInstructionSync({ workspaceRoot: root, targets: [target] })
  const available = summary.project === 'configured' && plan.applyAllowed && plan.entries.length === 1 &&
    !plan.warnings.some(item => item.code === 'double-load-risk') && !issues.some(item => item.blocking)
  const action = plan.entries[0]?.action ?? 'unavailable'
  return {
    available, target, action, block: renderToolingBlock(),
    planDigest: available ? plan.planDigest : null,
    warnings: plan.warnings.map(item => item.code),
    next: available ? `Review atelier instructions sync --target ${target} --json from the project root. Use its confirmation only after owner approval.`
      : 'Inspect the binding, local instructions and blockers. Do not force replacement or add another dispatcher.',
    undo: action === 'insert' ? `Preview atelier instructions remove --target ${target} --json. Confirm only the reviewed removal.`
      : 'Preserve the previous block before any change; restore only its reviewed diff, stopping on overlap.',
    test: 'Reopen normally without naming a tool. Check actual use across tasks, a changed decision and an unrelated request.',
  }
}

export function inspectWorkspace(operation = 'status', options = {}) {
  if (!Object.hasOwn(operations, operation)) throw new Error('Unknown workspace operation; see workspace --help')
  const standalone = ['contribute', 'acceptance', 'follow-up'].includes(operation)
  const allowed = standalone ? ['input'] : ['cwd', 'project', 'expected', ...operations[operation]]
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => !allowed.includes(key))) {
    throw new Error('Unexpected workspace option; see workspace --help')
  }
  const { input, expected, target, id } = options
  for (const key of allowed.filter(name => name !== 'input')) {
    if (Object.hasOwn(options, key) && (typeof options[key] !== 'string' || !options[key].trim())) throw new Error('Workspace option requires a value')
  }
  if (operation === 'contribute') return { schema: WORKSPACE_SCHEMA, operation, ok: true, ...contribution(input) }
  if (operation === 'follow-up') return { schema: WORKSPACE_SCHEMA, operation, ok: true, followUp: followUpFeedback(input) }
  if (operation === 'acceptance') {
    const acceptance = assessTrials(input)
    return { schema: WORKSPACE_SCHEMA, operation, ok: input === undefined || acceptance.status === 'observed', acceptance }
  }
  if (operation === 'integrate' && !ROOT_INSTRUCTION_NAMES.includes(target)) throw new Error('Select one supported root instruction file with --target')
  if (operation === 'impact' && !id) throw new Error('Impact requires --id')
  if (operation === 'orient' && input !== undefined && (options.question || !input || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'question'))) {
    throw new Error('Provide one question by flag or JSON input')
  }
  const question = options.question ?? (operation === 'orient' ? input?.question : undefined)
  if (question !== undefined && (typeof question !== 'string' || !question.trim() || question.length > 1000)) throw new Error('Expected a question of 1 to 1000 characters')
  const returning = operation === 'develop' && input?.previous !== undefined
  const prior = operation === 'changes' ? input : returning ? input.previous?.checkpoint : undefined
  if ((operation === 'changes' || returning) && (typeof prior?.binding !== 'string' || !prior.binding || (expected && expected !== prior.binding))) {
    throw new Error('Supply the previous checkpoint for this workspace on stdin')
  }
  const state = inspectRoot({ ...options, expected: expected ?? prior?.binding })
  const deep = !['status', 'integrate', 'orient'].includes(operation)
  if (deep || question) inspectEvidence(state, { evaluate: deep })
  const { summary, issues, cases } = state
  const mark = deep ? checkpoint(state) : null
  if (operation === 'checkpoint') return mark
  const report = {
    schema: WORKSPACE_SCHEMA, operation, ok: !issues.some(item => item.blocking),
    workspace: summary, issues, ...(cases && { cases }), ...(mark && { snapshot: mark.snapshot }),
    lifecycle: lifecycle(state, operation === 'review' ? input : undefined, mark?.snapshot),
  }
  if (operation === 'discover') report.discovery = discover(state, input)
  if (operation === 'develop') report.practice = developPractice(state, input, mark)
  if (operation === 'orient') {
    report.orientation = orientation(state, question)
    if (question && !report.orientation.evidence) report.ok = false
  }
  if (operation === 'impact') {
    report.impact = traceImpact(state, id, input)
    if (!report.impact.available) report.ok = false
  }
  if (operation === 'integrate') {
    report.integration = integration(state, target)
    if (!report.integration.available) report.ok = false
  }
  if (operation === 'changes') report.comparison = compareCheckpoints(prior, mark)
  if (operation === 'recover') report.recovery = {
    actions: issues.map(item => item.next),
    fallback: 'Keep working from permitted original sources. Check pending saves by their original identity before any retry.',
    verify: 'Repeat workspace verify, then reopen in the actual host. Inspect the resulting artifact and any human intervention.',
  }
  return report
}
