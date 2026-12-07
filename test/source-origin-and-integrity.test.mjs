import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  VALID_SOURCE_ORIGINS,
  buildKnowledgeGraph,
  edgeLayer,
  resolveNodeOrigin,
  summarizeDiagnostics,
} from '../src/graph/knowledge-graph.mjs'
import { buildCanonicalGraph, unresolvedLinkErrors } from '../src/graph/graph.mjs'
import { createKnowledgeContext } from '../src/knowledge/context.mjs'
import { digest } from '../src/knowledge/plan.mjs'
import { commandProject, resolveProjectConfig } from '../src/project/config.mjs'
import { makeSampleProject } from './helpers/sample-project.mjs'

const bin = path.resolve(import.meta.dirname, '..', 'bin', 'atelier.mjs')

function makeSyntheticWorkspace(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-origin-integrity-'))
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'atelier.project.json'),
    JSON.stringify({
      schema: 'mnstry.atelier-project@v1',
      workspaceRoot: '.',
      repos: [{ name: 'studio', path: '.', readBoundary: 'private' }],
      graphPath: 'atelier-graph.json',
    }, null, 2),
  )
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf8')
  }
  return dir
}

test('kg.origin validates closed vocabulary and defaults omitted origin to unknown via resolveNodeOrigin', () => {
  const dir = makeSyntheticWorkspace({
    'docs/essay.md': `---
title: Studio Essay
summary: Owner-authored reflection on lighting calibration.
tags: [concept:note]
kg:
  id: studio:essay
  type: document
  status: active
  audience: private
  origin: human-authored
---

# Studio Essay

Owner-authored reflection on lighting calibration.
`,
    'docs/summary.md': `---
title: Automated Calibration Summary
summary: Machine-generated summary of calibration logs.
tags: [concept:note]
kg:
  id: studio:summary
  type: document
  status: active
  audience: private
  origin: machine-summary
---

# Automated Calibration Summary

Machine-generated summary of calibration logs.
`,
    'docs/unattributed.md': `---
title: Legacy Note
summary: Calibration note without declared authorship.
tags: [concept:note]
kg:
  id: studio:unattributed
  type: document
  status: active
  audience: private
---

# Legacy Note

Calibration note without declared authorship.
`,
  })

  try {
    const result = buildKnowledgeGraph({
      workspaceRoot: dir,
      repoEntries: [{ name: 'studio', path: dir }],
      repoAccessConfig: { schema: 'mnstry.repo-access@v1', defaultReadBoundary: 'private', repos: { studio: { readBoundary: 'private' } } },
    })
    assert.equal(result.ok, true, result.errors.join('\n'))
    const byId = new Map(result.workspaceGraph.nodes.map((n) => [n.id, n]))
    assert.equal(byId.get('studio:essay').origin, 'human-authored')
    assert.equal(resolveNodeOrigin(byId.get('studio:essay')), 'human-authored')
    assert.equal(byId.get('studio:summary').origin, 'machine-summary')
    assert.equal(Object.hasOwn(byId.get('studio:unattributed'), 'origin'), false)
    assert.equal(resolveNodeOrigin(byId.get('studio:unattributed')), 'unknown')
    assert.equal(VALID_SOURCE_ORIGINS.has('human-decision'), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('invalid kg.origin fails graph validation', () => {
  const dir = makeSyntheticWorkspace({
    'docs/bad-origin.md': `---
title: Bad Origin
summary: Invalid origin value.
kg:
  id: studio:bad
  type: document
  status: active
  audience: private
  origin: guessed-by-model
---

Body.
`,
  })

  try {
    const result = buildKnowledgeGraph({
      workspaceRoot: dir,
      repoEntries: [{ name: 'studio', path: dir }],
      repoAccessConfig: { schema: 'mnstry.repo-access@v1', defaultReadBoundary: 'private', repos: { studio: { readBoundary: 'private' } } },
    })
    assert.equal(result.ok, false)
    assert.ok(result.errors.some((err) => err.includes('invalid kg.origin "guessed-by-model"')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('edgeLayer separates structural, semantic, and judgment edges and summarizeDiagnostics groups warnings', () => {
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'related', declared: false }), 'structural')
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'related', declared: true, origin: 'ordinary-link' }), 'structural')
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'supports', declared: true }), 'semantic')
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'evidences', declared: true }), 'judgment')
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'supersedes', declared: true }), 'judgment')
  assert.equal(edgeLayer({ source: 'a', target: 'b', type: 'contradicts', declared: true }), 'judgment')

  const summary = summarizeDiagnostics([
    { severity: 'warning', code: 'unclassified-content', repo: 'studio', message: 'first' },
    { severity: 'warning', code: 'unclassified-content', repo: 'studio', message: 'second' },
    { severity: 'error', code: 'link-target-unresolved', repo: 'studio', message: 'missing file' },
  ])
  assert.deepEqual(summary, [
    { severity: 'error', code: 'link-target-unresolved', repo: 'studio', count: 1, sampleMessage: 'missing file' },
    { severity: 'warning', code: 'unclassified-content', repo: 'studio', count: 2, sampleMessage: 'first' },
  ])
})

test('createKnowledgeContext filters by source origins and preserves origin provenance on selected sources', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(
    path.join(sample.dir, 'content/owner.md'),
    `---
title: Calibration Perspective
summary: Owner-authored perspective on lamp calibration.
tags: [concept:note]
kg:
  id: sample-workspace:owner
  type: document
  status: active
  audience: private
  origin: human-authored
---

# Calibration Perspective

Owner-authored perspective on lamp calibration.
`,
  )
  fs.writeFileSync(
    path.join(sample.dir, 'content/machine.md'),
    `---
title: Calibration Log Summary
summary: Machine summary on lamp calibration.
tags: [concept:note]
kg:
  id: sample-workspace:machine
  type: document
  status: active
  audience: private
  origin: machine-summary
---

# Calibration Log Summary

Machine summary on lamp calibration.
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const graph = buildCanonicalGraph(project)
  assert.equal(graph.ok, true)
  const contentRoot = project.repos[0].path
  const cache = {
    files: new Map(
      graph.nodes
        .filter((node) => node.extension === 'md')
        .map((node) => {
          const raw = fs.readFileSync(path.join(contentRoot, node.path))
          return [`${node.repo}\u0000${node.path}`, { digest: digest(raw) }]
        }),
    ),
  }
  const plan = { budget: { maxDocuments: 5, maxSourceBytes: 65536, maxContextBytes: 65536 } }
  const planSha256 = digest(JSON.stringify(plan))

  const allPacket = createKnowledgeContext({
    project,
    plan,
    sha256: planSha256,
    graph,
    cache,
    question: 'lamp calibration',
    mode: 'lexical',
  })
  assert.equal(allPacket.sources.length, 2)

  const humanOnly = createKnowledgeContext({
    project,
    plan,
    sha256: planSha256,
    graph,
    cache,
    question: 'lamp calibration',
    mode: 'lexical',
    origins: ['human-authored'],
  })
  assert.deepEqual(
    humanOnly.sources.map((s) => ({ id: s.id, origin: s.origin })),
    [{ id: 'sample-workspace:owner', origin: 'human-authored' }],
  )

  assert.throws(
    () =>
      createKnowledgeContext({
        project,
        plan,
        sha256: planSha256,
        graph,
        cache,
        question: 'lamp calibration',
        origins: ['not-a-valid-origin'],
      }),
    /origins must be a non-empty list/,
  )
})

test('unresolvedLinkErrors and atelier graph --strict-links fail on missing local Markdown targets', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(
    path.join(sample.dir, 'content/guide.md'),
    `---
title: Shared Guide
summary: Points to a missing local checklist.
kg:
  id: sample-workspace:guide
  type: guide
  status: active
  audience: private
---

# Shared Guide

See [missing checklist](./missing-checklist.md) before shipping.
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /link-target-unresolved/)
  assert.match(errors[0], /missing-checklist\.md/)

  assert.throws(() => {
    execFileSync(process.execPath, [bin, 'graph', '--project', sample.config, '--strict-links'], {
      cwd: sample.dir,
      stdio: 'pipe',
    })
  })
})
