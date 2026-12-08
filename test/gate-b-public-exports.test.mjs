import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import * as rootApi from '@mnstry/atelier'
import * as knowledgeApi from '@mnstry/atelier/knowledge'
import * as taintGateApi from '@mnstry/atelier/projection/taint-gate'
import * as supersessionApi from '@mnstry/atelier/knowledge/supersession'
import * as quarantineApi from '@mnstry/atelier/knowledge/quarantine'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))

test('Gate B public subpaths are declared and resolve with expected symbols', () => {
  assert.equal(pkg.exports['./projection/taint-gate'], './src/projection/taint-gate.mjs')
  assert.equal(pkg.exports['./knowledge/supersession'], './src/knowledge/supersession.mjs')
  assert.equal(pkg.exports['./knowledge/quarantine'], './src/knowledge/quarantine.mjs')
  assert.equal(
    pkg.exports['./contracts/knowledge-source-sidecar.v1.schema.json'],
    './contracts/knowledge-source-sidecar.v1.schema.json',
  )
  assert.equal(
    pkg.exports['./contracts/knowledge-source-sidecar.v2.schema.json'],
    './contracts/knowledge-source-sidecar.v2.schema.json',
  )

  assert.equal(typeof taintGateApi.evaluateRecipientByteTaint, 'function')
  assert.equal(typeof supersessionApi.resolveSupersessionChains, 'function')
  assert.equal(typeof supersessionApi.reportCrossSurfaceStaleness, 'function')
  assert.equal(typeof quarantineApi.buildPrivateQuarantineInventory, 'function')
  assert.equal(typeof quarantineApi.assertZeroUnclassifiedLeak, 'function')

  assert.equal(knowledgeApi.resolveSupersessionChains, supersessionApi.resolveSupersessionChains)
  assert.equal(knowledgeApi.reportCrossSurfaceStaleness, supersessionApi.reportCrossSurfaceStaleness)
  assert.equal(knowledgeApi.buildPrivateQuarantineInventory, quarantineApi.buildPrivateQuarantineInventory)
  assert.equal(knowledgeApi.assertZeroUnclassifiedLeak, quarantineApi.assertZeroUnclassifiedLeak)

  assert.equal(rootApi.evaluateRecipientByteTaint, taintGateApi.evaluateRecipientByteTaint)
  assert.equal(rootApi.resolveSupersessionChains, supersessionApi.resolveSupersessionChains)
  assert.equal(rootApi.reportCrossSurfaceStaleness, supersessionApi.reportCrossSurfaceStaleness)
  assert.equal(rootApi.buildPrivateQuarantineInventory, quarantineApi.buildPrivateQuarantineInventory)
  assert.equal(rootApi.assertZeroUnclassifiedLeak, quarantineApi.assertZeroUnclassifiedLeak)
})

test('Gate B public exports execute clean end-to-end taint, supersession, and quarantine checks', () => {
  const graph = {
    nodes: [
      { id: 'doc:old', audience: 'public', status: 'superseded', classification: 'classified', path: 'docs/old.md' },
      { id: 'doc:new', audience: 'public', status: 'active', classification: 'classified', path: 'docs/new.md' },
      { id: 'doc:priv', audience: 'private', status: 'active', classification: 'classified', path: 'private/secret.md' },
      { id: 'doc:raw', audience: 'private', classification: 'unclassified', path: 'inbox/unclassified.md' },
    ],
    edges: [
      { source: 'doc:new', target: 'doc:old', type: 'supersedes', declared: true },
    ],
  }

  const chains = supersessionApi.resolveSupersessionChains(graph)
  assert.equal(chains.governingById['doc:old'].governingId, 'doc:new')

  const staleness = supersessionApi.reportCrossSurfaceStaleness(graph, {
    target: 'public',
    surfaceBindings: [{ surfaceId: 'web:home', surfaceType: 'web', pinnedNodeId: 'doc:old' }],
  })
  assert.equal(staleness.ok, false)
  assert.equal(staleness.staleCount, 1)
  assert.equal(staleness.staleBindings[0].governingId, 'doc:new')

  const inventory = quarantineApi.buildPrivateQuarantineInventory(graph)
  assert.equal(inventory.ok, true)
  assert.equal(inventory.quarantinedCount, 1)
  assert.equal(inventory.entries[0].id, 'doc:raw')

  const leakCheck = quarantineApi.assertZeroUnclassifiedLeak({
    graph,
    projectedGraph: { target: 'public', nodes: [{ id: 'doc:new', path: 'docs/new.md' }], edges: [] },
  })
  assert.equal(leakCheck.ok, true)

  const taint = taintGateApi.evaluateRecipientByteTaint({
    graph,
    target: 'public',
    artifacts: [
      { id: 'doc:new', path: 'docs/new.md', bytes: '# New\nSee [[doc:priv]] for details.' },
    ],
  })
  assert.equal(taint.ok, false)
  assert.equal(taint.summary.blocked, 1)
})

test('source-sidecar v1 and v2 JSON schemas resolve as valid exported schema contracts', async () => {
  const v1 = JSON.parse(readFileSync(join(packageRoot, 'contracts', 'knowledge-source-sidecar.v1.schema.json'), 'utf8'))
  const v2 = JSON.parse(readFileSync(join(packageRoot, 'contracts', 'knowledge-source-sidecar.v2.schema.json'), 'utf8'))
  assert.equal(v1.properties.schema.const, 'mnstry.source-sidecar@v1')
  assert.equal(v2.properties.schema.const, 'mnstry.source-sidecar@v2')
})
