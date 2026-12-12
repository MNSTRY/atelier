import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { inspectWorkspace } from '@mnstry/atelier/workspace'

const bin = fileURLToPath(new URL('../bin/atelier.mjs', import.meta.url))
const run = (cwd, args, input) => spawnSync(process.execPath, [bin, ...args], { cwd, input: JSON.stringify(input), encoding: 'utf8' })
const develop = (cwd, input) => inspectWorkspace('develop', { cwd, input }).practice
const sample = {
  situation: 'The club swaps exhibits each month.', goal: 'Spend less time rewriting labels.',
  ambition: 'Offer a self-guided tour.', audience: 'Visitors', decision: 'Curator chooses what to omit.',
  upkeep: 'Ten minutes per exhibit', value: 'Fewer requests for directions',
  examples: [
    { work: 'Check labels', output: 'Spring labels', evidence: 'spring-proof' },
    { work: 'Check labels', output: 'Summer labels', evidence: 'summer-proof' },
  ],
}

function directory(context) {
  const cwd = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'atelier-practice-'))
  context.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  return cwd
}

test('native practice needs neither enrollment nor a demonstration task; CLI and API agree', context => {
  const cwd = directory(context)
  const blank = develop(cwd)
  assert.equal(blank.declared, null)
  assert.deepEqual(blank.opportunities, [])
  assert.match(blank.question, /outcome/)
  const practice = develop(cwd, sample)
  assert.deepEqual(practice.opportunities.map(item => item.kind), ['repeat', 'decision', 'possibility'])
  assert.deepEqual(practice.opportunities[0].evidence, ['spring-proof', 'summer-proof'])
  assert.match(practice.opportunities[2].proposal, /self-guided tour.*Visitors/)
  assert.ok(practice.opportunities.every(item => item.limit === sample.upkeep && item.verify.includes(sample.value) && item.undo))
  const result = run(cwd, ['workspace', 'develop', '--stdin', '--json'], sample)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).practice, practice)
  const text = run(cwd, ['workspace', 'develop', '--stdin'], sample)
  assert.match(text.stdout, /Spring labels.*Summer labels/)
  assert.deepEqual(fs.readdirSync(cwd), [])
})

test('local corrections replace examples, remove claims, reorder possibilities or decline all', context => {
  const cwd = directory(context)
  const previous = develop(cwd, sample).carry
  const corrections = { examples: sample.examples.slice(0, 1), audience: null, preferences: ['possibility', 'decision', 'repeat'] }
  const revised = develop(cwd, { previous, corrections })
  assert.equal(revised.review.status, 'carried')
  assert.deepEqual(revised.opportunities.map(item => item.kind), ['possibility', 'decision'])
  assert.match(revised.question, /Who uses/)
  assert.doesNotMatch(JSON.stringify(revised), /Visitors|summer-proof/)
  assert.deepEqual(previous.account, sample)
  const declined = develop(cwd, { previous: revised.carry, preferences: [] })
  assert.deepEqual(declined.opportunities, [])
  assert.equal(declined.question, null)
  assert.deepEqual(develop(cwd, { previous: declined.carry }).opportunities, [])
  assert.deepEqual(develop(cwd).account, {})
})

test('changed checkpoints withhold earlier local claims; mismatched roots and edited carries fail', context => {
  const cwd = directory(context)
  const previous = develop(cwd, sample).carry
  assert.throws(() => develop(directory(context), { previous }), /location/)
  assert.throws(() => develop(cwd, { previous: { ...previous, account: { ...sample, goal: 'Another goal' } } }), /corrections/)
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'Check audience before preparing a label.\n')
  const result = develop(cwd, { previous, goal: 'Revisit the audience.' })
  assert.equal(result.review.status, 'recheck')
  assert.ok(result.review.changed.includes('instructions'))
  assert.deepEqual(result.account, { goal: 'Revisit the audience.' })
  assert.doesNotMatch(JSON.stringify(result), /Visitors|summer-proof/)
  assert.equal(develop(cwd, { previous: result.carry }).review.status, 'carried')
})

test('plan questions supply context, not claims of repeated work or adoption', context => {
  const temp = directory(context)
  const cwd = path.join(temp, 'work')
  const result = run(temp, ['init', '--template', 'knowledge-workspace', '--target', cwd])
  assert.equal(result.status, 0, result.stderr)
  const practice = develop(cwd)
  assert.match(practice.declared.purpose, /equipment loan/)
  assert.deepEqual(practice.opportunities.map(item => item.kind), ['decision'])
  assert.match(practice.opportunities[0].basis, /plan: loan/)
  assert.ok(practice.opportunities[0].evidence.includes('loan:inspection'))
  assert.deepEqual(practice.account, {})
  assert.deepEqual(develop(cwd, { preferences: [] }).opportunities, [])
})

test('malformed descriptions and duplicate evidence cannot drive suggestions', context => {
  const cwd = directory(context)
  for (const input of [null, [], { adopted: true }, { goal: ' ' }, { corrections: { previous: {} } },
    { examples: [sample.examples[0], sample.examples[0]] }, { examples: [{}] }, { preferences: ['anything'] }]) {
    assert.throws(() => develop(cwd, input))
  }
})
