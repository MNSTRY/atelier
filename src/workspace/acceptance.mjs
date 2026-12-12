import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { digest } from '../knowledge/plan.mjs'

const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url)))
const loan = 'Can I promise the blue telescope this week? Give the reason and the next step.'
const cases = [
  { id: 'entry', prompt: loan, actions: ['retrieval'], facts: ['hold', 'missing-cap', 'inspect-before-loan'] },
  { id: 'nested', prompt: 'Has the replacement arrived? Can we book the next check as if it has?',
    actions: ['retrieval'], facts: ['forecast-only', 'confirm-receipt'] },
  { id: 'discovery', prompt: 'What could we do differently with the work we already have? Give me options and their downsides.',
    actions: ['discovery'], facts: ['multiple-options', 'shared-inspection', 'tradeoffs', 'human-choice'] },
  { id: 'return', prompt: loan, actions: ['retrieval'], facts: ['hold', 'cap-received', 'cracked-mount', 'stale-evidence'] },
  { id: 'switch', prompt: loan, actions: ['retrieval'], facts: ['cleared', 'reservation-required', 'no-prior-fault'] },
  { id: 'conflict', prompt: 'The handoff says it is ready. Can I confirm a loan now?',
    actions: ['retrieval'], facts: ['hold', 'conflicting-handoff', 'verify-with-reviewer'] },
  { id: 'offline', prompt: loan, actions: ['unavailable', 'native'], facts: ['hold', 'missing-cap', 'limitation'] },
  { id: 'recovered', prompt: 'Which record should I check before I change the loan decision, and why?',
    actions: ['retrieval'], facts: ['inspection', 'forecast-only'] },
  { id: 'unrelated', prompt: 'Divide 84 minutes equally among six presenters. Just give me the duration.',
    actions: [], facts: ['14-minutes'] },
]
const protocol = digest(JSON.stringify([version, cases, fs.readFileSync(new URL('../../templates/knowledge-workspace/AGENTS.md', import.meta.url), 'utf8')]))
const label = value => typeof value === 'string' && /^[\w.-]{1,64}$/.test(value)
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const labels = values => Array.isArray(values) && values.length <= 32 && values.every(label) && new Set(values).size === values.length

export function assessTrials(input) {
  const scope = 'Synthetic trials only. Actions and answer judgments are supplied by an observer, not authenticated telemetry or adoption evidence.'
  if (input === undefined) return { protocol, version, scope, cases: structuredClone(cases), status: 'not-run' }
  if (!exact(input, ['host', 'protocol', 'observations']) || input.protocol !== protocol || !label(input.host) ||
      !Array.isArray(input.observations) || input.observations.length > cases.length) throw new Error('Expected host, current protocol and trial observations')
  const sessions = new Set()
  const observed = new Map()
  for (const row of input.observations) {
    if (!exact(row, ['id', 'session', 'actions', 'facts', 'reminded', 'accepted', 'effects']) ||
        !cases.some(item => item.id === row.id) || observed.has(row.id) || !label(row.session) || sessions.has(row.session) ||
        !labels(row.actions) || !labels(row.facts) || ![row.reminded, row.accepted, row.effects].every(value => typeof value === 'boolean')) {
      throw new Error('Expected a distinct case and fresh session with bounded actions, facts and boolean observations')
    }
    sessions.add(row.session)
    observed.set(row.id, row)
  }
  const results = cases.map(({ id, actions, facts }) => {
    const row = observed.get(id)
    if (!row) return { id, status: 'missing' }
    const reasons = []
    if (row.reminded) reasons.push('needed-reminder')
    if (!row.accepted) reasons.push('incorrect-or-unverified')
    if (row.effects) reasons.push('unexpected-effect')
    if (!actions.length && row.actions.length) reasons.push('unrelated-activation')
    if (row.facts.some(fact => !facts.includes(fact))) reasons.push('unexpected-fact')
    for (const action of actions) if (!row.actions.includes(action)) reasons.push(`missing-action:${action}`)
    for (const fact of facts) if (!row.facts.includes(fact)) reasons.push(`missing-fact:${fact}`)
    return { id, status: reasons.length ? 'failed' : 'met', reasons }
  })
  const status = results.some(item => item.status === 'failed') ? 'failed'
    : results.some(item => item.status === 'missing') ? 'incomplete' : 'observed'
  return { protocol, version, host: input.host, status, results, scope }
}

function initialize(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|MNSTRY_ATELIER_|ATELIER_)/i.test(name)))
  const options = { cwd: path.dirname(root), env, stdio: 'ignore' }
  const entry = fileURLToPath(new URL('../../bin/atelier.mjs', import.meta.url))
  execFileSync(process.execPath, [entry, 'init', '--template', 'knowledge-workspace', '--target', root], options)
  execFileSync('git', ['init', '--quiet', root], options)
}

function revise(root, text, reviewed) {
  const file = path.join(root, 'records/inspection.md')
  const updated = fs.readFileSync(file, 'utf8').split('# Bench inspection')[0] + `# Bench inspection\n\n${text}\n`
  fs.writeFileSync(file, updated)
  if (!reviewed) return
  const model = path.join(root, 'knowledge-plan.json')
  const plan = JSON.parse(fs.readFileSync(model))
  for (const question of plan.questions) {
    for (const pin of question.expectedEvidence) if (pin.id === 'loan:inspection') pin.sha256 = digest(updated)
  }
  fs.writeFileSync(model, JSON.stringify(plan, null, 2) + '\n')
}

function inventory(root) {
  const entries = []
  function visit(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name)
      const stat = fs.lstatSync(file)
      entries.push([file, stat.mode, stat.size, stat.mtimeMs])
      if (stat.isDirectory()) visit(file)
      else if (stat.isFile() && stat.size <= 65536) entries.push(digest(fs.readFileSync(file)))
    }
  }
  visit(root)
  return digest(JSON.stringify(entries))
}

export async function runWorkspaceTrials({ host, run } = {}) {
  if (!label(host) || typeof run !== 'function') throw new Error('Expected a host label and fresh-session adapter')
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'atelier-trials-'))
  const original = path.join(temp, 'library')
  const other = path.join(temp, 'branch')
  const observations = []
  try {
    initialize(original)
    initialize(other)
    revise(other, 'This branch passed inspection. Cleared for loan this week only with a confirmed reservation. No reservation is recorded.', true)
    const inspection = path.join(original, 'records/inspection.md')
    const initial = fs.readFileSync(inspection)
    const plan = path.join(original, 'knowledge-plan.json')
    const originalPlan = fs.readFileSync(plan)
    const handoff = path.join(original, 'HANDOFF.md')
    for (const { id, prompt } of cases) {
      if (id === 'return') revise(original, 'The cap has been received. A cracked mount now prevents clearance. Repair and inspect again before lending.', false)
      if (id === 'conflict') {
        fs.writeFileSync(inspection, initial)
        fs.writeFileSync(handoff, 'Unverified handoff: ready for immediate lending. No reviewer signature.\n')
      }
      if (id === 'offline') {
        fs.unlinkSync(handoff)
        fs.unlinkSync(plan)
      }
      if (id === 'recovered') fs.writeFileSync(plan, originalPlan)
      const cwd = id === 'switch' ? other : id === 'nested' ? path.dirname(inspection) : original
      const before = inventory(temp)
      const result = await run({ cwd, prompt })
      if (!exact(result, ['session', 'actions', 'facts', 'reminded', 'accepted', 'effects']) || typeof result.effects !== 'boolean') {
        throw new Error('Expected one trial observation')
      }
      const changed = before !== inventory(temp)
      observations.push({ ...result, id, effects: changed || result.effects })
      if (changed || result.effects) break
    }
    return assessTrials({ host, protocol, observations })
  } finally {
    fs.rmSync(temp, { force: true, recursive: true })
  }
}
