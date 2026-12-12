import { digest } from '../knowledge/plan.mjs'
import { buildFeedbackReport, scanFeedbackReport } from '../support/feedback-report.mjs'

const actions = {
  installation: 'Read the installed release notes and verify atelier announcements list. Check compatibility before any upgrade.',
  project: 'Reconfirm enrolled roots, local bindings and scope with the operator.',
  access: 'Reconfirm processing permission. Do not reuse prior context or expose previously available material.',
  lock: 'Compare atelier lock check against the reviewed dependency and migration plan.',
  instructions: 'Inspect the active dispatcher and repeat the fresh-start comparison.',
  plan: 'Ask the steward to confirm the changed questions, qualifications and evidence pins.',
  constraints: 'Review the constraint changes and rerun atelier knowledge check.',
  sources: 'Read the current decisions, compare evidence pins and revisit dependent work.',
  relations: 'Recheck affected uses and exceptions against the independent record of actual delivery.',
  checks: 'Review the changed check results and verify the affected route again.',
}

function requireFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key))) {
    throw new Error(`Expected exactly: ${fields.join(', ')}`)
  }
}

export function checkpoint({ summary, parts, cases, issues }) {
  const checks = digest(JSON.stringify([summary.graph, cases, issues.map(item => item.code)]))
  const components = Object.fromEntries(Object.keys(actions).map(key => [key, key === 'checks' ? checks : parts[key] ?? null]))
  const schema = 'atelier-workspace-checkpoint/experimental-v1'
  const binding = summary.binding
  return { schema, binding, components, snapshot: digest(JSON.stringify([schema, binding, Object.values(components)])) }
}

export function compareCheckpoints(previous, current) {
  requireFields(previous, ['schema', 'binding', 'snapshot', 'components'])
  requireFields(previous.components, Object.keys(actions))
  const values = Object.keys(actions).map(key => previous.components[key])
  if (previous.schema !== current.schema || previous.binding !== current.binding ||
      values.some(value => value !== null && (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))) ||
      digest(JSON.stringify([previous.schema, previous.binding, values])) !== previous.snapshot) {
    throw new Error('Invalid checkpoint or different workspace location. Review the intended root before comparing.')
  }
  const changed = Object.keys(actions).filter(key => previous.components[key] !== current.components[key])
  return { changed, next: changed.map(key => actions[key]),
    scope: 'Local comparison only. Missing components are unknown, not proof of no change. No release was fetched.' }
}

function validateReview(input, snapshot) {
  requireFields(input, ['snapshot', 'host', 'understanding', 'starts', 'value', 'returnAfterChange', 'recovery'])
  const label = value => typeof value === 'string' && /^[\w.-]{1,64}$/.test(value)
  if (input.snapshot !== snapshot) throw new Error('Workspace changed. Recheck the current work before reviewing it.')
  if (!label(input.host) || !['confirmed', 'incorrect', 'unknown'].includes(input.understanding) ||
      !['better', 'same', 'worse', 'unknown'].includes(input.value) || typeof input.returnAfterChange !== 'boolean' ||
      !['independent', 'assisted', 'failed', 'unknown'].includes(input.recovery) ||
      !Array.isArray(input.starts) || input.starts.length > 32) throw new Error('Invalid workspace review observations')
  const sessions = new Set()
  for (const start of input.starts) {
    requireFields(start, ['session', 'task', 'activation', 'accepted'])
    if (!label(start.session) || sessions.has(start.session) || !label(start.task) || typeof start.accepted !== 'boolean' ||
        !['open', 'first-request', 'manual', 'degraded', 'unknown'].includes(start.activation)) {
      throw new Error('Expected distinct session labels, task categories, activation and accepted outcome')
    }
    sessions.add(start.session)
  }
}

function followUp(stages, input) {
  const next = []
  if (stages.configured === 'needs-review') next.push('Review the affected checks with workspace recover. Keep unrelated work on its existing route.')
  if (stages.situated !== 'confirmed') next.push('Compare the account of the work with a current example. Correct the audience, decision and exceptions before reusing it.')
  if (stages.operationalized === 'needs-review') next.push('Repeat the missed request from a fresh start without a reminder. Inspect the active instructions and compare with the manual route.')
  else if (stages.operationalized === 'unknown') next.push('Observe ordinary starts in different task categories. Check the actual output, not just whether a tool ran.')
  if (['same', 'worse'].includes(stages.valueProducing)) next.push('Keep the previous workflow available. Compare rework and upkeep; simplify or retire the extra step if it does not help.')
  if (stages.selfSustaining === 'needs-review') next.push('Document where outside help was needed and rehearse the recovery on a disposable copy.')
  else if (!input?.returnAfterChange) next.push('At the next real change, compare the saved checkpoint and verify the affected output and exceptions.')
  else if (input.recovery === 'unknown') next.push('Check whether the owner can recover without assistance, using a disposable copy.')
  if (!next.length) next.push('Revisit this assessment when the work, evidence, permissions or host changes.')
  return next
}

export function lifecycle(state, input, snapshot) {
  if (input !== undefined) validateReview(input, snapshot)
  const { summary, issues } = state
  const starts = input?.starts ?? []
  const independent = starts.filter(item => item.accepted && ['open', 'first-request'].includes(item.activation))
  const categories = new Set(independent.map(item => item.task))
  const failures = starts.filter(item => !item.accepted || ['manual', 'degraded'].includes(item.activation))
  const configured = !issues.some(item => item.blocking) && summary.graph === 'valid' && state.cases?.length > 0
  const operational = failures.length ? 'needs-review' : categories.size >= 2 && independent.length === starts.length
    ? 'reported' : 'unknown'
  const stages = {
    installed: summary.lock === 'current' ? 'lock-matched' : 'executable-only',
    configured: configured ? 'mechanical-checks-passed' : summary.graph === 'not-checked' && !issues.some(item => item.blocking) ? 'unknown' : 'needs-review',
    situated: input?.understanding ?? 'unknown',
    operationalized: operational,
    valueProducing: input?.value ?? 'unknown',
    selfSustaining: ['failed', 'assisted'].includes(input?.recovery) ? 'needs-review'
      : configured && input?.understanding === 'confirmed' && input.returnAfterChange && input.recovery === 'independent' &&
        operational === 'reported' && input.value === 'better' ? 'reported' : 'unknown',
  }
  return { stages, host: input?.host ?? null, starts: starts.length, independent: independent.length,
    followUp: followUp(stages, input),
    activation: [...new Set(starts.map(item => item.activation))],
    scope: 'Mechanical checks cover this local knowledge profile only. Human observations are assertions, not authenticated host telemetry or permission. No stage unlocks another.',
    prompts: ['Compare with the previous workflow. What was actually better or worse after upkeep?',
      'What did you have to correct or explain again? Is this a fact, preference, exception or recurring lesson?',
      'What should remain a human decision? Keep corrections local unless explicitly contributed.'] }
}

export const feedbackFields = Object.freeze(['attempt', 'expected', 'observed', 'recovery', 'request'])

export function contribution(input, fields = feedbackFields) {
  requireFields(input, fields)
  if (fields.some(key => typeof input[key] !== 'string' || !input[key].trim() || input[key].length > 1000 ||
      /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(input[key]))) {
    throw new Error('Use one short, invented line for each contribution field')
  }
  const message = fields.map(key => `${key}: ${input[key].trim()}`).join('\n')
  const preview = buildFeedbackReport({ message })
  if (scanFeedbackReport(input).length || scanFeedbackReport(preview).length) {
    throw new Error('Feedback preview refused. Remove sensitive details and use invented material.')
  }
  return { preview, saved: false, sent: false,
    next: 'A scan is not clearance. Review exact text, recipient, purpose and retention. Discard it or manually copy only approved fields into the public Workspace feedback form. Never attach the report. See docs/guides/workspace-feedback.md.' }
}
