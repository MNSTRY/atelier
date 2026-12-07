import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAtlasSummary, filterGraphByOriginAndLayer } from '../src/graph-view/atlas-summary.mjs'

test('filterGraphByOriginAndLayer and buildAtlasSummary separate origin, edge layers, unknown endpoints, and review inbox', () => {
  const nodes = [
    { id: 'eq:log', origin: 'human-authored' },
    { id: 'eq:decision', origin: 'human-decision' },
    { id: 'eq:ai-summary', origin: 'machine-summary' },
    { id: 'eq:legacy' },
  ]
  const edges = [
    { source: 'eq:log', target: 'eq:decision', type: 'evidences', declared: true },
    { source: 'eq:log', target: 'eq:ai-summary', type: 'related', declared: false },
    { source: 'eq:decision', target: 'eq:legacy', type: 'supports', declared: true },
    { source: {}, target: {}, type: 'supports', declared: true },
  ]
  const diagnostics = [
    { severity: 'error', code: 'link-target-unresolved', repo: 'eq', message: 'missing file' },
    { severity: 'warning', code: 'unclassified-content', repo: 'eq', message: 'legacy note' },
    { severity: 'warning', code: 'unclassified-content', repo: 'eq', message: 'another note' },
  ]
  const pendingProposals = [
    { id: 'l1', title: 'Shortages first in inventory summaries', scope: { project: 'invented-garden', activity: 'weekly-review' }, evidenceIds: ['o1', 'o2'] },
  ]

  const summary = buildAtlasSummary({ nodes, edges, diagnostics, pendingProposals })
  assert.equal(summary.byOrigin['human-authored'], 1)
  assert.equal(summary.byOrigin['human-decision'], 1)
  assert.equal(summary.byOrigin['machine-summary'], 1)
  assert.equal(summary.byOrigin.unknown, 1)
  assert.deepEqual(summary.byEdgeLayer, { structural: 1, semantic: 2, judgment: 1 })
  assert.equal(summary.inbox.errors.length, 1)
  assert.equal(summary.inbox.warnings.length, 1)
  assert.equal(summary.inbox.warnings[0].count, 2)
  assert.equal(summary.inbox.pendingProposals[0].evidenceCount, 2)

  const humanJudgment = filterGraphByOriginAndLayer(
    { nodes, edges },
    { origins: ['human-authored', 'human-decision'], layers: ['judgment'] },
  )
  assert.deepEqual(humanJudgment.nodes.map((n) => n.id), ['eq:log', 'eq:decision'])
  assert.deepEqual(humanJudgment.edges.map((e) => e.type), ['evidences'])
  assert.equal(humanJudgment.counts.omittedNodes, 2)
  assert.equal(humanJudgment.counts.omittedEdges, 3)
})
