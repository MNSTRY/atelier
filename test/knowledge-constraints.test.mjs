import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { buildCanonicalGraph, createGraphFileCache } from '../src/graph/graph.mjs'
import { resolveProjectConfig } from '../src/project/config.mjs'
import { digest, inspectKnowledgePlan } from '../src/knowledge/plan.mjs'
import {
  CONSTRAINT_VIOLATION_CODES,
  DEFAULT_CONSTRAINTS_FILE,
  inspectKnowledgeConstraints,
  readKnowledgeConstraints,
  validateKnowledgeConstraints,
} from '../src/knowledge/constraints.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const cli = (cwd, args) => spawnSync(process.execPath, [path.join(root, 'bin/atelier.mjs'), ...args], { cwd, encoding: 'utf8' })
const plan = JSON.parse(fs.readFileSync(path.join(root, 'templates/knowledge-workspace/knowledge-plan.json'), 'utf8'))
const planSha256 = 'a'.repeat(64)

// Invented records over the equipment-loans starter plan:
// depends_on equipment -> inspection (loan-check), related inspection -> forecast.
const record = (id, concepts = [], status = 'active') => ({ id, status, tags: concepts.map((concept) => `concept:${concept}`) })
const edge = (source, type, target, declared = true) => ({ source, target, type, declared })
const graphOf = (nodes, edges) => ({ nodes, edges, errors: [] })
const doc = (rules = {}) => ({ schema: 'atelier-knowledge-constraints@v1', plan: { sha256: planSha256 }, scope: { statuses: ['active'] }, ...rules })
const closed = (overrides = {}) => ({ predicates: [{ predicate: 'depends_on', closure: 'closed', untagged: 'refuse', external: 'unevaluated', ...overrides }] })
const inspect = (constraints, graph) => inspectKnowledgeConstraints({ plan, planSha256, constraints, graph })
const codes = (report) => report.violations.map((violation) => violation.code)

const scope = record('loan:scope', ['equipment'])
const check = record('loan:check', ['inspection'])
const note = record('loan:note', ['forecast'])

test('a mapped edge under a closed predicate is satisfied', () => {
  const report = inspect(doc(closed()), graphOf([scope, check], [edge('loan:scope', 'depends_on', 'loan:check')]))
  assert.equal(report.ok, true)
  assert.equal(report.status, 'satisfied')
  assert.equal(report.counts.edgesEvaluated, 1)
})

test('an unmapped edge under a closed predicate is refused; the same edge is fine while the predicate is open', () => {
  const graph = graphOf([scope, check, note], [edge('loan:scope', 'depends_on', 'loan:note'), edge('loan:check', 'depends_on', 'loan:scope')])
  assert.equal(inspect(doc(), graph).ok, true)
  const report = inspect(doc(closed()), graph)
  assert.equal(report.status, 'violated')
  assert.deepEqual(codes(report), ['unmapped-edge', 'unmapped-edge'])
  assert.deepEqual(report.violations.map((violation) => violation.record), ['loan:check', 'loan:scope'])
  // The existing plan check stays silent about it: this is the gap being closed.
  const coverage = inspectKnowledgePlan(plan, graphOf([scope, check, note].map((node) => ({ ...node, extension: 'md' })), [edge('loan:scope', 'depends_on', 'loan:check'), ...graph.edges]))
  assert.ok(coverage.warnings.every((warning) => !/loan:note/.test(warning)))
})

test('a record with several concept tags satisfies a closed predicate if any pairing matches', () => {
  const both = record('loan:both', ['forecast', 'equipment'])
  const report = inspect(doc(closed()), graphOf([both, check], [edge('loan:both', 'depends_on', 'loan:check')]))
  assert.equal(report.ok, true)
})

test('an untagged endpoint follows the stated disposition and removing a tag does not evade a refusal', () => {
  const bare = record('loan:bare')
  const graph = graphOf([scope, bare], [edge('loan:scope', 'depends_on', 'loan:bare')])
  const refused = inspect(doc(closed({ untagged: 'refuse' })), graph)
  assert.deepEqual(codes(refused), ['untagged-endpoint'])
  const allowed = inspect(doc(closed({ untagged: 'allow' })), graph)
  assert.equal(allowed.ok, true)
  assert.equal(allowed.counts.edgesUntaggedAllowed, 1)
  assert.equal(allowed.counts.edgesEvaluated, 0)
  const untaggedSource = graphOf([bare, check], [edge('loan:bare', 'depends_on', 'loan:check')])
  assert.deepEqual(codes(inspect(doc(closed()), untaggedSource)), ['untagged-endpoint'])
})

test('an external target is counted as unevaluated, or refused, and never reported as satisfied', () => {
  const graph = graphOf([scope], [edge('loan:scope', 'depends_on', 'elsewhere:thing')])
  const unevaluated = inspect(doc(closed({ external: 'unevaluated' })), graph)
  assert.equal(unevaluated.ok, true)
  assert.equal(unevaluated.counts.edgesUnevaluatedExternal, 1)
  assert.equal(unevaluated.counts.edgesEvaluated, 0)
  assert.deepEqual(codes(inspect(doc(closed({ external: 'refuse' })), graph)), ['external-target'])
})

test('records outside the status scope are neither violations nor counted, and the report says how many', () => {
  const archived = record('loan:old', ['forecast'], 'archived')
  const graph = graphOf([scope, archived, check], [edge('loan:scope', 'depends_on', 'loan:old'), edge('loan:old', 'depends_on', 'loan:scope')])
  const report = inspect(doc(closed()), graph)
  assert.equal(report.ok, true)
  assert.equal(report.counts.recordsOutOfScope, 1)
  assert.equal(report.counts.edgesOutOfScope, 2)
  const widened = inspect({ ...doc(closed()), scope: { statuses: ['active', 'archived'] } }, graph)
  assert.deepEqual(codes(widened), ['unmapped-edge', 'unmapped-edge'])
})

test('a required relation is checked for every in-scope record at the named end', () => {
  const second = record('loan:tripod', ['equipment'])
  const rules = { required: [{ id: 'equipment-needs-inspection', relation: 'loan-check', end: 'from', min: 1 }] }
  const graph = graphOf([scope, second, check], [edge('loan:scope', 'depends_on', 'loan:check')])
  const report = inspect(doc(rules), graph)
  assert.deepEqual(codes(report), ['required-missing'])
  assert.equal(report.violations[0].record, 'loan:tripod')
  assert.equal(report.violations[0].id, 'equipment-needs-inspection')
  graph.edges.push(edge('loan:tripod', 'depends_on', 'loan:check'))
  assert.equal(inspect(doc(rules), graph).ok, true)

  const toEnd = { required: [{ id: 'inspection-is-used', relation: 'loan-check', end: 'to', min: 1 }] }
  const unused = record('loan:spare-check', ['inspection'])
  assert.deepEqual(inspect(doc(toEnd), graphOf([scope, check, unused], [edge('loan:scope', 'depends_on', 'loan:check')])).violations.map((v) => v.record), ['loan:spare-check'])
})

test('a requirement is not satisfied by an archived partner, an external target, a wrong-concept partner or an undeclared edge', () => {
  const rules = { required: [{ id: 'need', relation: 'loan-check', end: 'from', min: 1 }] }
  const archived = record('loan:old-check', ['inspection'], 'archived')
  for (const edges of [
    [edge('loan:scope', 'depends_on', 'loan:old-check')],
    [edge('loan:scope', 'depends_on', 'elsewhere:check')],
    [edge('loan:scope', 'depends_on', 'loan:note')],
    [edge('loan:scope', 'depends_on', 'loan:check', false)],
    [edge('loan:scope', 'supports', 'loan:check')],
  ]) {
    assert.deepEqual(codes(inspect(doc(rules), graphOf([scope, check, note, archived], edges))), ['required-missing'], JSON.stringify(edges))
  }
})

test('a limit counts distinct in-scope partners for one mapping only', () => {
  const second = record('loan:check-2', ['inspection'])
  const rules = { limits: [{ id: 'one-current-inspection', relation: 'loan-check', end: 'from', max: 1 }] }
  const one = graphOf([scope, check, second, note], [
    edge('loan:scope', 'depends_on', 'loan:check'),
    edge('loan:scope', 'depends_on', 'loan:check'),
    edge('loan:scope', 'depends_on', 'loan:note'),
  ])
  assert.equal(inspect(doc(rules), one).ok, true, 'duplicates and other-concept targets do not count')
  one.edges.push(edge('loan:scope', 'depends_on', 'loan:check-2'))
  const report = inspect(doc(rules), one)
  assert.deepEqual(codes(report), ['limit-exceeded'])
  assert.match(report.violations[0].message, /at most 1 .* found 2/)
})

test('exclusive concept tags may not appear together on one in-scope record', () => {
  const rules = { exclusive: [{ id: 'equipment-or-inspection', concepts: ['equipment', 'inspection'] }] }
  const both = record('loan:both', ['inspection', 'equipment'])
  const report = inspect(doc(rules), graphOf([scope, check, both], []))
  assert.deepEqual(codes(report), ['exclusive-tags'])
  assert.match(report.violations[0].message, /equipment and inspection/)
  assert.equal(inspect(doc(rules), graphOf([{ ...both, status: 'archived' }], [])).ok, true)
  assert.equal(inspect(doc(rules), graphOf([record('loan:mixed', ['equipment', 'forecast'])], [])).ok, true)
})

test('constraints bound to a different plan are stale and refuse', () => {
  const report = inspectKnowledgeConstraints({ plan, planSha256: 'b'.repeat(64), constraints: doc(closed()), graph: graphOf([scope, check], []) })
  assert.equal(report.ok, false)
  assert.equal(report.status, 'stale')
  assert.deepEqual(report.violations, [])
})

test('an invalid graph leaves constraints unevaluated rather than satisfied', () => {
  const report = inspect(doc(closed()), { nodes: [], edges: [], errors: ['broken'] })
  assert.equal(report.ok, false)
  assert.equal(report.status, 'unevaluated')
})

test('referential validation refuses unknown relations, unknown concepts, duplicates and a closed predicate with no mapping', () => {
  const cases = [
    [{ required: [{ id: 'r', relation: 'no-such', end: 'from', min: 1 }] }, /unknown relation/],
    [{ limits: [{ id: 'l', relation: 'no-such', end: 'to', max: 1 }] }, /unknown relation/],
    [{ exclusive: [{ id: 'x', concepts: ['equipment', 'no-such'] }] }, /unknown concept/],
    [{ required: [{ id: 'same', relation: 'loan-check', end: 'from', min: 1 }], limits: [{ id: 'same', relation: 'loan-check', end: 'from', max: 1 }] }, /duplicate constraint id/],
    [{ predicates: [closed().predicates[0], closed().predicates[0]] }, /duplicate closed predicate/],
    [closed({ predicate: 'supersedes' }), /has no mapping in the plan/],
  ]
  for (const [rules, pattern] of cases) {
    assert.match(validateKnowledgeConstraints(doc(rules), plan).join('\n'), pattern)
    const report = inspect(doc(rules), graphOf([], []))
    assert.equal(report.status, 'invalid')
    assert.equal(report.ok, false)
  }
  assert.deepEqual(validateKnowledgeConstraints(doc(closed()), plan), [])
  assert.match(validateKnowledgeConstraints({ ...doc(), enforce: true }, plan).join('\n'), /additional property enforce/)
})

test('violations are sorted, use registered codes, and inputs are never mutated', () => {
  const rules = { ...closed(), required: [{ id: 'need', relation: 'loan-check', end: 'from', min: 1 }], exclusive: [{ id: 'x', concepts: ['equipment', 'inspection'] }] }
  const nodes = [record('loan:z', ['equipment']), record('loan:a', ['equipment', 'inspection']), note]
  const edges = [edge('loan:z', 'depends_on', 'loan:note'), edge('loan:a', 'depends_on', 'loan:note')]
  const constraints = doc(rules)
  const graph = graphOf(nodes, edges)
  const before = JSON.stringify({ constraints, graph, plan })
  const first = inspect(constraints, graph)
  assert.equal(JSON.stringify({ constraints, graph, plan }), before)
  assert.deepEqual(inspect(constraints, graphOf([...nodes].reverse(), [...edges].reverse())), first)
  assert.ok(first.violations.every((violation) => CONSTRAINT_VIOLATION_CODES.includes(violation.code)))
  assert.deepEqual(codes(first), [...codes(first)].sort())
})

function workspace(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-constraints-'))
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }))
  const dir = path.join(temporary, 'workspace')
  const initialized = cli(root, ['init', '--template', 'knowledge-workspace', '--target', dir])
  assert.equal(initialized.status, 0, initialized.stderr)
  const sha256 = digest(fs.readFileSync(path.join(dir, 'knowledge-plan.json')))
  const write = (rules, name = DEFAULT_CONSTRAINTS_FILE) =>
    fs.writeFileSync(path.join(dir, name), `${JSON.stringify({ schema: 'atelier-knowledge-constraints@v1', plan: { sha256 }, scope: { statuses: ['active'] }, ...rules }, null, 2)}\n`)
  return { dir, sha256, write }
}

test('a workspace with no constraints document gets the same check output as before, with no constraints key', t => {
  const w = workspace(t)
  const run = cli(w.dir, ['knowledge', 'check'])
  assert.equal(run.status, 0, run.stderr)
  const result = JSON.parse(run.stdout)
  assert.equal('constraints' in result, false)
  assert.doesNotMatch(run.stderr, /experimental/)
  const project = resolveProjectConfig({ cwd: w.dir, argv: ['--project', path.join(w.dir, 'atelier.project.json')] })
  assert.equal(readKnowledgeConstraints(project), null)
  const expected = inspectKnowledgePlan(JSON.parse(fs.readFileSync(path.join(w.dir, 'knowledge-plan.json'), 'utf8')), buildCanonicalGraph(project, { fileCache: createGraphFileCache() }))
  assert.deepEqual(result, JSON.parse(JSON.stringify(expected)))
})

test('knowledge check evaluates a bound constraints document: satisfied exits 0, violated exits 1', t => {
  const w = workspace(t)
  const rules = { ...closed(), required: [{ id: 'equipment-needs-inspection', relation: 'loan-check', end: 'from', min: 1 }] }
  w.write(rules)
  const ok = cli(w.dir, ['knowledge', 'check'])
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)
  assert.match(ok.stderr, /knowledge constraints are experimental/)
  const satisfied = JSON.parse(ok.stdout).constraints
  assert.equal(satisfied.status, 'satisfied')
  assert.match(satisfied.sha256, /^[0-9a-f]{64}$/)

  const telescope = path.join(w.dir, 'records/telescope.md')
  fs.writeFileSync(telescope, fs.readFileSync(telescope, 'utf8').replace('      - "loan:inspection"', '      - "loan:repair-forecast"'))
  const bad = cli(w.dir, ['knowledge', 'check'])
  assert.equal(bad.status, 1)
  const violated = JSON.parse(bad.stdout).constraints
  assert.equal(violated.status, 'violated')
  assert.deepEqual(violated.violations.map((violation) => violation.code), ['required-missing', 'unmapped-edge'])

  fs.rmSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  const rolledBack = cli(w.dir, ['knowledge', 'check'])
  assert.equal('constraints' in JSON.parse(rolledBack.stdout), false, 'removing the document is the whole rollback')
})

test('a plan edit makes bound constraints stale; an explicit --constraints file must exist', t => {
  const w = workspace(t)
  w.write(closed(), 'other-constraints.json')
  const named = cli(w.dir, ['knowledge', 'check', '--constraints', 'other-constraints.json'])
  assert.equal(named.status, 0, named.stderr)
  assert.equal(JSON.parse(named.stdout).constraints.status, 'satisfied')
  assert.notEqual(cli(w.dir, ['knowledge', 'check', '--constraints', 'missing.json']).status, 0)
  assert.notEqual(cli(w.dir, ['knowledge', 'check', '--constraints']).status, 0)
  assert.notEqual(cli(w.dir, ['knowledge', 'context', '--question', 'x', '--constraints', 'other-constraints.json']).status, 0)

  const planFile = path.join(w.dir, 'knowledge-plan.json')
  fs.writeFileSync(planFile, fs.readFileSync(planFile, 'utf8').replace('Make supported equipment loan decisions', 'Make well supported equipment loan decisions'))
  const stale = cli(w.dir, ['knowledge', 'check', '--constraints', 'other-constraints.json'])
  assert.equal(stale.status, 1)
  assert.equal(JSON.parse(stale.stdout).constraints.status, 'stale')
})

test('a constraints symlink is not followed', { skip: process.platform === 'win32' }, t => {
  const w = workspace(t)
  w.write(closed(), 'real.json')
  fs.symlinkSync(path.join(w.dir, 'real.json'), path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  assert.notEqual(cli(w.dir, ['knowledge', 'check']).status, 0)
})
