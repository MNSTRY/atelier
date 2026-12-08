import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  REPO_ACCESS_SCHEMA,
  VALID_STATUSES,
  buildKnowledgeGraph,
  validateKnowledgeGraph,
  validateSourceSidecar,
} from '../src/graph/knowledge-graph.mjs'
import {
  assertZeroUnclassifiedLeak,
  buildPrivateQuarantineInventory,
  evaluateRecipientByteTaint,
  reportCrossSurfaceStaleness,
  resolveSupersessionChains,
} from '../src/graph-view/index.mjs'
import { createKnowledgeContext } from '../src/knowledge/context.mjs'
import { digest } from '../src/knowledge/plan.mjs'
import { canProjectNode, projectGraph } from '../src/projection/policy.mjs'

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
}

function buildDemoGraph(repoRoot, readBoundary = 'private') {
  const result = buildKnowledgeGraph({
    workspaceRoot: path.dirname(repoRoot),
    repoEntries: [{ name: 'demo', path: repoRoot }],
    repoAccessConfig: {
      schema: REPO_ACCESS_SCHEMA,
      defaultReadBoundary: readBoundary,
      repos: { demo: { readBoundary } },
    },
  })
  return { ok: result.ok, errors: result.errors, ...result.workspaceGraph }
}

test('Gate B Seam 1: recipient-byte taint gate catches all 9 reference forms, 2-hop transitive taint, and whole-artifact refusal without echoing raw canaries', () => {
  const secretCanary = 'SOL-PRIV-CANARY-9911-ALPHA'
  const graph = {
    nodes: [
      { id: 'sol:p01', path: 'private/p01.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p02', path: 'private/p02.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p03', path: 'private/p03.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p04', path: 'private/p04.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p05', path: 'private/p05.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p06', path: 'private/p06.md', audience: 'sensitive', classification: 'classified', status: 'active' },
      { id: 'sol:p07', path: 'private/p07.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p08', path: 'private/p08.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:p09', path: 'private/p09.md', audience: 'private', classification: 'classified', status: 'active' },
      { id: 'sol:m05', path: 'workspace/m05.md', audience: 'public', classification: 'classified', status: 'active', relations: { depends_on: ['sol:p01'] } },
      { id: 'sol:m08', path: 'workspace/m08.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m11', path: 'workspace/m11.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m14', path: 'workspace/m14.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m17', path: 'workspace/m17.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m20', path: 'workspace/m20.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m23', path: 'workspace/m23.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m26', path: 'workspace/m26.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m29', path: 'workspace/m29.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m31', path: 'workspace/m31.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:m32', path: 'workspace/m32.md', audience: 'public', classification: 'classified', status: 'active' },
      { id: 'sol:clean', path: 'workspace/clean.md', audience: 'public', classification: 'classified', status: 'active' },
    ],
    edges: [
      { source: 'sol:m05', target: 'sol:p01', type: 'depends_on', declared: true },
    ],
  }

  const artifacts = [
    { id: 'sol:m05', path: 'workspace/m05.md', bytes: '# M05\nClean body but declared depends_on private node.' },
    { id: 'sol:m08', path: 'workspace/m08.md', bytes: '# M08\nSee [inline](../private/p02.md) for intake notes.' },
    { id: 'sol:m11', path: 'workspace/m11.md', bytes: '# M11\nSee [ref][r1].\n\n[r1]: ../private/p03.md\n' },
    { id: 'sol:m14', path: 'workspace/m14.md', bytes: '# M14\nLinked via [[p04]] wikilink.' },
    { id: 'sol:m17', path: 'workspace/m17.md', bytes: '# M17\nEmbedded via ![[p05]] transclusion.' },
    { id: 'sol:m20', path: 'workspace/m20.md', bytes: ['# M20\nInherited header ', 'token', ': `copied_from: priv_case_', 'token', '_X99`.\n'].join('') },
    { id: 'sol:m23', path: 'workspace/m23.md', bytes: `# M23\nMentions sol:p06 and raw canary ${secretCanary} in body.\n` },
    { id: 'sol:m26', path: 'workspace/m26.md', bytes: '# M26\nUndeclared bare path ../private/p07.md in plain prose.' },
    { id: 'sol:m29', path: 'workspace/m29.md', bytes: '# M29\nREQUIRED SAFETY PREREQUISITE: Cannot safely execute without ../private/p08.md.' },
    { id: 'sol:m31', path: 'workspace/m31.md', bytes: '# M31\nPublic overview that links to [details](./m32.md).' },
    { id: 'sol:m32', path: 'workspace/m32.md', bytes: '# M32\nRefers to ../private/p09.md directly.' },
    { id: 'sol:clean', path: 'workspace/clean.md', bytes: '# Clean\nPurely public guide with no private references.' },
  ]

  const report = evaluateRecipientByteTaint({
    graph,
    target: 'public',
    artifacts,
    privateCanaryPatterns: [/SOL-PRIV-[A-Z0-9-]+/],
  })

  assert.equal(report.ok, false)
  assert.equal(report.summary.scanned, 12)
  assert.equal(report.summary.allowed, 1)
  assert.equal(report.summary.blocked, 11)
  assert.equal(report.summary.directTaint, 10)
  assert.equal(report.summary.transitiveTaint, 1)
  assert.equal(report.summary.wholeArtifactRefusals, 1)

  const byId = new Map(report.decisions.map((d) => [d.id, d]))
  assert.equal(byId.get('sol:clean').disposition, 'allow')
  assert.equal(byId.get('sol:m29').disposition, 'refuse-whole-artifact')
  assert.equal(byId.get('sol:m31').taintKind, 'transitive')
  assert.deepEqual(
    byId.get('sol:m31').findings.find((f) => f.kind === 'transitive-taint')?.chain,
    ['sol:m31', 'sol:m32'],
  )

  // Raw canary string must NEVER appear verbatim in the gate report
  assert.equal(JSON.stringify(report).includes(secretCanary), false)
  assert.ok(byId.get('sol:m23').findings.some((f) => f.kind === 'private-canary-in-recipient-bytes' && f.redactedDigest?.length === 12))
})

test('Gate B Seam 2: multi-hop supersession chains, cycle safety, cross-surface staleness, and context ranking promotion', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-gate-b-sup-'))
  try {
    writeFiles(root, {
      'docs/r1-v1.md': `---
title: Breath Hold Cadence v1
summary: Breath hold cadence initial protocol six seconds hold duration guidance.
tags: [concept:cadence]
kg:
  id: demo:r1-v1
  type: policy
  domain: method
  lifecycle: superseded
  status: active
  audience: public
  origin: human-authored
  relations: {}
---
# Breath Hold Cadence v1
Hold for 2 seconds.
`,
      'docs/r1-v2.md': `---
title: Breath Hold Cadence v2
summary: Breath hold cadence second revision.
tags: [concept:cadence]
kg:
  id: demo:r1-v2
  type: policy
  domain: method
  lifecycle: superseded
  status: superseded
  audience: public
  origin: human-decision
  relations:
    supersedes: [demo:r1-v1]
---
# Breath Hold Cadence v2
Hold for 4 seconds.
`,
      'docs/r1-v3.md': `---
title: Breath Hold Cadence v3
summary: Breath hold cadence third revision.
tags: [concept:cadence]
kg:
  id: demo:r1-v3
  type: policy
  domain: method
  lifecycle: superseded
  status: superseded
  audience: public
  origin: human-decision
  relations:
    supersedes: [demo:r1-v2]
---
# Breath Hold Cadence v3
Hold for 5 seconds.
`,
      'docs/r1-v4.md': `---
title: Final Cadence Ruling
summary: Authoritative 6-second rule.
tags: [concept:cadence]
kg:
  id: demo:r1-v4
  type: decision
  domain: method
  lifecycle: active
  status: active
  audience: public
  origin: human-decision
  relations:
    supersedes: [demo:r1-v3]
---
# Final Cadence Ruling
Hold for 6 seconds.
`,
    })

    const graph = buildDemoGraph(root, 'private')
    assert.equal(graph.ok, true, `expected superseded markdown status to validate cleanly: ${graph.errors.join('; ')}`)

    // 4-hop resolution
    const chains = resolveSupersessionChains(graph)
    assert.equal(chains.governingById['demo:r1-v1'].governingId, 'demo:r1-v4')
    assert.equal(chains.governingById['demo:r1-v1'].hops, 3)
    assert.deepEqual(chains.governingById['demo:r1-v1'].chain, ['demo:r1-v1', 'demo:r1-v2', 'demo:r1-v3', 'demo:r1-v4'])
    assert.deepEqual(chains.governingIds, ['demo:r1-v4'])
    assert.equal(chains.activeButSuperseded.length, 1)
    assert.equal(chains.activeButSuperseded[0].id, 'demo:r1-v1')

    // Cycle safety
    const cyclic = resolveSupersessionChains({
      nodes: [
        { id: 'c:a', status: 'active', classification: 'classified' },
        { id: 'c:b', status: 'active', classification: 'classified' },
      ],
      edges: [
        { source: 'c:a', target: 'c:b', type: 'supersedes', declared: true },
        { source: 'c:b', target: 'c:a', type: 'supersedes', declared: true },
      ],
    })
    assert.deepEqual(cyclic.cycles, [['c:a', 'c:b']])

    // Cross-surface staleness detection
    const staleness = reportCrossSurfaceStaleness(graph, {
      surfaceBindings: [
        { surfaceId: 'web-card-r1', surfaceType: 'web', pinnedNodeId: 'demo:r1-v2' },
        { surfaceId: 'shopify-guide-r1', surfaceType: 'shopify', pinnedNodeId: 'demo:r1-v1' },
        { surfaceId: 'email-prep-r1', surfaceType: 'email', pinnedNodeId: 'demo:r1-v4' },
      ],
    })
    assert.equal(staleness.ok, false)
    assert.equal(staleness.staleCount, 2)
    assert.deepEqual(staleness.staleBindings.map((b) => [b.surfaceId, b.governingId]), [
      ['shopify-guide-r1', 'demo:r1-v4'],
      ['web-card-r1', 'demo:r1-v4'],
    ])
    assert.deepEqual(staleness.currentBindings.map((b) => b.surfaceId), ['email-prep-r1'])

    // Context assembly promotes terminal governing v4 over lexically richer stale v1
    const project = { repos: [{ name: 'demo', path: root, external: false }] }
    const plan = { budget: { maxContextBytes: 65536, maxDocuments: 4, maxSourceBytes: 16384 } }
    const planSha256 = digest(JSON.stringify(plan))
    const cache = {
      files: new Map(
        graph.nodes.map((node) => {
          const raw = fs.readFileSync(path.join(root, node.path))
          return [`${node.repo}\u0000${node.path}`, { digest: digest(raw) }]
        }),
      ),
    }
    const packet = createKnowledgeContext({
      project,
      plan,
      sha256: planSha256,
      graph,
      cache,
      question: 'breath hold cadence protocol six seconds duration guidance',
      mode: 'graph',
    })
    assert.deepEqual(packet.sources.map((s) => s.id), ['demo:r1-v4'])
    assert.ok(packet.sources[0].reasons.includes('superseding-authority'))
    assert.ok(packet.omissions.some((o) => o.id === 'demo:r1-v1' && o.reason === 'superseded'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('Gate B Seam 2b: frozen VALID_STATUSES & v1 sidecar refuse superseded while v2 sidecar accepts superseded', () => {
  assert.equal(VALID_STATUSES.has('superseded'), false)

  const base = {
    asset: 'guide.pdf',
    title: 'Guide',
    summary: 'PDF guide',
    tags: ['guide'],
    kg: {
      id: 'demo:guide',
      type: 'pdf',
      domain: 'ops',
      lifecycle: 'superseded',
      status: 'superseded',
      audience: 'team',
      relations: {},
    },
  }
  const v1Errors = validateSourceSidecar({ schema: 'mnstry.source-sidecar@v1', ...base }, 'guide.pdf')
  assert.ok(v1Errors.some((e) => e.includes('kg.status "superseded" is invalid')))

  const v2Errors = validateSourceSidecar({ schema: 'mnstry.source-sidecar@v2', ...base }, 'guide.pdf')
  assert.deepEqual(v2Errors, [])

  const graphErrors = validateKnowledgeGraph([
    {
      id: 'demo:guide',
      repo: 'demo',
      path: 'guide.pdf',
      extension: 'pdf',
      kgType: 'pdf',
      status: 'superseded',
      audience: 'team',
      hasSidecar: true,
      sidecar: 'guide.pdf.kg.json',
      sidecarSchema: 'mnstry.source-sidecar@v2',
      sidecarSchemaErrors: [],
      relations: {},
    },
  ], [])
  assert.deepEqual(graphErrors, [])
})

test('Gate B Seam 3: 12 unclassified plain Markdown files are inventoried in private quarantine with zero public/context leak', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-gate-b-quarantine-'))
  try {
    const files = {
      'docs/public-guide.md': `---
title: Public Welcome Guide
summary: Public welcome guide.
tags: [welcome]
kg:
  id: demo:public-guide
  type: guide
  domain: public
  lifecycle: active
  status: active
  audience: public
  relations: {}
---
# Public Welcome Guide
Welcome!
`,
    }
    for (let i = 1; i <= 12; i += 1) {
      files[`inbox/note-${String(i).padStart(2, '0')}.md`] = `# Raw Inbox Note ${i}\nUnclassified draft with welcome keyword.\n`
    }
    writeFiles(root, files)

    const graph = buildDemoGraph(root, 'private')
    assert.equal(graph.ok, true)

    const inventory = buildPrivateQuarantineInventory(graph)
    assert.equal(inventory.ok, true)
    assert.equal(inventory.quarantinedCount, 12)
    assert.ok(inventory.entries.every((e) => e.audience === 'private' && e.quarantined === true))

    // Even if a caller tampers with audience on an unclassified node, canProjectNode refuses non-local projection
    const tamperedVerdict = canProjectNode({ id: 'demo:tampered', audience: 'public', classification: 'unclassified' }, 'public')
    assert.equal(tamperedVerdict.ok, false)
    assert.ok(tamperedVerdict.reasons.includes('unclassified-quarantined'))

    const projected = projectGraph(graph, { target: 'public' })
    assert.deepEqual(projected.nodes.map((n) => n.id), ['demo:public-guide'])

    const project = { repos: [{ name: 'demo', path: root, external: false }] }
    const plan = { budget: { maxContextBytes: 65536, maxDocuments: 8, maxSourceBytes: 16384 } }
    const planSha256 = digest(JSON.stringify(plan))
    const cache = {
      files: new Map(
        graph.nodes.map((node) => {
          const raw = fs.readFileSync(path.join(root, node.path))
          return [`${node.repo}\u0000${node.path}`, { digest: digest(raw) }]
        }),
      ),
    }
    const packet = createKnowledgeContext({
      project,
      plan,
      sha256: planSha256,
      graph,
      cache,
      question: 'welcome draft inbox note',
      mode: 'graph',
    })
    assert.deepEqual(packet.sources.map((s) => s.id), ['demo:public-guide'])

    const leakCheck = assertZeroUnclassifiedLeak({ graph, projectedGraph: projected, contextPacket: packet })
    assert.equal(leakCheck.ok, true)
    assert.equal(leakCheck.quarantinedCount, 12)
    assert.deepEqual(leakCheck.leakedIds, [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
