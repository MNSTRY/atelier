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
