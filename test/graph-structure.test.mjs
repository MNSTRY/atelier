import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildGraph } from '../src/graph/graph.mjs'
import { inspectGraphStructure, ORDERING_PREDICATES, STRUCTURE_FINDING_CODES } from '../src/graph/structure.mjs'
import { resolveProjectConfig } from '../src/project/config.mjs'
import { makeSampleProject } from './helpers/sample-project.mjs'

const cli = fileURLToPath(new URL('../bin/atelier.mjs', import.meta.url))
const node = (id, status = 'active') => ({ id, status })
const edge = (source, type, target, declared = true) => ({ source, target, type, declared })
const codes = (findings) => findings.map((finding) => finding.code)

test('a clean graph has no structural findings', () => {
  const graph = { nodes: [node('a'), node('b')], edges: [edge('a', 'depends_on', 'b')] }
  assert.deepEqual(inspectGraphStructure(graph), [])
  assert.deepEqual(inspectGraphStructure({}), [])
  assert.deepEqual(inspectGraphStructure(null), [])
})

test('a relation back to the same record is reported once per predicate', () => {
  const graph = { nodes: [node('a')], edges: [edge('a', 'related', 'a'), edge('a', 'related', 'a'), edge('a', 'supports', 'a')] }
  const findings = inspectGraphStructure(graph)
  assert.deepEqual(codes(findings), ['self-relation', 'self-relation'])
  assert.deepEqual(findings.map((finding) => finding.predicate), ['related', 'supports'])
  assert.ok(findings.every((finding) => finding.severity === 'warning'))
})

test('a cycle among ordering predicates is reported once with sorted members', () => {
  for (const predicate of ORDERING_PREDICATES) {
    const graph = {
      nodes: [node('c'), node('a'), node('b'), node('d')],
      edges: [edge('a', predicate, 'b'), edge('b', predicate, 'c'), edge('c', predicate, 'a'), edge('c', predicate, 'd')],
    }
    const cycles = inspectGraphStructure(graph).filter((finding) => finding.code === 'relation-cycle')
    assert.equal(cycles.length, 1, predicate)
    assert.deepEqual(cycles[0].nodes, ['a', 'b', 'c'])
    assert.equal(cycles[0].predicate, predicate)
  }
})

test('mutual links on non-ordering predicates are not cycles', () => {
  for (const predicate of ['related', 'supports', 'evidences', 'implements', 'contradicts']) {
    const graph = { nodes: [node('a'), node('b')], edges: [edge('a', predicate, 'b'), edge('b', predicate, 'a')] }
    assert.deepEqual(inspectGraphStructure(graph), [], predicate)
  }
})

test('a cycle that mixes predicates is not reported', () => {
  const graph = { nodes: [node('a'), node('b')], edges: [edge('a', 'depends_on', 'b'), edge('b', 'belongs_to', 'a')] }
  assert.deepEqual(inspectGraphStructure(graph), [])
})

test('a superseded record that is still active is reported; an archived one is not', () => {
  const active = { nodes: [node('new'), node('old')], edges: [edge('new', 'supersedes', 'old')] }
  const findings = inspectGraphStructure(active)
  assert.deepEqual(codes(findings), ['superseded-active'])
  assert.deepEqual(findings[0].nodes, ['old', 'new'])

  const archived = { nodes: [node('new'), node('old', 'archived')], edges: [edge('new', 'supersedes', 'old')] }
  assert.deepEqual(inspectGraphStructure(archived), [])
  const draftSuccessor = { nodes: [node('new', 'draft'), node('old')], edges: [edge('new', 'supersedes', 'old')] }
  assert.deepEqual(inspectGraphStructure(draftSuccessor), [])
})

test('edges with declared unset (canonical ordinary links) are not treated as declared', () => {
  const graph = { nodes: [node('a'), node('b')], edges: [{ source: 'a', target: 'a', type: 'links_to' }, { source: 'a', target: 'b', type: 'depends_on' }, { source: 'b', target: 'a', type: 'depends_on' }] }
  assert.deepEqual(inspectGraphStructure(graph), [])
})

test('external targets and undeclared edges are skipped', () => {
  const graph = {
    nodes: [node('a'), node('b')],
    edges: [edge('a', 'depends_on', 'external:thing'), edge('a', 'depends_on', 'b', false), edge('b', 'depends_on', 'a', false)],
  }
  assert.deepEqual(inspectGraphStructure(graph), [])
})

test('findings are deterministic and the input graph is never mutated', () => {
  const build = (edges) => ({ nodes: [node('a'), node('b'), node('c')], edges })
  const edges = [edge('b', 'supersedes', 'a'), edge('a', 'supersedes', 'b'), edge('c', 'related', 'c'), edge('a', 'depends_on', 'a')]
  const forward = build(edges)
  const snapshot = JSON.stringify(forward)
  const first = inspectGraphStructure(forward)
  assert.equal(JSON.stringify(forward), snapshot)
  assert.deepEqual(inspectGraphStructure(build([...edges].reverse())), first)
  assert.ok(first.every((finding) => STRUCTURE_FINDING_CODES.includes(finding.code)))
  assert.deepEqual(codes(first), [...codes(first)].sort())
})

test('a long dependency chain does not overflow the cycle walk', () => {
  const size = 20000
  const nodes = Array.from({ length: size }, (_, i) => node(`n${i}`))
  const edges = Array.from({ length: size - 1 }, (_, i) => edge(`n${i}`, 'depends_on', `n${i + 1}`))
  assert.deepEqual(inspectGraphStructure({ nodes, edges }), [])
  edges.push(edge(`n${size - 1}`, 'depends_on', 'n0'))
  const findings = inspectGraphStructure({ nodes, edges })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].nodes.length, size)
})

function withSelfRelation(sample) {
  const readme = path.join(sample.dir, 'content/README.md')
  const text = fs.readFileSync(readme, 'utf8').replace(/\r\n?/g, '\n')
  const next = text.replace('  relations:\n', '  relations:\n    related: "sample-workspace:readme"\n')
  assert.notEqual(next, text, 'fixture README must declare relations')
  fs.writeFileSync(readme, next)
}

test('atelier graph prints structural warnings without changing artifact bytes or exit code', (t) => {
  const sample = makeSampleProject(t)
  const args = [cli, 'graph', `--project=${sample.config}`]
  const clean = spawnSync(process.execPath, args, { cwd: sample.dir, encoding: 'utf8' })
  assert.equal(clean.status, 0, clean.stderr)
  assert.doesNotMatch(clean.stderr, /points back to the same record/)

  withSelfRelation(sample)
  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const graph = buildGraph(project)
  assert.deepEqual(graph.errors, [])
  assert.deepEqual(codes(inspectGraphStructure(graph)), ['self-relation'])
  assert.ok(graph.diagnostics.every((item) => !STRUCTURE_FINDING_CODES.includes(item.code)), 'findings must not enter the artifact')

  const warned = spawnSync(process.execPath, args, { cwd: sample.dir, encoding: 'utf8' })
  assert.equal(warned.status, 0, warned.stderr)
  assert.match(warned.stderr, /warning: sample-workspace:readme: declared related relation points back to the same record/)
  const artifact = fs.readFileSync(project.graphPath, 'utf8')
  assert.equal(artifact, `${JSON.stringify(graph, null, 2)}\n`)
  assert.doesNotMatch(artifact, /self-relation|points back/)

  const checked = spawnSync(process.execPath, [...args, '--check'], { cwd: sample.dir, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr)
  assert.match(checked.stderr, /points back to the same record/)
})
