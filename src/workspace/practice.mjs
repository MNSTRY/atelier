import { digest } from '../knowledge/plan.mjs'
import { discover } from './discovery.mjs'
import { compareCheckpoints } from './return.mjs'

const fields = ['situation', 'goal', 'ambition', 'audience', 'decision', 'upkeep', 'value', 'examples', 'preferences']
const alternatives = ['repeat', 'decision', 'possibility']

function checkKeys(record, allowed) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      Object.keys(record).some(key => !allowed.includes(key))) throw new Error('Unexpected practice input; see the workspace practice guide')
}

function text(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new Error('Practice descriptions require 1 to 500 characters on one line')
  }
  return value.trim()
}

function readField(key, value) {
  if (key === 'preferences') {
    if (!Array.isArray(value) || value.length > alternatives.length || new Set(value).size !== value.length ||
        !value.every(kind => alternatives.includes(kind))) throw new Error('Choose distinct practice alternatives or an empty list')
    return [...value]
  }
  if (key !== 'examples') return text(value)
  if (!Array.isArray(value) || value.length > 20) throw new Error('Expected up to 20 examples of work')
  const seen = new Set()
  return value.map(item => {
    checkKeys(item, ['work', 'evidence', 'output'])
    const evidence = text(item.evidence)
    if (seen.has(evidence)) throw new Error('Identify distinct examples with separate evidence references')
    seen.add(evidence)
    return { work: text(item.work), evidence, output: text(item.output) }
  })
}

function readAccount(input, mark) {
  checkKeys(input, [...fields, 'previous', 'corrections'])
  const account = {}
  const review = { status: 'new', changed: [], next: [], corrected: [] }
  if (Object.hasOwn(input, 'previous')) {
    const prior = input.previous
    checkKeys(prior, ['checkpoint', 'account', 'digest'])
    const comparison = compareCheckpoints(prior.checkpoint, mark)
    checkKeys(prior.account, fields)
    const saved = {}
    for (const key of fields) if (Object.hasOwn(prior.account, key)) saved[key] = readField(key, prior.account[key])
    if (digest(JSON.stringify([prior.checkpoint.snapshot, saved])) !== prior.digest) throw new Error('Practice account changed; supply corrections separately')
    const changed = comparison.changed.length > 0
    Object.assign(review, comparison, { status: changed ? 'recheck' : 'carried' })
    if (!changed) Object.assign(account, saved)
  }
  const corrections = input.corrections === undefined ? {} : input.corrections
  checkKeys(corrections, fields)
  for (const key of fields) {
    if (Object.hasOwn(input, key)) account[key] = readField(key, input[key])
    if (Object.hasOwn(corrections, key)) {
      review.corrected.push(key)
      if (corrections[key] === null) delete account[key]
      else account[key] = readField(key, corrections[key])
    }
  }
  const ordered = Object.fromEntries(fields.filter(key => Object.hasOwn(account, key)).map(key => [key, account[key]]))
  return { account: ordered, review }
}

function proposals(account, work) {
  const { examples = [], audience, goal, ambition, decision, upkeep, value } = account
  const groups = new Map()
  for (const example of examples) {
    if (!groups.has(example.work)) groups.set(example.work, [])
    groups.get(example.work).push(example)
  }
  const repeated = [...groups.values()].filter(group => group.length > 1)
  const options = []
  for (const group of repeated) {
    const [first, second] = group
    options.push({ kind: 'repeat', basis: 'supplied examples', evidence: group.map(item => item.evidence),
      proposal: `Compare ${first.output} with ${second.output}. For “${first.work}”, keep a short list of shared checks and leave exceptions blank.`,
      result: 'Less reconstruction without copying earlier judgments.',
      example: `Try the checks on ${second.evidence} without seeing the earlier answer. What would they miss?`,
      upkeep: 'Recheck the list when either example changes.', skip: 'Skip if the exceptions take longer to explain than the work.' })
  }
  const task = work.items[0]
  const choice = decision ?? task?.work
  if (choice) {
    options.push({ kind: 'decision', basis: decision ? 'supplied decision' : `plan: ${task.id} (${task.observed})`,
      evidence: decision ? examples.map(item => item.evidence) : task.expectedSources,
      proposal: `For “${choice}” compare what supports acting now with what would change the answer.`,
      result: 'Distinguish a supported choice from an unanswered question.',
      example: 'Suppose one decisive source were unavailable. Ask the reviewer whether the answer should change or stay open.',
      upkeep: 'Revisit the note when a source or exception changes.', skip: 'Skip if the existing decision record already makes this clear.' })
  }
  if (ambition || goal) {
    options.push({ kind: 'possibility', basis: ambition ? 'supplied ambition' : 'supplied goal', evidence: [],
      proposal: `Work backwards from “${ambition ?? goal}”. Sketch a missing output${audience ? ` for ${audience}` : ''} before building anything.`,
      result: 'Find out whether a new output could enable a different action.',
      example: `Draft a before/after pair using ${examples[0]?.output ?? 'a permitted example'}. Ask what someone could now do that they could not do before.`,
      upkeep: 'Identify who would refresh the output and how often.', skip: 'Drop it if nobody would act differently.' })
  }
  return (account.preferences ?? alternatives).flatMap(kind => options.filter(option => option.kind === kind)).map(option => ({
    ...option, audience: audience ?? null, decision: decision ?? (option.kind === 'decision' ? choice : null),
    verify: value ? `Compare against the current route: ${value}` : 'Compare time, missed exceptions and usefulness with the current route.',
    limit: upkeep ?? null, undo: 'Discard the draft and keep the existing route and records.',
  }))
}

export function developPractice(state, input = {}, mark) {
  const { account, review } = readAccount(input, mark)
  const { declared, work, question: ambitionQuestion } = discover(state)
  const opportunities = proposals(account, work)
  const keep = 'Keep the current route. No proposal is adopted; choices and exceptions stay with the person responsible.'
  const lines = []
  if (review.status === 'recheck') lines.push(`Changed: ${review.changed.join(', ')}. Previous account withheld. Recheck permissions and resupply only what still holds.`, ...review.next)
  if (review.status === 'carried') lines.push('Reusing supplied context only. Check for changes outside the snapshot.')
  if (declared) lines.push(`Plan, not observed use: ${declared.purpose}`)
  else if (state.summary.native.length) lines.push(`Check permitted examples against: ${state.summary.native.join(', ')}.`)
  const supplied = fields.filter(key => typeof account[key] === 'string').map(key => `${key}: ${account[key]}`)
  if (supplied.length) lines.push(`Supplied ${supplied.join(' · ')}`)
  for (const option of opportunities.slice(0, 3)) {
    lines.push(`${option.basis}: ${option.proposal}`, `  ${option.example} ${option.upkeep} ${option.skip}`)
  }
  if (opportunities.length > 3) lines.push('More possibilities in --json.')
  const prompts = [
    [!account.goal, 'What outcome matters now? Show one permitted example of the work as it happens today.'],
    [!account.audience, 'Who uses the result, and what must stay private?'],
    [!account.decision, 'Which judgment or exception must stay with a person?'],
    [!account.examples?.length, 'Which recent outputs show the work and where can each be checked?'],
    [!account.ambition, ambitionQuestion],
    [!account.upkeep, 'What upkeep would be too much, and who would do it?'],
    [!account.value, 'What improvement would make a change worthwhile?'],
  ]
  const question = account.preferences?.length === 0 ? null : prompts.find(([missing]) => missing)?.[1] ??
    'What should be corrected, tried or left alone?'
  lines.push(keep)
  if (question) lines.push(question)
  const carry = { checkpoint: mark, account, digest: digest(JSON.stringify([mark.snapshot, account])) }
  return { declared, work, account, review, opportunities, keep, question, carry, lines }
}
