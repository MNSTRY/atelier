import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { inspectWorkspace } from '@mnstry/atelier/workspace'
import { applyInstructionRemove, applyInstructionSync, planInstructionRemove, planInstructionSync } from '../src/instructions/index.mjs'
import { renderToolingBlock, TOOLING_BLOCK_V1 } from '../src/instructions/tooling-block.mjs'

const bin = fileURLToPath(new URL('../bin/atelier.mjs', import.meta.url))
const question = 'Can the blue telescope be loaned this week?'
const run = (cwd, args, input) => spawnSync(process.execPath, [bin, ...args], { cwd, input, encoding: 'utf8' })
const has = (report, code) => report.issues.some(item => item.code === code)

function starter(context) {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'atelier-return-'))
  context.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const cwd = path.join(temp, 'work')
  const result = run(temp, ['init', '--template', 'knowledge-workspace', '--target', cwd])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(spawnSync('git', ['init', '-q', cwd]).status, 0)
  fs.rmSync(path.join(cwd, '.atelier-local'), { recursive: true, force: true })
  return cwd
}

test('native activities reveal handoffs and shared work without parent discovery or enrollment', context => {
  const root = starter(context)
  const cwd = path.join(root, 'records')
  const input = [{ task: 'sort', inputs: ['entries'], output: 'index' }, { task: 'audit', inputs: ['entries', 'index'], output: 'report' }]
  const report = inspectWorkspace('discover', { cwd, input })
  assert.equal(report.workspace.project, 'missing')
  assert.deepEqual(report.discovery.opportunities.items.map(item => item.kind), ['shared-input', 'handoff'])
  assert.throws(() => inspectWorkspace('discover', { cwd, input: [...input, input[0]] }))
  assert.equal(inspectWorkspace('orient', { cwd, project: '..' }).workspace.graph, 'not-checked')
  assert.equal(inspectWorkspace('status', { cwd, project: 'missing.json' }).workspace.project, 'invalid')
  assert.equal(fs.existsSync(path.join(cwd, 'atelier.project.json')), false)
})

test('discovery, grounded orientation and verification share evidence without writing or claiming use', context => {
  const cwd = starter(context)
  const report = inspectWorkspace('verify', { cwd })
  assert.equal(report.ok, true)
  assert.equal(report.lifecycle.stages.operationalized, 'unknown')
  assert.equal(report.lifecycle.stages.valueProducing, 'unknown')
  assert.equal(report.cases.find(item => item.id === 'unknown').graph, 'expected-abstention')
  const { discovery } = inspectWorkspace('discover', { cwd })
  assert.ok(discovery.opportunities.items.some(item => item.kind === 'reuse' && item.source === 'loan:inspection'))
  const result = run(cwd, ['workspace', 'orient', '--stdin', '--json'], JSON.stringify({ question }))
  assert.equal(result.status, 0, result.stderr)
  assert.ok(JSON.parse(result.stdout).orientation.evidence.sources.some(item => item.id === 'loan:inspection'))
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
  assert.equal(fs.existsSync(path.join(cwd, 'atelier-output')), false)
})

test('checkpoints bind to one location, reject altered inputs and detect and recover from stale evidence', context => {
  const cwd = starter(context)
  const input = inspectWorkspace('checkpoint', { cwd })
  assert.ok(!JSON.stringify(input).includes(cwd))
  assert.doesNotMatch(JSON.stringify(input), /loan:|telescope/)
  assert.deepEqual(inspectWorkspace('changes', { cwd, input }).comparison.changed, [])
  assert.throws(() => inspectWorkspace('changes', { cwd: starter(context), input }), /location changed/)
  assert.throws(() => inspectWorkspace('changes', { cwd, input: { ...input, snapshot: 'wrong' } }), /Invalid checkpoint/)
  const file = path.join(cwd, 'records/inspection.md')
  const original = fs.readFileSync(file)
  fs.appendFileSync(file, '\nA second inspection is booked.\n')
  const changes = inspectWorkspace('changes', { cwd, input })
  assert.ok(changes.comparison.changed.includes('sources'))
  assert.ok(has(changes, 'evidence-stale'))
  assert.ok(has(inspectWorkspace('orient', { cwd, question }), 'evidence-stale'))
  assert.equal(run(cwd, ['workspace', 'verify']).status, 1)
  assert.throws(() => inspectWorkspace('review', { cwd, input: observations(input.snapshot) }), /changed/)
  fs.writeFileSync(file, original)
  assert.deepEqual(inspectWorkspace('checkpoint', { cwd }), input)
})

test('access changes invalidate checkpoints; malformed policies and absent roots stop retrieval', context => {
  const cwd = starter(context)
  const input = inspectWorkspace('checkpoint', { cwd })
  const file = path.join(cwd, 'repo-access.v1.json')
  const policy = JSON.parse(fs.readFileSync(file))
  policy.defaultReadBoundary = 'team'
  fs.writeFileSync(file, JSON.stringify(policy))
  assert.ok(inspectWorkspace('changes', { cwd, input }).comparison.changed.includes('access'))
  fs.writeFileSync(file, '{}')
  const report = inspectWorkspace('orient', { cwd, question })
  assert.ok(has(report, 'access-invalid'))
  assert.equal(report.orientation.evidence, null)
  fs.unlinkSync(file)
  assert.ok(has(inspectWorkspace('recover', { cwd }), 'access-invalid'))
  fs.writeFileSync(file, JSON.stringify(policy))
  fs.renameSync(path.join(cwd, 'records'), path.join(cwd, 'offline'))
  assert.ok(has(inspectWorkspace('verify', { cwd }), 'bindings-missing'))
})

test('recovery distinguishes model, sources, adoption and missing setup', context => {
  const cwd = starter(context)
  fs.writeFileSync(path.join(cwd, 'knowledge-constraints.json'), '{}')
  assert.ok(has(inspectWorkspace('verify', { cwd }), 'constraints-invalid'))
  fs.copyFileSync(path.join(cwd, 'records/inspection.md'), path.join(cwd, 'records/duplicate.md'))
  assert.ok(has(inspectWorkspace('recover', { cwd }), 'graph-invalid'))
  fs.writeFileSync(path.join(cwd, 'knowledge-plan.json'), '{')
  assert.ok(has(inspectWorkspace('status', { cwd }), 'plan-invalid'))
  fs.unlinkSync(path.join(cwd, 'knowledge-plan.json'))
  fs.unlinkSync(path.join(cwd, 'atelier.lock.json'))
  const report = inspectWorkspace('recover', { cwd })
  assert.ok(has(report, 'plan-missing') && has(report, 'lock-missing'))
  assert.equal(report.recovery.actions.length, report.issues.length)
  assert.equal(run(cwd, ['workspace', 'orient', '--question', question]).status, 1)
})

test('impact distinguishes dependencies from references and repeated use from distinct items', context => {
  const cwd = starter(context)
  const id = 'loan:inspection'
  const input = ['desk', 'counter'].map(place => ({ source: id, item: 'form', place }))
  const { impact } = inspectWorkspace('impact', { cwd, id, input })
  assert.equal(impact.links.items.length, 2)
  assert.deepEqual(impact.dependents.items, [{ id: 'loan:blue-telescope', via: id }])
  assert.equal(impact.uses.placements, 2)
  assert.equal(impact.uses.distinctItems, 1)
  assert.deepEqual(impact.uses.outsideDeclaredDependencies.items, ['form'])
  assert.equal(inspectWorkspace('impact', { cwd, id }).impact.uses, null)
  assert.equal(inspectWorkspace('impact', { cwd, id: 'absent' }).impact.available, false)
  assert.throws(() => inspectWorkspace('impact', { cwd, id, input: [...input, input[0]] }), /Duplicate/)
})

test('integration previews the existing writer, preserves owner text and stops on edits or duplicate routes', { skip: process.platform === 'win32' }, context => {
  const cwd = starter(context)
  const target = 'AGENTS.md'
  const file = path.join(cwd, target)
  const original = fs.readFileSync(file, 'utf8')
  const options = { workspaceRoot: cwd, targets: [target] }
  const preview = () => inspectWorkspace('integrate', { cwd, target }).integration
  const plan = preview()
  assert.equal(plan.planDigest, planInstructionSync(options).planDigest)
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  applyInstructionSync({ ...options, confirm: plan.planDigest })
  assert.ok(fs.readFileSync(file, 'utf8').includes(plan.block))
  applyInstructionRemove({ ...options, confirm: planInstructionRemove(options).planDigest })
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  fs.appendFileSync(file, renderToolingBlock({ rev: 1, body: TOOLING_BLOCK_V1 }) + '\n')
  assert.ok(has(inspectWorkspace('status', { cwd }), 'instructions-stale'))
  applyInstructionSync({ ...options, confirm: preview().planDigest })
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), '@AGENTS.md\n')
  assert.equal(inspectWorkspace('integrate', { cwd, target: 'CLAUDE.md' }).integration.available, false)
  fs.appendFileSync(file, '\nOwner addition.\n')
  assert.equal(preview().available, true)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('On entry or return', 'Edited entry'))
  assert.equal(preview().available, false)
})

function observations(snapshot) {
  return { snapshot, host: 'editor', understanding: 'confirmed', value: 'better', returnAfterChange: true, recovery: 'independent',
    starts: ['compare', 'resume'].map(task => ({ session: task, task, activation: 'first-request', accepted: true })) }
}

test('private observations separate assisted success, repeated tasks and independent returns', context => {
  const cwd = starter(context)
  const input = observations(inspectWorkspace('verify', { cwd }).snapshot)
  const stages = () => inspectWorkspace('review', { cwd, input }).lifecycle.stages
  assert.equal(stages().selfSustaining, 'reported')
  input.understanding = 'incorrect'
  assert.equal(stages().selfSustaining, 'unknown')
  input.value = 'worse'
  input.recovery = 'assisted'
  assert.equal(stages().selfSustaining, 'needs-review')
  assert.match(inspectWorkspace('review', { cwd, input }).lifecycle.followUp.join(' '), /retire/)
  input.recovery = 'independent'
  input.value = 'better'
  input.understanding = 'confirmed'
  input.starts[0].activation = 'manual'
  assert.equal(stages().operationalized, 'needs-review')
  assert.notEqual(stages().selfSustaining, 'reported')
  input.starts[0].activation = 'open'
  input.starts[0].task = 'resume'
  assert.equal(stages().operationalized, 'unknown')
  input.starts[0].session = 'resume'
  assert.throws(stages, /distinct session/)
})

test('voluntary contributions exclude local context, reject sensitive fields and never send or save', context => {
  const cwd = starter(context)
  const input = { attempt: 'Check a rule', expected: 'A decision', observed: 'An outline', recovery: 'Read the source', request: 'Show the revision' }
  const report = inspectWorkspace('contribute', { input })
  assert.equal(report.sent, false)
  assert.equal(report.saved, false)
  assert.equal(report.preview.environment, undefined)
  assert.throws(() => inspectWorkspace('contribute', { input: { ...input, request: '{"privateKeyJwk":{}}' } }), /refused/)
  assert.throws(() => inspectWorkspace('contribute', { cwd, input }), /Unexpected/)
  assert.equal(run(cwd, ['workspace', 'contribute', '--stdin'], JSON.stringify(input)).status, 0)
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
  assert.equal(run(cwd, ['workspace', 'review', '--stdin'], ' '.repeat(131073)).status, 1)
  assert.equal(run(cwd, ['workspace', 'status', '--json', '--json']).status, 1)
  assert.deepEqual(fs.readFileSync(new URL('../skills/codex/atelier-workspace/SKILL.md', import.meta.url)),
    fs.readFileSync(new URL('../skills/claude/atelier-workspace/SKILL.md', import.meta.url)))
})

test('a retrospective compares the right root and groups evidence without inferring use from activity', context => {
  const cwd = starter(context)
  const before = inspectWorkspace('retrospective', { cwd })
  const previous = before.retrospective.checkpoint
  assert.deepEqual(before.retrospective.history.weeks, [])
  assert.equal(before.retrospective.history.commitTimesProvided, false)
  assert.equal(before.retrospective.comparison, null)
  assert.equal(before.preview, undefined)
  assert.deepEqual(before.lifecycle, inspectWorkspace('review', { cwd }).lifecycle)
  assert.throws(() => inspectWorkspace('retrospective', { cwd: starter(context), input: { previous } }), /location changed/)
  const input = {
    previous, since: '2026-03-08',
    commitTimes: ['2026-03-09', '2026-03-07', '2026-03-08'].map(date => Date.parse(date) / 1000),
    events: [
      { date: '2026-03-09', source: 'work', signal: 'adapted' },
      { date: '2026-03-08', source: 'conversation', signal: 'reused' },
      { date: '2026-03-03', source: 'observation', signal: 'missed' },
    ],
  }
  const result = run(cwd, ['workspace', 'retrospective', '--stdin', '--json'], JSON.stringify(input))
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.deepEqual(report.retrospective.history.weeks, [
    { weekOf: '2026-03-02', commits: 1, reused: 1 }, { weekOf: '2026-03-09', commits: 1, adapted: 1 },
  ])
  assert.deepEqual(report.retrospective.history.observedIn, ['conversation', 'work'])
  assert.deepEqual(report.retrospective.comparison.changed, [])
  assert.equal(report.lifecycle.stages.selfSustaining, 'unknown')
  assert.equal(report.lifecycle.stages.valueProducing, 'unknown')
  fs.appendFileSync(path.join(cwd, 'records/inspection.md'), '\nA new date is pending.\n')
  assert.ok(inspectWorkspace('retrospective', { cwd, input }).retrospective.comparison.changed.includes('sources'))
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
})

test('four weeks of failed attempts and worse results never count as independent practice', context => {
  const cwd = starter(context)
  const review = observations(inspectWorkspace('verify', { cwd }).snapshot)
  review.value = 'worse'
  review.recovery = 'failed'
  const events = ['01', '08', '15', '22'].map((d, i) => {
    review.starts.push({ session: 'trial' + i, task: 'return', activation: 'degraded', accepted: false })
    return { date: '2026-05-' + d, source: 'observation', signal: 'failed' }
  })
  const report = inspectWorkspace('retrospective', { cwd, input: { events, review } })
  assert.equal(report.retrospective.history.weeks.length, 4)
  assert.equal(report.lifecycle.stages.operationalized, 'needs-review')
  assert.equal(report.lifecycle.stages.selfSustaining, 'needs-review')
  assert.equal(report.lifecycle.stages.valueProducing, 'worse')
})

test('feedback is a fresh, opt-in projection without private material or a send route', context => {
  const cwd = starter(context)
  const { snapshot } = inspectWorkspace('retrospective', { cwd })
  const review = { ...observations(snapshot), host: 'private-label' }
  const events = Array.from({ length: 6 }, () => ({ date: '2026-01-05', source: 'conversation', signal: 'corrected', subject: 'atelier' }))
  events.push({ date: '2026-01-05', source: 'work', signal: 'adapted', subject: 'practice' },
    { date: '2026-01-05', source: 'work', signal: 'missed' })
  assert.equal(inspectWorkspace('retrospective', { cwd, input: { events } }).retrospective.history.totals.adapted, 1)
  const input = { snapshot, review, events, include: ['experience', 'signals'] }
  const preview = input => inspectWorkspace('retrospective-feedback', { cwd, input })
  const result = run(cwd, ['workspace', 'retrospective-feedback', '--stdin'], JSON.stringify(input))
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    preview: { schema: 'atelier-retrospective-feedback/experimental-v1', signals: { corrected: '5-9' },
      experience: { situated: 'confirmed', operationalized: 'reported', valueProducing: 'better', selfSustaining: 'reported' } },
    saved: false, sent: false,
  })
  const all = preview({ ...input, include: ['signals', 'setup', 'retrieval', 'experience'] })
  assert.ok(all.preview.retrieval.matched)
  assert.ok(all.preview.setup.version)
  assert.doesNotMatch(JSON.stringify(all), /telescope|snapshot|loan:|private-label|2026|conversation|compare|resume|binding|session|records/)
  assert.ok(!JSON.stringify(all).includes(cwd))
  for (const patch of [{ include: [] }, { include: ['setup', 'setup'] }, { include: ['messages'] }, { text: 'private' },
    { since: '2026-02-30' }, { commitTimes: [-1] }, { events: [{ ...events[0], text: 'private' }] },
    { events: [{ ...events[0], signal: 'private' }] }, { events: [{ ...events[0], source: 'private' }] }]) {
    assert.throws(() => preview({ ...input, ...patch }))
  }
  assert.throws(() => inspectWorkspace('retrospective', { cwd, input }))
  assert.throws(() => preview(undefined))
  assert.equal(run(cwd, ['workspace', 'retrospective-feedback', '--send'], JSON.stringify(input)).status, 1)
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
  fs.appendFileSync(path.join(cwd, 'records/inspection.md'), '\nChanged after review.\n')
  assert.throws(() => preview({ ...input, review: undefined }), /again before preparing/)
})

test('one private note per recipient, with no opening, saving, forwarding or automatic delivery', context => {
  const cwd = starter(context)
  const draft = input => inspectWorkspace('feedback-note', { cwd, input })
  const program = { audience: 'program', message: 'We kept the first exercise & adapted the next one.', recipient: 'learning+team@example.org' }
  const tool = { audience: 'atelier', message: 'I had to repeat my correction.', recipient: 'product@example.net' }
  const a = draft(program), b = draft(tool)
  assert.equal(a.compose, null)
  assert.equal(b.compose, null)
  assert.notEqual(a.reviewDigest, b.reviewDigest)
  assert.equal(draft({ audience: 'program', message: program.message }).preview.recipient, null)
  for (const revised of [tool, { ...program, audience: 'atelier' }, { ...program, message: 'A different observation.' },
    { ...program, recipient: tool.recipient }, { ...program, recipient: undefined }]) {
    assert.throws(() => draft({ ...revised, confirm: a.reviewDigest }), /Review the current/)
  }
  // The approval of one note never unlocks another. Declining both needs no command.
  for (const [note, review, excluded] of [[program, a, tool], [tool, b, program]]) {
    const input = { ...note, confirm: review.reviewDigest }
    const cli = run(cwd, ['workspace', 'feedback-note', '--stdin'], JSON.stringify(input))
    assert.equal(cli.status, 0, cli.stderr)
    const result = JSON.parse(cli.stdout)
    assert.deepEqual(result, draft(input))
    assert.deepEqual(result.preview, review.preview)
    const link = new URL(result.compose)
    assert.equal(link.protocol, 'mailto:')
    assert.equal(decodeURIComponent(link.pathname), note.recipient)
    assert.deepEqual([...link.searchParams], [['subject', review.preview.subject], ['body', note.message]])
    assert.equal(result.sent, false)
    assert.equal(result.saved, false)
    for (const value of [excluded.message, excluded.recipient, 'telescope', 'records/', cwd]) assert.ok(!cli.stdout.includes(value))
    assert.equal(draft(excluded).compose, null)
  }
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
})

test('program notes cannot consume metrics, and Atelier notes bind only selected current aggregates', context => {
  const cwd = starter(context)
  const { snapshot } = inspectWorkspace('retrospective', { cwd })
  const metrics = { snapshot, include: ['signals'], events: [
    { date: '2026-01-01', source: 'work', signal: 'reused', subject: 'practice' },
    { date: '2026-02-02', source: 'conversation', signal: 'corrected', subject: 'atelier' },
  ] }
  const input = { audience: 'atelier', message: 'A prior decision was missed.', recipient: 'kit@example.net', metrics }
  const draft = changes => inspectWorkspace('feedback-note', { cwd, input: { ...input, ...changes } })
  assert.throws(() => draft({ audience: 'program' }), /cannot include/)
  assert.throws(() => draft({ metrics: { ...metrics, notes: 'private' } }))
  const review = draft({})
  const confirm = review.reviewDigest
  const body = review.preview.body
  assert.deepEqual(JSON.parse(body.split('\n\n')[1]), { schema: 'atelier-retrospective-feedback/experimental-v1', signals: { corrected: '1' } })
  assert.ok(!JSON.stringify(review).includes(snapshot))
  const result = draft({ confirm })
  assert.equal(new URL(result.compose).searchParams.get('body').replaceAll('\r\n', '\n'), body)
  assert.throws(() => draft({ confirm, metrics: undefined }))
  assert.throws(() => draft({ confirm, metrics: { ...metrics, include: ['setup'] } }))
  fs.appendFileSync(path.join(cwd, 'records/inspection.md'), '\nA change after the review.\n')
  assert.throws(() => draft({ confirm }), /again before preparing/)
})

test('private notes refuse multi-recipient input, unapproved content and transmission flags', context => {
  const cwd = starter(context)
  const note = { audience: 'program', message: 'One useful change.' }
  for (const recipient of ['one@example.org,two@example.org', 'one@example.org?cc=two@example.org', 'one@example.org\n',
    'one@example.org#copy', 'one%0a@example.org', 'one@example.org;two@example.org', 'bad..name@example.org', 'One <one@example.org>', null]) {
    assert.throws(() => inspectWorkspace('feedback-note', { cwd, input: { ...note, recipient } }))
  }
  for (const extra of [{ audience: 'both' }, { message: 'use person@example.org' }, { message: 'Look at https://example.org/docs' },
    { message: 'line one\nline two' }, { message: 'a'.repeat(1001) }, { message: '' }, { attachment: 'local' }, { cc: [] }, { send: true }]) {
    const result = run(cwd, ['workspace', 'feedback-note', '--stdin'], JSON.stringify({ ...note, ...extra }))
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /person@|example.org|line one|mailto:/)
  }
})

test('check-in identifies one host, follows an import, and only prepares read-only previews', { skip: process.platform === 'win32' }, context => {
  const cwd = starter(context)
  const file = path.join(cwd, 'CLAUDE.md')
  fs.writeFileSync(file, '@AGENTS.md\n')
  const check = profile => inspectWorkspace('check-in', { cwd, profile })
  const initial = fs.readdirSync(cwd)
  for (const profile of ['codex', 'claude']) {
    const result = run(cwd, ['workspace', 'check-in', '--profile', profile, '--json'])
    assert.equal(result.status, 0, result.stderr)
    const { checkIn, workspace } = JSON.parse(result.stdout)
    assert.equal(workspace.graph, 'not-checked')
    assert.equal(checkIn.status, 'preview')
    assert.equal(checkIn.skill, 'skills/' + profile + '/atelier-workspace/SKILL.md')
    assert.deepEqual(checkIn.previews[0], ['instructions', 'sync', '--target', 'AGENTS.md', '--json'])
    assert.equal(checkIn.previews.length, 2)
    for (const args of checkIn.previews) {
      assert.ok(!args.includes('--apply') && !args.includes('--confirm'))
      const plan = JSON.parse(run(cwd, args).stdout)
      assert.equal(plan.applyAllowed, true)
      if (args[0] === 'skills') assert.equal(plan.target.path, profile === 'codex' ? '.agents/skills' : '.claude/skills')
    }
  }
  assert.deepEqual(fs.readdirSync(cwd), initial)
  assert.throws(() => check('automatic'))
  assert.throws(() => check(undefined))
  assert.throws(() => inspectWorkspace('status', { cwd, profile: 'claude' }))
  fs.writeFileSync(file, '@AGENTS.md\n' + renderToolingBlock())
  assert.equal(check('claude').checkIn.status, 'blocked')
  assert.deepEqual(check('claude').checkIn.previews, [])
  fs.rmSync(file)
  assert.equal(check('claude').checkIn.status, 'blocked')
  fs.rmSync(path.join(cwd, 'atelier.lock.json'))
  assert.deepEqual(check('codex').checkIn.previews, [])
})

test('a private retrospective searches multiple leads on one graph and never passes them to feedback', context => {
  const cwd = starter(context)
  const questions = [question, 'What were the conditions of the inspection?', 'xqzzwunrelated']
  const runReview = input => inspectWorkspace('retrospective', { cwd, input })
  const baseline = runReview({})
  const result = run(cwd, ['workspace', 'retrospective', '--stdin', '--json'], JSON.stringify({ questions }))
  assert.equal(result.status, 0, result.stderr)
  const { snapshot, retrospective } = JSON.parse(result.stdout)
  assert.equal(snapshot, baseline.snapshot)
  assert.deepEqual(retrospective.checkpoint, baseline.retrospective.checkpoint)
  assert.equal(retrospective.searches.length, 3)
  for (const [i, { evidence }] of retrospective.searches.entries()) {
    assert.deepEqual(evidence, inspectWorkspace('orient', { cwd, input: { question: questions[i] } }).orientation.evidence)
    assert.equal(evidence.budget.providerCalls, 0)
    assert.equal(evidence.censusSha256, retrospective.searches[0].evidence.censusSha256)
  }
  assert.ok(retrospective.searches[0].evidence.sources.some(source => source.id === 'loan:inspection'))
  assert.equal(retrospective.searches[2].evidence.sources.length, 0)
  const metrics = { snapshot, include: ['setup'] }
  const feedback = input => inspectWorkspace('retrospective-feedback', { cwd, input })
  assert.throws(() => feedback({ ...metrics, questions }), /Unexpected retrospective fields/)
  assert.doesNotMatch(JSON.stringify(feedback(metrics)), /telescope|loan:|xqzz|searches|question/)
  for (const bad of [[], questions.concat('fourth'), [question, ' ' + question], [null], [' '], ['x'.repeat(1001)], question]) {
    assert.throws(() => runReview({ questions: bad }), /private questions/)
  }
  fs.writeFileSync(path.join(cwd, 'repo-access.v1.json'), '{}')
  const unavailable = runReview({ questions })
  assert.ok(has(unavailable, 'access-invalid'))
  assert.ok(unavailable.retrospective.searches.every(search => search.evidence === null))
  assert.equal(fs.existsSync(path.join(cwd, '.atelier-local')), false)
})

test('a managed profile checks actual instructions and skills independently of graph checks and fresh host use', { skip: process.platform === 'win32' }, context => {
  const cwd = starter(context)
  const inspect = profile => inspectWorkspace('retrospective', { cwd, input: { profile } })
  assert.throws(() => inspect('unrecognized'))
  assert.equal(inspectWorkspace('verify', { cwd }).ok, true)
  const initial = inspect('codex')
  assert.equal(initial.lifecycle.stages.configured, 'needs-review')
  assert.deepEqual(initial.workspace.instructions.managed, { profile: 'codex', instructions: 'absent', skills: 'needs-sync' })
  assert.ok(!fs.existsSync(path.join(cwd, '.agents')))
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), '@AGENTS.md\n')
  const options = { workspaceRoot: cwd, targets: ['AGENTS.md'] }
  applyInstructionSync({ ...options, confirm: planInstructionSync(options).planDigest })
  const install = args => {
    const plan = JSON.parse(run(cwd, [...args, '--json']).stdout)
    assert.equal(plan.applyAllowed, true)
    const result = run(cwd, [...args, '--apply', '--confirm', plan.planDigest])
    assert.equal(result.status, 0, result.stderr)
  }
  install(['skills', 'sync'])
  const setup = () => inspectWorkspace('check-in', { cwd, profile: 'codex' }).checkIn
  assert.equal(setup().status, 'current')
  assert.deepEqual(setup().previews, [])
  const current = inspect('codex')
  assert.equal(current.ok, true)
  assert.equal(current.lifecycle.stages.configured, 'mechanical-checks-passed')
  assert.equal(current.lifecycle.stages.operationalized, 'unknown')
  assert.equal(current.lifecycle.stages.selfSustaining, 'unknown')
  assert.equal(inspect('claude').lifecycle.stages.configured, 'needs-review')
  install(['skills', 'sync', '--source', fileURLToPath(new URL('../skills/claude', import.meta.url)), '--target', '.claude/skills'])
  assert.equal(inspect('claude').ok, true)
  const input = { profile: 'codex', snapshot: current.snapshot, include: ['setup'] }
  assert.equal(inspectWorkspace('retrospective-feedback', { cwd, input }).preview.setup.configured, 'mechanical-checks-passed')
  const local = path.join(cwd, '.agents/skills/atelier-workspace/SKILL.md')
  fs.appendFileSync(local, '\nMy addition.\n')
  assert.equal(setup().status, 'blocked')
  assert.deepEqual(setup().previews, [])
  const edited = inspect('codex')
  assert.equal(edited.workspace.instructions.managed.skills, 'blocked')
  assert.equal(edited.lifecycle.stages.configured, 'needs-review')
  assert.throws(() => inspectWorkspace('retrospective-feedback', { cwd, input }), /again before preparing/)
  assert.match(fs.readFileSync(local, 'utf8'), /My addition/)
  assert.equal(inspect('claude').ok, true)
})
