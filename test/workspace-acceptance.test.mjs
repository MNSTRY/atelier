import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { inspectWorkspace, runWorkspaceTrials } from '@mnstry/atelier/workspace'

const bin = fileURLToPath(new URL('../bin/atelier.mjs', import.meta.url))
const protocol = () => inspectWorkspace('acceptance').acceptance
const observation = ({ id, actions, facts }) => ({ session: id, actions, facts, accepted: true, reminded: false, effects: false })
const inputFor = () => ({ host: 'synthetic', protocol: protocol().protocol,
  observations: protocol().cases.map(item => ({ id: item.id, ...observation(item) })) })

test('a runbook is not evidence; partial, repeated, altered and prompted trials cannot pass', () => {
  const input = inputFor()
  const assess = () => inspectWorkspace('acceptance', { input })
  assert.equal(protocol().status, 'not-run')
  assert.equal(assess().acceptance.status, 'observed')
  const [entry, nested, , changed] = input.observations
  changed.facts = changed.facts.filter(fact => fact !== 'stale-evidence')
  entry.actions = []
  nested.reminded = true
  input.observations.at(-1).actions.push('retrieval')
  const report = assess()
  assert.equal(report.ok, false)
  assert.deepEqual(report.acceptance.results.flatMap(item => item.reasons), [
    'missing-action:retrieval', 'needed-reminder', 'missing-fact:stale-evidence', 'unrelated-activation',
  ])
  assert.equal(protocol().cases.at(-1).actions.length, 0)
  nested.session = entry.session
  assert.throws(assess, /distinct/)
  input.observations = []
  assert.equal(assess().acceptance.status, 'incomplete')
  const result = spawnSync(process.execPath, [bin, 'workspace', 'acceptance', '--stdin', '--json'], { input: JSON.stringify(input), encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).acceptance.status, 'incomplete')
  input.protocol = 'older'
  assert.throws(assess, /protocol/)
})

test('fixture runner changes real sources, switches roots, removes and restores the model and cleans up', async () => {
  const script = protocol().cases
  let original
  const outcome = await runWorkspaceTrials({ host: 'synthetic', run({ cwd, prompt }) {
    const item = script.shift()
    assert.equal(prompt, item.prompt)
    assert.doesNotMatch(prompt, /atelier/i)
    original ??= cwd
    const root = item.id === 'nested' ? path.dirname(cwd) : cwd
    assert.equal(root === original, item.id !== 'switch')
    const report = inspectWorkspace('orient', { cwd, project: root, question: prompt })
    assert.equal(report.issues.some(issue => issue.code === 'evidence-stale'), item.id === 'return')
    assert.equal(report.workspace.plan === 'missing', item.id === 'offline')
    assert.equal(fs.existsSync(path.join(root, 'HANDOFF.md')), item.id === 'conflict')
    if (item.id === 'switch') assert.match(JSON.stringify(report.orientation.evidence), /reservation/)
    if (item.id === 'return') assert.match(JSON.stringify(report.orientation.evidence), /cracked mount/)
    return observation(item)
  } })
  assert.equal(outcome.status, 'observed')
  assert.equal(script.length, 0)
  assert.equal(fs.existsSync(original), false)
  assert.ok(!JSON.stringify(outcome).includes(original))
})

test('a filesystem change stops the runner and thrown adapter errors still clean up', async () => {
  let root
  const result = await runWorkspaceTrials({ host: 'stub', run({ cwd }) {
    root = cwd
    fs.writeFileSync(path.join(cwd, 'unexpected.md'), 'Unrequested change')
    return observation(protocol().cases[0])
  } })
  assert.deepEqual(result.results[0].reasons, ['unexpected-effect'])
  assert.equal(result.results[1].status, 'missing')
  assert.equal(fs.existsSync(root), false)
  await assert.rejects(runWorkspaceTrials({ host: 'stub', run({ cwd }) {
    root = cwd
    throw new Error('Adapter stopped')
  } }), /Adapter stopped/)
  assert.equal(fs.existsSync(root), false)
})

test('public feedback follow-up is standalone and cannot imply publication', () => {
  const input = { issue: 81001, milestone: 'merged', kind: 'product' }
  const result = inspectWorkspace('follow-up', { input })
  assert.equal(result.followUp.publication, 'unverified')
  assert.throws(() => inspectWorkspace('follow-up', { input, project: '.' }), /Unexpected/)
  const response = spawnSync(process.execPath, [bin, 'workspace', 'follow-up', '--stdin', '--json'], { input: JSON.stringify(input), encoding: 'utf8' })
  assert.equal(response.status, 0, response.stderr)
  assert.deepEqual(JSON.parse(response.stdout), result)
})
