import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { buildCanonicalGraph, createGraphFileCache } from '../src/graph/graph.mjs'
import { resolveProjectConfig } from '../src/project/config.mjs'
import { digest, inspectKnowledgePlan } from '../src/knowledge/plan.mjs'
import {
  CONSTRAINT_VIOLATION_CODES,
  DEFAULT_CONSTRAINTS_FILE,
  inspectKnowledgeConstraints,
  knowledgeConstraintFindings,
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

test('the plan binding reads CRLF line endings as LF, so a Windows checkout binds to the same plan, and stale names the current digest', t => {
  const w = gitWorkspace(t)
  w.write(closed())
  const planFile = path.join(w.dir, 'knowledge-plan.json')
  const lf = fs.readFileSync(planFile)
  assert.ok(!lf.includes('\r\n'), 'the template plan is LF')
  const crlf = Buffer.from(lf.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')
  fs.writeFileSync(planFile, crlf)
  // The digest bound on an LF checkout holds for the CRLF copy, in every consumer.
  const check = cli(w.dir, ['knowledge', 'check'])
  assert.equal(check.status, 0, check.stdout)
  assert.equal(JSON.parse(check.stdout).constraints.status, 'satisfied')
  assert.deepEqual(knowledgeConstraintFindings(w.project), [])
  const changed = cli(w.dir, ['check', '--changed', '--json'])
  assert.equal(changed.status, 0, changed.stdout)
  assert.equal(JSON.parse(changed.stdout).verdict, 'ok')
  // A digest of the raw CRLF bytes is not the binding; the stale message names the one that is.
  w.write({ ...closed(), plan: { sha256: digest(crlf) } })
  const report = JSON.parse(cli(w.dir, ['knowledge', 'check']).stdout).constraints
  assert.equal(report.status, 'stale')
  assert.match(report.errors[0], new RegExp(`\\(current plan digest: ${w.sha256}\\)$`))
  // A lone CR is content, not a line ending: it changes the binding.
  fs.writeFileSync(planFile, Buffer.concat([lf.subarray(0, lf.length - 1), Buffer.from('\r\n\r')]))
  w.write(closed())
  assert.equal(JSON.parse(cli(w.dir, ['knowledge', 'check']).stdout).constraints.status, 'stale')
})

test('a constraints symlink is not followed', { skip: process.platform === 'win32' }, t => {
  const w = workspace(t)
  w.write(closed(), 'real.json')
  fs.symlinkSync(path.join(w.dir, 'real.json'), path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  assert.notEqual(cli(w.dir, ['knowledge', 'check']).status, 0)
})

// Phase 2b: gate and label wiring.

const git = (dir, args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
function gitWorkspace(t) {
  const w = workspace(t)
  for (const args of [['init', '-q'], ['config', 'user.email', 'fixture@example.invalid'], ['config', 'user.name', 'Fixture'], ['add', '-A'], ['commit', '-qm', 'seed']]) {
    const run = git(w.dir, args)
    assert.equal(run.status, 0, run.stderr)
  }
  const project = resolveProjectConfig({ cwd: w.dir, argv: ['--project', path.join(w.dir, 'atelier.project.json')] })
  return { ...w, project }
}
const breakTelescope = (dir) => {
  const telescope = path.join(dir, 'records/telescope.md')
  fs.writeFileSync(telescope, fs.readFileSync(telescope, 'utf8').replace('      - "loan:inspection"', '      - "loan:repair-forecast"'))
}

test('gate findings are empty for a workspace that has not opted in, even when its plan is staged', t => {
  const w = gitWorkspace(t)
  assert.deepEqual(knowledgeConstraintFindings(w.project), [])
  const planFile = path.join(w.dir, 'knowledge-plan.json')
  fs.writeFileSync(planFile, fs.readFileSync(planFile, 'utf8').replace('Make supported', 'Make well supported'))
  git(w.dir, ['add', 'knowledge-plan.json'])
  assert.deepEqual(knowledgeConstraintFindings(w.project, { staged: true }), [])
})

test('gate findings report violations as errors and staged rule edits and deletions as warnings', t => {
  const w = gitWorkspace(t)
  w.write({ ...closed(), required: [{ id: 'equipment-needs-inspection', relation: 'loan-check', end: 'from', min: 1 }] })
  assert.deepEqual(knowledgeConstraintFindings(w.project), [])
  breakTelescope(w.dir)
  const violated = knowledgeConstraintFindings(w.project)
  assert.deepEqual(violated.map((f) => [f.severity, f.code]), [['error', 'knowledge-constraint-required-missing'], ['error', 'knowledge-constraint-unmapped-edge']])

  git(w.dir, ['add', DEFAULT_CONSTRAINTS_FILE])
  const staged = knowledgeConstraintFindings(w.project, { staged: true })
  assert.deepEqual(staged.filter((f) => f.severity === 'warning').map((f) => [f.code, f.path]), [['knowledge-rules-changed', DEFAULT_CONSTRAINTS_FILE]])
  git(w.dir, ['commit', '-qm', 'add constraints'])

  git(w.dir, ['rm', '-q', DEFAULT_CONSTRAINTS_FILE])
  const removed = knowledgeConstraintFindings(w.project, { staged: true })
  assert.deepEqual(removed.map((f) => [f.severity, f.code]), [['warning', 'knowledge-constraints-removed']])
})

test('with --staged, a rule file that differs from the index is an error, and inherited Git variables are ignored', t => {
  const w = gitWorkspace(t)
  w.write(closed())
  git(w.dir, ['add', DEFAULT_CONSTRAINTS_FILE])
  git(w.dir, ['commit', '-qm', 'add constraints'])
  breakTelescope(w.dir)
  git(w.dir, ['add', 'records/telescope.md'])

  // Deleted in the working tree only: the staged violation must not pass silently.
  const saved = fs.readFileSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  fs.rmSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  const deleted = knowledgeConstraintFindings(w.project, { staged: true })
  assert.deepEqual(deleted.map((f) => [f.severity, f.code, f.path]), [['error', 'knowledge-rules-unstaged', DEFAULT_CONSTRAINTS_FILE]])
  assert.deepEqual(knowledgeConstraintFindings(w.project), [], 'without --staged the working tree is all there is')

  // Edited in the working tree only.
  fs.writeFileSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE), `${saved.toString('utf8').trimEnd()}\n\n`)
  assert.ok(knowledgeConstraintFindings(w.project, { staged: true }).some((f) => f.code === 'knowledge-rules-unstaged'))
  fs.writeFileSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE), saved)

  // Stat-dirty but identical: not unstaged, and the probe never rewrites the index.
  const future = new Date(Date.now() + 60_000)
  fs.utimesSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE), future, future)
  const indexBefore = fs.readFileSync(path.join(w.dir, '.git/index'))
  assert.ok(!knowledgeConstraintFindings(w.project, { staged: true }).some((f) => f.code === 'knowledge-rules-unstaged'))
  assert.ok(fs.readFileSync(path.join(w.dir, '.git/index')).equals(indexBefore), 'the index is byte-identical')

  // A hook for another repository exports its own Git variables; they are not used here.
  const expected = knowledgeConstraintFindings(w.project, { staged: true }).map((f) => f.code)
  assert.ok(expected.includes('knowledge-constraint-unmapped-edge'))
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-other-repo-'))
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }))
  git(elsewhere, ['init', '-q'])
  const inherited = { GIT_DIR: process.env.GIT_DIR, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE }
  process.env.GIT_DIR = path.join(elsewhere, '.git')
  process.env.GIT_INDEX_FILE = path.join(elsewhere, '.git/index')
  try {
    assert.deepEqual(knowledgeConstraintFindings(w.project, { staged: true }).map((f) => f.code), expected)
  } finally {
    for (const [key, value] of Object.entries(inherited)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('with --staged, a CRLF rule file under core.autocrlf is not reported as unstaged', t => {
  const w = gitWorkspace(t)
  w.write(closed())
  const file = path.join(w.dir, DEFAULT_CONSTRAINTS_FILE)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'))
  git(w.dir, ['add', DEFAULT_CONSTRAINTS_FILE])
  git(w.dir, ['commit', '-qm', 'crlf constraints'])
  git(w.dir, ['config', 'core.autocrlf', 'true'])
  const future = new Date(Date.now() + 60_000)
  fs.utimesSync(file, future, future)
  assert.ok(!knowledgeConstraintFindings(w.project, { staged: true }).some((f) => f.code === 'knowledge-rules-unstaged'))
})

test('with --staged, an untracked plan is flagged when the constraints are tracked, but an untracked constraints draft is not', t => {
  const w = gitWorkspace(t)
  w.write(closed())
  git(w.dir, ['rm', '-q', '--cached', 'knowledge-plan.json'])
  git(w.dir, ['add', DEFAULT_CONSTRAINTS_FILE])
  const staged = knowledgeConstraintFindings(w.project, { staged: true })
  assert.ok(staged.some((f) => f.code === 'knowledge-rules-unstaged' && f.path === 'knowledge-plan.json'), JSON.stringify(staged))

  const draft = gitWorkspace(t)
  draft.write(closed())
  assert.ok(!knowledgeConstraintFindings(draft.project, { staged: true }).some((f) => f.code === 'knowledge-rules-unstaged'), 'a local draft only makes the gate stricter than CI')
})

test('bound constraints that cannot be evaluated because the graph has errors are an error of their own', t => {
  const w = gitWorkspace(t)
  w.write(closed())
  const forecast = path.join(w.dir, 'records/forecast.md')
  fs.writeFileSync(forecast, fs.readFileSync(forecast, 'utf8').replace('status: "active"', 'status: "not-a-status"'))
  assert.ok(knowledgeConstraintFindings(w.project).some((f) => f.severity === 'error' && f.code === 'knowledge-constraints-unevaluated'))
})

test('gate findings refuse a malformed, stale or plan-less constraints document', t => {
  const w = gitWorkspace(t)
  fs.writeFileSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE), '{not json')
  assert.deepEqual(knowledgeConstraintFindings(w.project).map((f) => f.code), ['knowledge-constraints-invalid'])
  w.write(closed())
  const planFile = path.join(w.dir, 'knowledge-plan.json')
  fs.writeFileSync(planFile, fs.readFileSync(planFile, 'utf8').replace('Make supported', 'Make well supported'))
  assert.deepEqual(knowledgeConstraintFindings(w.project).map((f) => f.code), ['knowledge-constraints-stale'])
  fs.rmSync(planFile)
  assert.deepEqual(knowledgeConstraintFindings(w.project).map((f) => f.code), ['knowledge-constraints-unbound'])
})

test('atelier boundary check output is unchanged without constraints and carries their findings with them', t => {
  const w = gitWorkspace(t)
  const direct = spawnSync(process.execPath, ['--input-type=module', '-e', `import { runBoundaryCheckCommand } from ${JSON.stringify(pathToFileURL(path.join(root, 'src/boundary/policy.mjs')).href)}; runBoundaryCheckCommand(['--json'])`], { cwd: w.dir, encoding: 'utf8' })
  const viaCli = cli(w.dir, ['boundary', 'check', '--json'])
  assert.equal(viaCli.stdout, direct.stdout)
  assert.equal(viaCli.status, direct.status)

  w.write(closed())
  breakTelescope(w.dir)
  const blocked = cli(w.dir, ['boundary', 'check', '--json'])
  assert.equal(blocked.status, 1)
  const report = JSON.parse(blocked.stdout)
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((f) => f.code === 'knowledge-constraint-unmapped-edge'))
  assert.ok(report.findings.some((f) => f.code === 'knowledge-constraint-unmapped-edge' && f.node === 'loan:blue-telescope'))
})

test('a bound, violated constraints document labels context and evaluate on stderr without blocking or changing stdout', t => {
  const w = workspace(t)
  breakTelescope(w.dir)
  const question = 'Can the blue telescope be loaned this week?'
  const before = cli(w.dir, ['knowledge', 'context', '--question', question])
  const evalBefore = cli(w.dir, ['knowledge', 'evaluate'])
  w.write(closed())
  const after = cli(w.dir, ['knowledge', 'context', '--question', question])
  assert.equal(after.status, before.status)
  assert.equal(after.stdout, before.stdout)
  assert.equal(Buffer.byteLength(after.stdout), JSON.parse(after.stdout).budget.payloadBytes)
  assert.match(after.stderr, /notice: knowledge constraints violated \(1 violation\(s\)\); run atelier knowledge check/)
  assert.doesNotMatch(before.stderr, /knowledge constraints/)
  const evalAfter = cli(w.dir, ['knowledge', 'evaluate'])
  assert.equal(evalAfter.status, evalBefore.status)
  assert.equal(evalAfter.stdout, evalBefore.stdout)
  assert.match(evalAfter.stderr, /notice: knowledge constraints violated/)
})

test('a dangling constraints symlink refuses instead of reading as not opted in', { skip: process.platform === 'win32' }, t => {
  const w = workspace(t)
  fs.symlinkSync(path.join(w.dir, 'missing.json'), path.join(w.dir, DEFAULT_CONSTRAINTS_FILE))
  assert.notEqual(cli(w.dir, ['knowledge', 'check']).status, 0)
})

test('a plan edit that drops a referenced relation reads as stale, not as a bad reference', () => {
  const rules = doc({ required: [{ id: 'equipment-needs-inspection', relation: 'loan-check', end: 'from', min: 1 }] })
  const edited = { ...plan, relations: plan.relations.filter((relation) => relation.id !== 'loan-check') }
  const report = inspectKnowledgeConstraints({ plan: edited, planSha256: 'b'.repeat(64), constraints: rules, graph: graphOf([scope], []) })
  assert.equal(report.status, 'stale')
  assert.equal(inspectKnowledgeConstraints({ plan: edited, planSha256, constraints: rules, graph: graphOf([scope], []) }).status, 'invalid', 'a current binding with a bad reference is still invalid')
})

test('edgesOutOfScope counts out-of-scope edges under every predicate, not only closed ones', () => {
  const archived = record('loan:old-check', ['inspection'], 'archived')
  const rules = doc({ required: [{ id: 'equipment-needs-inspection', relation: 'loan-check', end: 'from', min: 1 }] })
  const report = inspect(rules, graphOf([scope, archived], [edge('loan:scope', 'depends_on', 'loan:old-check')]))
  assert.deepEqual(codes(report), ['required-missing'], 'an archived partner cannot satisfy a requirement')
  assert.equal(report.counts.edgesOutOfScope, 1)
})

test('knowledge check: top-level ok agrees with the exit code, and an unreadable document is reported beside the plan result', t => {
  const w = workspace(t)
  w.write(closed())
  const telescope = path.join(w.dir, 'records/telescope.md')
  fs.writeFileSync(telescope, fs.readFileSync(telescope, 'utf8').replace('      - "loan:inspection"', '      - "loan:repair-forecast"'))
  const violated = cli(w.dir, ['knowledge', 'check'])
  assert.equal(violated.status, 1)
  assert.equal(JSON.parse(violated.stdout).ok, false)

  for (const content of ['{not json', Buffer.from([0x7b, 0xff, 0x7d]), 'x'.repeat(70 * 1024)]) {
    fs.writeFileSync(path.join(w.dir, DEFAULT_CONSTRAINTS_FILE), content)
    const run = cli(w.dir, ['knowledge', 'check'])
    assert.equal(run.status, 1, run.stderr)
    const output = JSON.parse(run.stdout)
    assert.equal(output.ok, false)
    assert.ok('status' in output, 'the plan result is still reported')
    assert.equal(output.constraints.status, 'invalid')
    assert.match(output.constraints.errors[0], /^knowledge-constraints\.json: /)
  }
})
