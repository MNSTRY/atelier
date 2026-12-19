// Historical observations come from the authorized host. The CLI has no
// implicit access to other conversations, account stores or repository history.
import { compareCheckpoints } from './return.mjs'
import { discover, orientation } from './discovery.mjs'

const signals = ['retrieved', 'missed', 'corrected', 'repeated-correction', 'failed', 'recovered', 'reused', 'adapted']
const sources = ['conversation', 'work', 'observation']
const sections = ['setup', 'retrieval', 'experience', 'signals']
const dayMs = 86400000

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Unexpected retrospective fields')
}

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Expected YYYY-MM-DD')
  const time = Date.parse(value)
  if (!Number.isFinite(time) || value.startsWith('0000-') || new Date(time).toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar date')
  return time
}

export function retrospectiveRequest(input = {}, feedback) {
  fields(input, ['profile', 'since', 'commitTimes', 'events', 'review', ...(feedback ? ['snapshot', 'include'] : ['previous', 'questions'])])
  if (input.profile !== undefined && !['codex', 'claude'].includes(input.profile)) throw new Error('Expected codex or claude for the managed profile')
  if (input.questions !== undefined) {
    const questions = input.questions
    if (!Array.isArray(questions) || !questions.length || questions.length > 3 ||
        questions.some(q => typeof q !== 'string' || !q.trim() || q.length > 1000) ||
        new Set(questions.map(q => q.trim())).size !== questions.length) {
      throw new Error('Supply one to three distinct private questions of up to 1000 characters each')
    }
  }
  const start = input.since === undefined ? -Infinity : day(input.since)
  const weeks = new Map()
  const totals = {}
  const coverage = new Set()
  function add(time, kind) {
    if (time < start) return
    const monday = time - ((new Date(time).getUTCDay() + 6) % 7) * dayMs
    const key = new Date(monday).toISOString().slice(0, 10)
    if (!weeks.has(key)) weeks.set(key, {})
    const counts = weeks.get(key)
    counts[kind] = (counts[kind] ?? 0) + 1
    totals[kind] = (totals[kind] ?? 0) + 1
  }
  if (input.commitTimes !== undefined) {
    if (!Array.isArray(input.commitTimes) || input.commitTimes.length > 4096) throw new Error('Expected up to 4096 local commit times')
    for (const seconds of input.commitTimes) {
      if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 253402300799) throw new Error('Invalid commit time')
      add(seconds * 1000, 'commits')
    }
  }
  if (input.events !== undefined) {
    if (!Array.isArray(input.events) || input.events.length > 1000) throw new Error('Expected up to 1000 observations')
    for (const event of input.events) {
      fields(event, ['date', 'source', 'signal', 'subject'])
      if (event.subject !== undefined && !['atelier', 'practice'].includes(event.subject)) throw new Error('Invalid observation subject')
      if (!sources.includes(event.source) || !signals.includes(event.signal)) throw new Error('Unknown observation source or signal')
      const time = day(event.date)
      // A broader observation about someone's practice stays private even if
      // the caller reuses the entire event list when previewing tool feedback.
      if (feedback && event.subject !== 'atelier') continue
      if (time >= start) coverage.add(event.source)
      add(time, event.signal)
    }
  }
  if (feedback && (!Array.isArray(input.include) || !input.include.length ||
      new Set(input.include).size !== input.include.length || input.include.some(key => !sections.includes(key)))) {
    throw new Error('Choose at least one distinct feedback section')
  }
  return {
    since: input.since ?? null, commitTimesProvided: input.commitTimes !== undefined,
    observedIn: [...coverage].sort(), totals,
    weeks: [...weeks.keys()].sort().map(weekOf => ({ weekOf, ...weeks.get(weekOf) })),
  }
}

export function retrospective(state, mark, history, previous, questions) {
  const { opportunities, coverage } = discover(state)
  return {
    checkpoint: mark, comparison: previous === undefined ? null : compareCheckpoints(previous, mark),
    history, coverage, opportunities,
    // Reuse the same inspected graph and the ordinary retrieval boundaries.
    // Keep separate searches and omissions. Repeated matches are not independent evidence.
    ...(questions && { searches: questions.map(question => {
      const { evidence, next } = orientation(state, question)
      return { evidence, next }
    }) }),
    scope: 'Private. Weeks start Monday UTC. Missing evidence means unknown. Commits include maintenance. Activity alone cannot establish use, value or cause.',
  }
}

const band = count => count === 0 ? '0' : count === 1 ? '1' : count < 5 ? '2-4' : count < 10 ? '5-9' : '10+'

// Construct a new result from closed categories. Never return or spread the
// private report, question labels, scope, dates, bindings or host input here.
export function retrospectiveFeedback(state, mark, assessment, history, input) {
  if (input.snapshot !== mark.snapshot) throw new Error('Run the private retrospective again before preparing feedback')
  if (state.issues.some(issue => ['access-invalid', 'project-invalid', 'project-missing', 'bindings-missing'].includes(issue.code))) {
    throw new Error('Check project access before preparing feedback')
  }
  const { stages } = assessment
  const preview = { schema: 'atelier-retrospective-feedback/experimental-v1' }
  if (input.include.includes('setup')) {
    preview.setup = { version: state.summary.version, installed: stages.installed, configured: stages.configured }
  }
  if (input.include.includes('retrieval')) {
    const cases = state.cases
    preview.retrieval = cases?.length ? {
      matched: band(cases.filter(item => item.graph === 'expected-evidence-present').length),
      abstained: band(cases.filter(item => item.graph === 'expected-abstention').length),
      needsReview: band(cases.filter(item => !item.graph.startsWith('expected-')).length),
    } : null
  }
  if (input.include.includes('experience')) {
    const { situated, operationalized, valueProducing, selfSustaining } = stages
    preview.experience = { situated, operationalized, valueProducing, selfSustaining }
  }
  if (input.include.includes('signals')) {
    preview.signals = Object.fromEntries(signals.filter(key => history.totals[key]).map(key => [key, band(history.totals[key])]))
  }
  return { preview, saved: false, sent: false }
}
