import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  buildKnowledgeGraph,
  scanMarkdownLinks,
  unclosedFenceAtEnd,
} from '../src/graph/knowledge-graph.mjs'
import * as stableGraphModule from '../src/graph/graph.mjs'
import { buildCanonicalGraph } from '../src/graph/graph.mjs'
import { strictLinkErrorsFromResult } from '../src/graph/cli-helpers.mjs'
const unresolvedLinkErrors = (project) => strictLinkErrorsFromResult(buildCanonicalGraph(project))
import {
  SOURCE_ORIGINS,
  isValidSourceOrigin,
  edgeLayer,
  resolveNodeOrigin,
  summarizeDiagnostics,
} from '../src/graph-view/index.mjs'
import {
  buildRepositoryContribution,
  validateRepositoryContribution,
} from '../src/graph/repo-contribution.mjs'
import { prepareView, withEligibility } from '../src/projection/obsidian/materialize/index.mjs'
import { createKnowledgeContext } from '../src/knowledge/context.mjs'

const sha256Digest = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`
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
    assert.equal(isValidSourceOrigin('human-decision'), true)
    assert.equal(Object.isFrozen(SOURCE_ORIGINS), true)
    assert.equal(SOURCE_ORIGINS.includes('human-decision'), true)
    assert.deepEqual(
      Object.keys(stableGraphModule).sort(),
      [
        'VALID_AUDIENCES',
        'VALID_RELATIONS',
        'buildCanonicalGraph',
        'buildCanonicalGraphSteps',
        'buildGraph',
        'canonicalGraphOptions',
        'createGraphFileCache',
        'ignoredSidecarWarnings',
        'parseFrontmatterYaml',
        'runGraphCommand',
      ],
    )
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
  assert.deepEqual(humanOnly.filters, { origins: ['human-authored'] })
  assert.ok(humanOnly.coverage.filteredByOrigin >= 1)
  assert.deepEqual(humanOnly.filteredSupersessions, [])
  assert.equal(Object.hasOwn(allPacket, 'filters'), false)
  assert.equal(Object.hasOwn(allPacket.coverage, 'filteredByOrigin'), false)

  // Filtering out a superseding decision reports it in filteredSupersessions instead of hiding it silently
  fs.writeFileSync(
    path.join(sample.dir, 'content/superseding-decision.md'),
    `---
title: Updated Lamp Calibration Decision
summary: Supersedes the earlier owner calibration perspective.
tags: [concept:note]
kg:
  id: sample-workspace:decision
  type: decision
  status: active
  audience: private
  origin: human-decision
  relations:
    supersedes: [sample-workspace:owner]
---

# Updated Lamp Calibration Decision

Supersedes earlier lamp calibration guidance.
`,
  )
  const graphWithSup = buildCanonicalGraph(project)
  assert.equal(graphWithSup.ok, true)
  const cacheWithSup = {
    files: new Map(
      graphWithSup.nodes
        .filter((node) => node.extension === 'md')
        .map((node) => {
          const raw = fs.readFileSync(path.join(contentRoot, node.path))
          return [`${node.repo}\u0000${node.path}`, { digest: digest(raw) }]
        }),
    ),
  }
  const supFiltered = createKnowledgeContext({
    project,
    plan,
    sha256: planSha256,
    graph: graphWithSup,
    cache: cacheWithSup,
    question: 'lamp calibration',
    mode: 'lexical',
    origins: ['human-authored'],
  })
  assert.deepEqual(supFiltered.filteredSupersessions, [
    {
      supersededId: 'sample-workspace:owner',
      supersedingId: 'sample-workspace:decision',
      supersedingOrigin: 'human-decision',
    },
  ])
  assert.equal(supFiltered.coverage.staleSupersededWarning, true)
  assert.equal(supFiltered.coverage.filteredSupersessionsUnlisted, 0)

  // Budget-clamping: >20 filtered supersessions must never throw and must surface unlisted count + stale warning
  const syntheticNodes = [...graph.nodes]
  const syntheticEdges = [...graph.edges]
  for (let i = 0; i < 30; i += 1) {
    const id = `sample-workspace:superseding-decision-${String(i).padStart(2, '0')}`
    syntheticNodes.push({
      id,
      repo: 'sample-workspace',
      path: `content/sup-${i}.md`,
      extension: 'md',
      title: `Decision ${i}`,
      summary: 'Supersedes owner doc.',
      tags: ['concept:calibration'],
      status: 'active',
      audience: 'private',
      origin: 'human-decision',
      classification: 'classified',
    })
    syntheticEdges.push({
      source: id,
      target: 'sample-workspace:owner',
      type: 'supersedes',
      declared: true,
    })
  }
  const clamped = createKnowledgeContext({
    project,
    plan,
    sha256: planSha256,
    graph: { ...graph, nodes: syntheticNodes, edges: syntheticEdges },
    cache,
    question: 'lamp calibration',
    mode: 'lexical',
    maxBytes: 8192,
    origins: ['human-authored'],
  })
  assert.equal(clamped.coverage.staleSupersededWarning, true)
  assert.ok(clamped.filteredSupersessions.length <= 20)
  assert.ok(clamped.coverage.filteredSupersessionsUnlisted >= 10)
  assert.ok(clamped.budget.payloadBytes <= 8192)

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

test('unresolvedLinkErrors and atelier graph --strict-links handle inline and reference-style links and exit 2 on unknown flags', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(
    path.join(sample.dir, 'content/ok-target.md'),
    `---
title: Target Doc
summary: Valid local target.
kg:
  id: sample-workspace:ok-target
  type: guide
  status: active
  audience: private
---

# Target Doc
`,
  )
  fs.writeFileSync(
    path.join(sample.dir, 'content/guide.md'),
    `---
title: Shared Guide
summary: Points to valid and missing local checklists via inline and reference links.
kg:
  id: sample-workspace:guide
  type: guide
  status: active
  audience: private
---

# Shared Guide

See [ok target][ok-ref], [missing checklist](./missing-checklist.md), and [broken ref][bad-ref].

[ok-ref]: ./ok-target.md
[bad-ref]: ./missing-ref.md
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  assert.equal(errors.length, 2)
  assert.ok(errors.some((e) => e.includes('link-target-unresolved') && e.includes('missing-checklist.md')))
  assert.ok(errors.some((e) => e.includes('link-target-unresolved') && e.includes('missing-ref.md')))

  const strictRun = (() => {
    try {
      execFileSync(process.execPath, [bin, 'graph', '--project', sample.config, '--strict-links'], {
        cwd: sample.dir,
        stdio: 'pipe',
      })
      return 0
    } catch (err) {
      return err.status
    }
  })()
  assert.equal(strictRun, 1)

  const validateStrictRun = (() => {
    try {
      execFileSync(process.execPath, [bin, 'graph', '--validate', '--strict-links', '--project', sample.config], {
        cwd: sample.dir,
        stdio: 'pipe',
      })
      return 0
    } catch (err) {
      return err.status
    }
  })()
  assert.equal(validateStrictRun, 1)

  // Unknown flags and conflicting --validate --check exit 2
  for (const badArgs of [
    ['graph', '--strick-links', '--project', sample.config],
    ['graph', '--origin', '--project', sample.config],
    ['graph', '--validate', '--check', '--project', sample.config],
    ['graph', '--validate', '--strick-links', '--project', sample.config],
  ]) {
    let status = 0
    try {
      execFileSync(process.execPath, [bin, ...badArgs], { cwd: sample.dir, stdio: 'pipe' })
    } catch (err) {
      status = err.status
    }
    assert.equal(status, 2, `expected exit 2 for ${badArgs.join(' ')}`)
  }

  // Passing control: valid reference-style link passes --validate --strict-links with exit 0
  fs.writeFileSync(
    path.join(sample.dir, 'content/guide.md'),
    `---
title: Shared Guide
summary: Valid reference link only.
kg:
  id: sample-workspace:guide
  type: guide
  status: active
  audience: private
---

# Shared Guide

See [ok target][ok-ref].

[ok-ref]: ./ok-target.md
`,
  )
  execFileSync(process.execPath, [bin, 'graph', '--validate', '--strict-links', '--project', sample.config], {
    cwd: sample.dir,
    stdio: 'pipe',
  })
})

test('scanMarkdownLinks handles multiline LF/CRLF labels and angle-bracketed spaced fragments while rejecting blank-line splits and unangled spaces', () => {
  const lf = scanMarkdownLinks('See [wrapped\nlabel](./a.md) and [heading](<./b.md#My Heading>) and invalid [bad](./b.md#My Heading).\n')
  assert.deepEqual(
    lf.map((item) => ({ href: item.href, fragment: item.fragment })),
    [
      { href: './a.md', fragment: '' },
      { href: './b.md', fragment: '#My Heading' },
    ],
  )
  const crlf = scanMarkdownLinks('Élan 🧭 [café\r\n🧭](target.md)\r\n')
  assert.equal(crlf.length, 1)
  assert.equal(crlf[0].href, 'target.md')
  assert.equal('Élan 🧭 [café\r\n🧭](target.md)\r\n'.slice(crlf[0].range.start, crlf[0].range.end), '[café\r\n🧭](target.md)')

  const refWrapped = scanMarkdownLinks('See [multi\r\nline][doc].\r\n\r\n[doc]: <./c.md#Section One>\r\n')
  assert.equal(refWrapped.length, 1)
  assert.equal(refWrapped[0].href, './c.md')
  assert.equal(refWrapped[0].fragment, '#Section One')

  const blankSplit = scanMarkdownLinks('Not a [broken\n\nlabel](./d.md) or [crlf\r\n  \r\nblank](./e.md).\n')
  assert.equal(blankSplit.length, 0)

  // Inclusive boundary checks at exact MAX_LINK_LABEL_LEN (999) and MAX_LINK_DEST_LEN (4096) UTF-16 code units
  const label999 = 'a'.repeat(999)
  const label1000 = 'a'.repeat(1000)
  const dest4096 = 'd'.repeat(4093) + '.md'
  const dest4097 = 'd'.repeat(4094) + '.md'
  assert.equal(scanMarkdownLinks(`[${label999}](./ok.md)`).length, 1)
  assert.equal(scanMarkdownLinks(`[${label1000}](./ok.md)`).length, 0)
  assert.equal(scanMarkdownLinks(`[x][${label999}]\n\n[${label999}]: ./ok.md\n`).length, 1)
  assert.equal(scanMarkdownLinks(`[x][${label1000}]\n\n[${label1000}]: ./ok.md\n`).length, 0)
  assert.equal(scanMarkdownLinks(`[ok](${dest4096})`).length, 1)
  assert.equal(scanMarkdownLinks(`[ok](${dest4097})`).length, 0)

  // Sol R5 A1 & Sol R6 A2: inline Markdown quoted/parenthesized titles, surrounding whitespace,
  // angle-bracket destinations with spaces, balanced parens, and destination escapes (`\)`)
  const titled = scanMarkdownLinks('See [a](./guide.md "Guide Title") and [b](./other.md \'Other\') and [c](./third.md (Paren Title)) and [d]( ./spaced.md ).\n')
  assert.deepEqual(titled.map((l) => l.href), ['./guide.md', './other.md', './third.md', './spaced.md'])
  const angled = scanMarkdownLinks('See [a](<./my guide.md>) and [b](<./my guide.md#sec> "Quoted").\n')
  assert.deepEqual(angled.map((l) => ({ href: l.href, fragment: l.fragment })), [
    { href: './my guide.md', fragment: '' },
    { href: './my guide.md', fragment: '#sec' },
  ])
  const balanced = scanMarkdownLinks('See [a](./guide(2026).md) and [b](./a(b(c)).md "Nested") and [c](./guide\\(1\\).md).\n')
  assert.deepEqual(balanced.map((l) => l.href), ['./guide(2026).md', './a(b(c)).md', './guide(1).md'])
  assert.equal(
    'See [a](./guide(2026).md) and [b](./a(b(c)).md "Nested") and [c](./guide\\(1\\).md).\n'.slice(balanced[0].targetRange.start, balanced[0].targetRange.end),
    './guide(2026).md',
  )

  // Sol R7 A7-2, R8 A8-4 & Opus A-N2: angle-bracket escapes (`\>`, `\\`), escaped `#` before split,
  // and reference destination unescaping with written targetRange preserved
  const angleEsc = 'See [a](<./missing\\>.md>) and [b](<./slash\\\\>) and [c](./known.md\\#sec).\n'
  const angleEscLinks = scanMarkdownLinks(angleEsc)
  assert.deepEqual(
    angleEscLinks.map((l) => ({ href: l.href, fragment: l.fragment })),
    [
      { href: './missing>.md', fragment: '' },
      { href: './slash\\', fragment: '' },
      { href: './known.md', fragment: '#sec' },
    ],
  )
  assert.equal(angleEsc.slice(angleEscLinks[0].targetRange.start, angleEscLinks[0].targetRange.end), './missing\\>.md')
  assert.equal(angleEsc.slice(angleEscLinks[2].targetRange.start, angleEscLinks[2].targetRange.end), './known.md')
  const refEsc = 'See [a][r1], [b][r2], and [c][r3].\n\n[r1]: ./release\\(1\\).md\n[r2]: <./dir\\>one.md>\n[r3]: ./known.md\\#sec\n'
  const refEscLinks = scanMarkdownLinks(refEsc)
  assert.deepEqual(
    refEscLinks.map((l) => ({ href: l.href, fragment: l.fragment })),
    [
      { href: './release(1).md', fragment: '' },
      { href: './dir>one.md', fragment: '' },
      { href: './known.md', fragment: '#sec' },
    ],
  )
  assert.equal(refEsc.slice(refEscLinks[0].targetRange.start, refEscLinks[0].targetRange.end), './release\\(1\\).md')
  assert.equal(refEsc.slice(refEscLinks[1].targetRange.start, refEscLinks[1].targetRange.end), './dir\\>one.md')
  assert.equal(refEsc.slice(refEscLinks[2].targetRange.start, refEscLinks[2].targetRange.end), './known.md')

  // Sol R7 A7-3, R8 A8-2 & Opus A8-N1: outer inline/ref links wrapping inline image embeds,
  // backslash parity on `[`, `]`, `!` delimiters, and escaped brackets inside labels
  const nestedImg = scanMarkdownLinks('[![a](./logo.png)](./outer.md) and [see ![b](./icon.png) here](./wrapped.md) and [![c](./pic.png)][ref] and [a \\] b](./escaped-close.md).\n\n[ref]: ./ref-outer.md\n')
  assert.deepEqual(
    nestedImg.map((l) => ({ href: l.href, embed: l.embed })),
    [
      { href: './outer.md', embed: false },
      { href: './logo.png', embed: true },
      { href: './wrapped.md', embed: false },
      { href: './icon.png', embed: true },
      { href: './pic.png', embed: true },
      { href: './escaped-close.md', embed: false },
      { href: './ref-outer.md', embed: false },
    ],
  )
  // CommonMark forbids links inside links and treats escaped `[`, `!`, `]` delimiters as literal text
  assert.deepEqual(scanMarkdownLinks('[[inner](./in.md)](./not-outer.md)\n').map((l) => l.href), ['./in.md'])
  assert.deepEqual(scanMarkdownLinks('[\\![a](./known.md)](./not-outer.md)\n').map((l) => l.href), ['./known.md'])
  assert.deepEqual(scanMarkdownLinks('\\[![a](./logo.png)](./not-outer.md)\n').map((l) => l.href), ['./logo.png'])
  assert.deepEqual(scanMarkdownLinks('[![i](p.png)\\](./not-outer.md)\n').map((l) => l.href), ['p.png'])
  assert.deepEqual(scanMarkdownLinks('[x ![i](p.png)\\](./not-outer.md) y](./real-outer.md)\n').map((l) => l.href), ['./real-outer.md', 'p.png'])
  assert.deepEqual(scanMarkdownLinks('[a\\](./not-link.md)\n'), [])
  assert.deepEqual(scanMarkdownLinks('[a\\\\](./real-link.md)\n').map((l) => l.href), ['./real-link.md'])

  // Sol R8 A8-1: wikilinks inside Markdown link titles do not suppress the enclosing link
  assert.deepEqual(scanMarkdownLinks('[a](./missing.md "see [[known]]")\n').map((l) => l.href), ['./missing.md'])

  // Sol R8 A8-3, R9 A9-1 & Opus A8-N2 / A9-1 / A9-N1: reference definitions cannot interrupt
  // a paragraph (including paragraphs beginning with inline code), while block boundaries
  // (ATX headings, Setext underlines, thematic breaks, HTML block types 1–5 end lines, and
  // fenced blocks) cleanly start eligible definition lines.
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\n[incomplete]:\n[real]: ./not-a-def.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\nParagraph text\n[real]: ./not-a-def.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\n`code` text\n[real]: ./not-a-def.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\n=======\n[real]: ./not-a-def.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\n<div>hi</div>\n[real]: ./not-a-def.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][real]\n\n[incomplete]:\n# Heading\n[real]: ./after-heading.md\n').map((l) => l.href), ['./after-heading.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\nHeading\n=======\n[r]: ./after-setext-eq.md\n').map((l) => l.href), ['./after-setext-eq.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\nHeading\n--\n[r]: ./after-setext-dash.md\n').map((l) => l.href), ['./after-setext-dash.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n<!-- links -->\n[r]: ./after-html-comment.md\n').map((l) => l.href), ['./after-html-comment.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n<!-- prettier-ignore-start -->\n[r]: ./after-prettier-comment.md\n').map((l) => l.href), ['./after-prettier-comment.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n<script>const a = 1</script>\n[r]: ./after-script-block.md\n').map((l) => l.href), ['./after-script-block.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n<!--\n[inside]: ./ignored.md\n-->\n[r]: ./after-multiline-comment.md\n').map((l) => l.href), ['./after-multiline-comment.md'])
  // Sol R9 A9-2: outer link wrapping fragment-only image embed still emits outer link
  assert.deepEqual(scanMarkdownLinks('[![i](#sec)](./after-frag-img.md)\n').map((l) => l.href), ['./after-frag-img.md'])
  // Sol R9 A9-N1 & Opus R10 A10-N4: inline links inside same-line or next-line reference-definition titles are ignored
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n[r]: ./real.md "see [in-title](./ignored-in-def-title.md)"\n').map((l) => l.href), ['./real.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n[r]: ./real.md\n"see [next-title](./ignored-next-title.md)"\n').map((l) => l.href), ['./real.md'])

  // Sol R10 A10-1, R11 A11-1..A11-3 & Opus R10 A10-N1, R11 A11-N1/A11-N2:
  // Setext underlines only close open top-level paragraphs, never list items,
  // block quotes, type 6/7 HTML blocks, or GFM tables. Under GFM §4.10, a non-blank
  // line without `|` after a table stays a table row (never a ref def), and mismatched
  // cell counts never start a table. Under CommonMark §5.3, `2.` cannot interrupt a
  // paragraph, and under §6.6 autolinks like `<https://example.com>` are not type 7 HTML.
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n- item\n${'='.repeat(3)}\n[r]: ./not-after-list.md\n`), [])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n> quote\n${'='.repeat(3)}\n[r]: ./not-after-quote.md\n`), [])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n<div>\n${'='.repeat(3)}\n[r]: ./not-after-div.md\n`), [])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n<custom-tag class="ok">\n${'='.repeat(3)}\n[r]: ./not-after-type7.md\n`), [])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n<https://example.com>\n${'='.repeat(3)}\n[r]: ./after-autolink-setext.md\n`).map((l) => l.href), ['./after-autolink-setext.md'])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\nParagraph\n2. item\n${'='.repeat(3)}\n[r]: ./after-ordered2-setext.md\n`).map((l) => l.href), ['./after-ordered2-setext.md'])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\nParagraph\n1. item\n${'='.repeat(3)}\n[r]: ./not-after-ordered1.md\n`), [])
  assert.deepEqual(scanMarkdownLinks(`[x][r]\n\n| a | b |\n|---|---|\n| 1 | 2 |\n${'='.repeat(3)}\n[r]: ./not-after-table-eq.md\n`), [])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n| a | b |\n|---|---|\n| 1 | 2 |\n[r]: ./not-after-table-row.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\na | b\n|---|\n[r]: ./not-after-mismatched-table.md\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[r]: ./after-table-blank.md\n').map((l) => l.href), ['./after-table-blank.md'])

  // Sol R10 A10-2 & R11 A11-4: unified block ownership across fences and HTML block types 1–7,
  // including list-item outdent closure (CommonMark §5.2) and unclosedFenceAtEnd parity.
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n<!--\n```js\n-->\n[r]: ./after-comment-fence.md\n').map((l) => l.href), ['./after-comment-fence.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n<!--\n```\n```\n[r]: ./inside-comment-fence.md\n-->\n'), [])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n```md\n<!--\n```\n[r]: ./after-fence-comment.md\n').map((l) => l.href), ['./after-fence-comment.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n<div>\n```js\n[ignored](./inside-div.md)\n</div>\n\n[r]: ./after-div-fence.md\n').map((l) => l.href), ['./after-div-fence.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n<custom-tag>\n```js\n</custom-tag>\n\n[r]: ./after-type7-fence.md\n').map((l) => l.href), ['./after-type7-fence.md'])
  assert.deepEqual(scanMarkdownLinks('[x][r]\n\n- item\n\n  <div>\n```js\ncode\n```\n[r]: ./after-outdented-div-fence.md\n').map((l) => l.href), ['./after-outdented-div-fence.md'])
  assert.deepEqual(unclosedFenceAtEnd('- item\n\n  <div>\n```js\nopen code\n'), { char: '`', length: 3, indent: 0 })
  assert.equal(unclosedFenceAtEnd('<custom-tag>\n```js\n</custom-tag>\n\n'), null)

  // Opus R10 A10-N2 & type 6 list outdent: HTML blocks indented inside a list item close on outdent.
  assert.deepEqual(scanMarkdownLinks('- item\n\n  <!-- note\n\n[a][r]\n\n[r]: ./after-list-comment.md\n').map((l) => l.href), ['./after-list-comment.md'])
  assert.deepEqual(scanMarkdownLinks('[a][r]\n\n- item\n  <div>\n[r]: ./after-list-div.md\n').map((l) => l.href), ['./after-list-div.md'])
})

test('strict links enforce angle-escaped destinations, unescaped reference destinations, and outer links wrapping images (Sol R7 A7-2/A7-3)', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(path.join(sample.dir, 'content/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  fs.writeFileSync(
    path.join(sample.dir, 'content/release(1).md'),
    `---
title: Release 1
summary: Target referenced via escaped parentheses.
kg:
  id: sample-workspace:release-1
  type: guide
  status: active
  audience: private
---

# Release 1
`,
  )
  fs.writeFileSync(
    path.join(sample.dir, 'content/escapes-and-badges.md'),
    `---
title: Escapes and Badges
summary: Exercises angle-bracket escapes, escaped ref defs, and linked images.
kg:
  id: sample-workspace:escapes-and-badges
  type: guide
  status: active
  audience: private
---

- [valid ref][rel]
- [valid escaped hash ref][rel-hash]
- [valid escaped hash inline](./release(1).md\\#section)
- [angle escape](<./missing\\>.md>)
- [![logo](./logo.png)](./missing-badge-target.md)
- [![logo ref](./logo.png)][missing-ref]
- [\\![escaped-bang](./release(1).md)](./ignored-literal-1.md)
- \\[![escaped-open](./logo.png)](./ignored-literal-2.md)
- [a][mid-para-ref]
- [b][after-setext]
- [c][after-comment]
- [d][after-inline-code]
- [e][after-list-eq]
- [f][after-quote-eq]
- [g][after-div-eq]
- [h][after-table-eq]
- [i][after-comment-unclosed-fence]
- [j][inside-comment-paired-fence]
- [k][after-list-unclosed-comment]
- [l][after-table-adjacent]
- [m][after-autolink-setext]
- [n][after-type7-setext]
- [o][after-ordered2-setext]
- [p][after-list-div-outdent-fence]
- [q][after-type7-fence]

[rel]: ./release\\(1\\).md "title with [ignored](./ignored-def-title.md)"
[rel-hash]: ./release\\(1\\).md\\#section
"next-line title with [ignored](./ignored-nextline-def-title.md)"
[missing-ref]: ./missing-ref-badge.md

[incomplete]:
[mid-para-ref]: ./ignored-mid-para.md

\`code\` paragraph
[after-inline-code]: ./ignored-after-code.md

- list item
${'='.repeat(3)}
[after-list-eq]: ./ignored-after-list-eq.md

> quote line
${'='.repeat(3)}
[after-quote-eq]: ./ignored-after-quote-eq.md

<div>
${'='.repeat(3)}
[after-div-eq]: ./ignored-after-div-eq.md

| a | b |
|---|---|
| 1 | 2 |
${'='.repeat(3)}
[after-table-eq]: ./ignored-after-table-eq.md

| a | b |
|---|---|
| 1 | 2 |
[after-table-adjacent]: ./ignored-after-table-adjacent.md

<https://example.com>
${'='.repeat(3)}
[after-autolink-setext]: ./missing-after-autolink-setext.md

<custom-tag class="ok">
${'='.repeat(3)}
[after-type7-setext]: ./ignored-after-type7-setext.md

Paragraph line
2. ordered line
${'='.repeat(3)}
[after-ordered2-setext]: ./missing-after-ordered2-setext.md

- list item before outdented fence

  <div>
\`\`\`js
code
\`\`\`
[after-list-div-outdent-fence]: ./missing-after-list-div-outdent-fence.md

<custom-tag>
\`\`\`js
</custom-tag>

[after-type7-fence]: ./missing-after-type7-fence.md

<!--
\`\`\`js
-->
[after-comment-unclosed-fence]: ./missing-after-comment-fence.md

<!--
\`\`\`
\`\`\`
[inside-comment-paired-fence]: ./ignored-inside-comment-fence.md
-->

- list with unclosed html

  <!-- note

[after-list-unclosed-comment]: ./missing-after-list-comment.md

Setext Heading
${'='.repeat(7)}
[after-setext]: ./missing-after-setext.md

<!-- links -->
[after-comment]: ./missing-after-comment.md
`,
  )
  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  assert.equal(errors.length, 11, `expected exactly 11 unresolved link errors, got:\n${errors.join('\n')}`)
  assert.ok(errors.some((e) => e.includes('missing>.md')))
  assert.ok(errors.some((e) => e.includes('missing-badge-target.md')))
  assert.ok(errors.some((e) => e.includes('missing-ref-badge.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-setext.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-comment.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-comment-fence.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-list-comment.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-autolink-setext.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-ordered2-setext.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-list-div-outdent-fence.md')))
  assert.ok(errors.some((e) => e.includes('missing-after-type7-fence.md')))
  assert.equal(
    errors.some(
      (e) =>
        e.includes('release(1).md') ||
        e.includes('logo.png') ||
        e.includes('ignored-literal') ||
        e.includes('ignored-mid-para') ||
        e.includes('ignored-after-code') ||
        e.includes('ignored-def-title') ||
        e.includes('ignored-nextline-def-title') ||
        e.includes('ignored-after-list-eq') ||
        e.includes('ignored-after-quote-eq') ||
        e.includes('ignored-after-div-eq') ||
        e.includes('ignored-after-table-eq') ||
        e.includes('ignored-after-table-adjacent') ||
        e.includes('ignored-after-type7-setext') ||
        e.includes('ignored-inside-comment-fence'),
    ),
    false,
  )
})

test('strict links emit bounded link-exceeds-scanner-limit diagnostics for over-limit labels, destinations, balanced/titled variants, and titles while ignoring fragment-only typos (Sol R5/R6 A2/A3, Opus A-N1/A-N2)', (t) => {
  const sample = makeSampleProject(t)
  const overLabel = 'a'.repeat(1000)
  const overDest = './' + 'd'.repeat(4095) + '.md'
  const overBalancedTitled = './(' + 'd'.repeat(4092) + ').md'
  const overBalanced9k = './(' + 'd'.repeat(9000) + ').md'
  const overTitle = 'T'.repeat(1025)
  fs.writeFileSync(
    path.join(sample.dir, 'content/overlimit.md'),
    `---
title: Over-limit links
summary: Verifies strict-mode refusal for links exceeding UTF-16 scanner bounds.
kg:
  id: sample-workspace:overlimit
  type: guide
  status: active
  audience: private
---

[${overLabel}](./ok.md)
[ok](${overDest})
[bt](${overBalancedTitled} "T")
[b9k](${overBalanced9k})
[ot](./missing.md "${overTitle} [[overlimit]] [inside](./ignored-in-overlimit-title.md) [hidden-ref]")
[spaced]( ./missing-spaced.md )

[unclosed-title](./m.md "draft ${'x'.repeat(1100)})

[unclosed-hash-title](./m.md#sec "draft ${'x'.repeat(200)})

[unclosed-balanced](./(${'d'.repeat(5000)}).md

[fragtypo](#intro section

${'p'.repeat(4200)}
Trailing prose (ok).

[hidden-ref]: ./ignored-ref-in-overlimit-title.md
[over-dest-ref]: ${overDest} "see [in-def](./ignored-overlimit-refdef-title.md) [[missing-overlimit-wiki]]"
[${overLabel}]: ./ignored-overlimit-refdef-target.md "see [visible-in-overlabel](./missing-visible-in-overlabel.md)"
`,
  )
  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  const limitErrors = errors.filter((e) => e.includes('link-exceeds-scanner-limit'))
  const unresolvedErrors = errors.filter((e) => e.includes('link-target-unresolved'))
  assert.equal(limitErrors.length, 7, `expected 7 link-exceeds-scanner-limit errors, got:\n${errors.join('\n')}`)
  assert.equal(
    unresolvedErrors.length,
    2,
    `expected 2 unresolved errors (leading-space link + visible inline link in rejected >999-label paragraph), got:\n${errors.join('\n')}`,
  )
  assert.ok(unresolvedErrors.some((e) => e.includes('missing-spaced.md')))
  assert.ok(unresolvedErrors.some((e) => e.includes('missing-visible-in-overlabel.md')))
  assert.equal(
    errors.some(
      (e) =>
        e.includes('ignored-in-overlimit-title.md') ||
        e.includes('ignored-ref-in-overlimit-title.md') ||
        e.includes('ignored-overlimit-refdef-title.md') ||
        e.includes('missing-overlimit-wiki'),
    ),
    false,
  )
})

test('scanMarkdownLinks stays fast and stack-safe across plain prose, dense single-paragraph 1MB code spans, adversarial shapes, and 200k links', () => {
  const def = '\n\n[ref]: ./ok.md\n'
  const measure = (input) => {
    const start = performance.now()
    const links = scanMarkdownLinks(input)
    return { elapsedMs: performance.now() - start, count: links.length }
  }
  const largeBrackets = measure('['.repeat(40_000) + def)
  const largeMixed = measure('[\\'.repeat(20_000) + def)
  // Shape 1: `[x]a` repeated on one 400KB line with `[x]` defined as a reference target
  const taskLine = measure('[x]a'.repeat(100_000) + '\n\n[x]: ./ok.md\n')
  // Shape 2: >1MB of blank-separated paragraphs with inline code spans and no links
  const codeParagraphs = measure('Paragraph with `code span` text.\n\n'.repeat(35_000))
  // Shape 2a (Sol R6 P1 A1): 40,000 plain backtick-free Markdown paragraphs
  const plainProseParagraphs = measure('Ordinary paragraph without code spans.\n\n'.repeat(40_000))
  // Shape 2b (Sol R5 A4 / Opus A-P2-1 / D-N1): 1MB dense inline code spans inside ONE paragraph (zero blank lines)
  const denseSingleParaCode = measure('`a` '.repeat(262_144))
  // Shape 2c (Sol R7 P1 A7-1 / Opus A-P2): 20,000 tilde-fenced blocks without backticks, with backticks inside fences, and with a trailing backtick
  const tildeFencedNoBackticks = measure('x [a](b.md)\n~~~\ncode\n~~~\n'.repeat(20_000))
  const tildeFencedInnerBackticks = measure('x [a](b.md)\n~~~\n`code`\n~~~\n'.repeat(20_000))
  const tildeFencedTrailingBacktick = measure('x [a](b.md)\n~~~\ncode\n~~~\n'.repeat(20_000) + '`end`\n')
  // Shape 3: 40,000 wikilinks plus a reference definition
  const manyWikilinks = measure('[[note]] '.repeat(40_000) + def)
  // Shape 4 (Sol P1 A1): malformed angle-bracket reference definitions missing `>`
  const unclosedAngles = measure('[a]: <unclosed-dest\n'.repeat(30_000))
  // Shape 5 (Opus P2 R4-A1): unclosed inline destinations and fragments (with and without periodic `)`)
  const unclosedDest = measure('[a](b'.repeat(200_000))
  const unclosedFrag = measure('[a](#x'.repeat(200_000))
  const unclosedFragSpaced = measure('[a](#x y'.repeat(150_000))
  const periodicFrag = measure(('[a](b#x'.repeat(500) + ')').repeat(300))
  // Shape 6 (Opus R5 A-P1-1): 200,000 valid inline links (must not throw RangeError call-stack overflow)
  const denseLinks200k = measure('[a](b)'.repeat(200_000))

  assert.equal(largeBrackets.count, 0)
  assert.equal(largeMixed.count, 0)
  assert.equal(taskLine.count, 1)
  assert.equal(codeParagraphs.count, 0)
  assert.equal(plainProseParagraphs.count, 0)
  assert.equal(denseSingleParaCode.count, 0)
  assert.equal(tildeFencedNoBackticks.count, 20_000)
  assert.equal(tildeFencedInnerBackticks.count, 20_000)
  assert.equal(tildeFencedTrailingBacktick.count, 20_000)
  assert.equal(manyWikilinks.count, 40_000)
  assert.equal(unclosedAngles.count, 0)
  assert.equal(unclosedDest.count, 0)
  assert.equal(unclosedFrag.count, 0)
  assert.equal(unclosedFragSpaced.count, 0)
  assert.equal(periodicFrag.count, 300)
  assert.equal(denseLinks200k.count, 200_000)
  assert.ok(largeBrackets.elapsedMs < 1000, `brackets too slow: ${largeBrackets.elapsedMs}ms`)
  assert.ok(largeMixed.elapsedMs < 1000, `mixed brackets too slow: ${largeMixed.elapsedMs}ms`)
  assert.ok(taskLine.elapsedMs < 1500, `single-line [x]a too slow: ${taskLine.elapsedMs}ms`)
  assert.ok(codeParagraphs.elapsedMs < 2000, `code-span paragraphs too slow: ${codeParagraphs.elapsedMs}ms`)
  assert.ok(plainProseParagraphs.elapsedMs < 1000, `40k backtick-free paragraphs too slow: ${plainProseParagraphs.elapsedMs}ms`)
  assert.ok(denseSingleParaCode.elapsedMs < 2000, `1MB single-paragraph dense code spans too slow: ${denseSingleParaCode.elapsedMs}ms`)
  assert.ok(tildeFencedNoBackticks.elapsedMs < 1500, `20k backtick-free tilde-fenced blocks too slow: ${tildeFencedNoBackticks.elapsedMs}ms`)
  assert.ok(tildeFencedInnerBackticks.elapsedMs < 1500, `20k tilde-fenced blocks with inner backticks too slow: ${tildeFencedInnerBackticks.elapsedMs}ms`)
  assert.ok(tildeFencedTrailingBacktick.elapsedMs < 1500, `20k tilde-fenced blocks with trailing backtick too slow: ${tildeFencedTrailingBacktick.elapsedMs}ms`)
  assert.ok(manyWikilinks.elapsedMs < 2000, `40k wikilinks + def too slow: ${manyWikilinks.elapsedMs}ms`)
  assert.ok(unclosedAngles.elapsedMs < 1500, `malformed angle-defs too slow: ${unclosedAngles.elapsedMs}ms`)
  assert.ok(unclosedDest.elapsedMs < 1000, `unclosed inline dest too slow: ${unclosedDest.elapsedMs}ms`)
  assert.ok(unclosedFrag.elapsedMs < 1000, `unclosed inline frag too slow: ${unclosedFrag.elapsedMs}ms`)
  assert.ok(unclosedFragSpaced.elapsedMs < 1000, `unclosed spaced frag too slow: ${unclosedFragSpaced.elapsedMs}ms`)
  assert.ok(periodicFrag.elapsedMs < 1500, `periodic closed frag too slow: ${periodicFrag.elapsedMs}ms`)
  assert.ok(denseLinks200k.elapsedMs < 3000, `200k inline links too slow: ${denseLinks200k.elapsedMs}ms`)
})

test('reference-link scanner ignores footnotes, dialogue lines, and task checkboxes while checking empty-alt embeds', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(path.join(sample.dir, 'content/diagram.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  fs.writeFileSync(
    path.join(sample.dir, 'content/notes.md'),
    `---
title: Field Notes
summary: Exercises footnotes, dialogue, task lists, and empty-alt embeds.
kg:
  id: sample-workspace:notes
  type: guide
  status: active
  audience: private
---

# Field Notes

Note with footnote[^1] and dialogue reference [Speaker].

- [x] Verify calibration
- [ ] Log follow-up

Embed valid asset: ![](./diagram.png) and ![][valid-img].
Embed missing asset: ![](./missing-inline.png) and ![][missing-img].

[^1]: See the appendix for details.
[Speaker]: I think this works without being a link.

[x]: ./not-a-task-link.md
[valid-img]: ./diagram.png "Valid diagram"
[missing-img]: ./missing-ref.png
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  assert.equal(errors.length, 2, `expected only the 2 missing embeds, got:\n${errors.join('\n')}`)
  assert.ok(errors.some((e) => e.includes('missing-inline.png')))
  assert.ok(errors.some((e) => e.includes('missing-ref.png')))
  assert.equal(errors.some((e) => e.includes('See') || e.includes('I') || e.includes('not-a-task-link')), false)
})

test('reference link used twice preserves range containment in repository contributions and Obsidian materialization', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-ref-consumers-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const repoDir = path.join(root, 'alpha')
  fs.mkdirSync(repoDir, { recursive: true })
  execFileSync('git', ['-C', repoDir, 'init', '--quiet'])
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Synthetic Builder'])
  execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'builder@example.invalid'])

  const targetBytes = Buffer.from(`---
title: Target Record
summary: Linked twice by shared reference definition.
kg:
  id: alpha:target
  type: document
  status: active
  audience: team
---

# Target Record
`)
  const sourceBytes = Buffer.from(`---
title: Source Record
summary: References target twice via one definition.
kg:
  id: alpha:source
  type: document
  status: active
  audience: team
---

# Source Record

First mention [first][shared] and second mention [second][shared].

[shared]: ./target.md
`)
  fs.writeFileSync(path.join(repoDir, 'target.md'), targetBytes)
  fs.writeFileSync(path.join(repoDir, 'source.md'), sourceBytes)
  execFileSync('git', ['-C', repoDir, 'add', '.'])
  execFileSync('git', ['-C', repoDir, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture'])

  // 1. Repository contribution validator accepts the repeated reference link
  const contribution = buildRepositoryContribution({
    name: 'alpha',
    path: repoDir,
    identity: { provider: 'github', id: '9001' },
  })
  const validation = validateRepositoryContribution(contribution)
  assert.equal(validation.ok, true, validation.errors.join(', '))
  assert.equal(contribution.ordinaryLinks.length, 1)
  const linkLoc = contribution.ordinaryLinks[0].provenance.locator
  assert.ok(linkLoc.targetRange.start >= linkLoc.range.start && linkLoc.targetRange.end <= linkLoc.range.end)

  // 2. Obsidian materializer rewrites the shared definition once without link-offsets-unavailable or link-overlap
  fs.writeFileSync(
    path.join(root, 'atelier.project.json'),
    JSON.stringify({
      schema: 'mnstry.atelier-project-config@v1',
      name: 'ref-consumer-fixture',
      roots: { workspace: '.', repoOps: '.' },
      graph: { repoAccessPath: 'repo-access.v1.json', outputPath: 'atelier-output/knowledge.graph.json' },
      projection: { outputRoot: 'atelier-output', readinessPath: 'atelier-output/atelier-readiness.json' },
      repos: [{ name: 'alpha', path: 'alpha', readBoundary: 'team' }],
    }),
  )
  fs.writeFileSync(
    path.join(root, 'repo-access.v1.json'),
    JSON.stringify({
      schema: 'mnstry.atelier-repo-access@v1',
      defaultReadBoundary: 'team',
      repos: { alpha: { readBoundary: 'team' } },
    }),
  )
  const project = resolveProjectConfig({ argv: [`--project=${path.join(root, 'atelier.project.json')}`], cwd: root })
  const canonical = withEligibility(buildCanonicalGraph(project), () => true)
  assert.equal(canonical.ok, true, canonical.errors.join('\n'))
  const filesByKey = new Map([
    ['alpha/target.md', targetBytes],
    ['alpha/source.md', sourceBytes],
  ])
  const readSource = (repoId, rel) => filesByKey.get(`${repoId}/${rel}`)
  const snapshot = {
    document: {
      schema: 'atelier-obsidian-source-snapshot/v1',
      snapshotId: 'snap-ref-1',
      workspaceId: 'ws-ref-test',
      capturedAt: '2026-01-05T10:00:00Z',
      readConsistency: 'single-read',
      graphPin: {
        graphDigest: sha256Digest(Buffer.from(JSON.stringify([canonical.nodes, canonical.edges]))),
        nodeCount: canonical.nodes.length,
        edgeCount: canonical.edges.length,
      },
      versions: { source: '1', config: '1', emitter: '1.0.0' },
      repositories: [
        {
          repoId: 'alpha',
          head: null,
          dirty: false,
          files: canonical.nodes.map((n) => ({
            path: n.path,
            rawDigest: sha256Digest(readSource('alpha', n.path)),
            byteLength: readSource('alpha', n.path).length,
          })),
        },
      ],
    },
    graph: canonical,
    readSource,
  }
  const profile = {
    schema: 'atelier-obsidian-corpus-profile/v1',
    workspaceId: 'ws-ref-test',
    repositories: [{ repoId: 'alpha', root: 'repos/alpha', enrollment: 'enrolled' }],
    audience: { allow: ['team'] },
  }
  const scope = {
    schema: 'atelier-obsidian-scope/v1',
    scopeId: 'scope-full',
    mode: 'full',
    selector: { all: true },
  }
  const prepared = prepareView({
    snapshot,
    profile,
    scope,
    clock: () => '2026-01-05T10:00:00Z',
  })
  const sourceNote = prepared.manifest.notes.find((n) => n.nodeId === 'alpha:source')
  assert.ok(sourceNote)
  const emitted = prepared.files.find((f) => f.path === sourceNote.path).bytes.toString('utf8')
  assert.match(emitted, /\[shared\]:/)

  // Sol R11 A11-4: Obsidian materialization emits a closing fence for an open root fence
  // that follows a list-indented type 6 HTML block outdent.
  const fenceSourceBytes = Buffer.from(
    `---
title: Fence Source
summary: Ends inside an open root fence after a list-indented div.
kg:
  id: alpha:fence-source
  type: guide
  status: active
  audience: team
  relations:
    related:
      - alpha:target
---

- item

  <div>
\`\`\`js
const open = true
`,
    'utf8',
  )
  fs.writeFileSync(path.join(root, 'alpha', 'fence-source.md'), fenceSourceBytes)
  const canonicalFence = withEligibility(buildCanonicalGraph(project), () => true)
  assert.equal(canonicalFence.ok, true, canonicalFence.errors.join('\n'))
  const fenceFiles = new Map([
    ['alpha/target.md', targetBytes],
    ['alpha/source.md', sourceBytes],
    ['alpha/fence-source.md', fenceSourceBytes],
  ])
  const readFenceSource = (repoId, rel) => fenceFiles.get(`${repoId}/${rel}`)
  const fencePrepared = prepareView({
    snapshot: {
      document: {
        ...snapshot.document,
        snapshotId: 'snap-ref-2',
        graphPin: {
          graphDigest: sha256Digest(Buffer.from(JSON.stringify([canonicalFence.nodes, canonicalFence.edges]))),
          nodeCount: canonicalFence.nodes.length,
          edgeCount: canonicalFence.edges.length,
        },
        repositories: [
          {
            repoId: 'alpha',
            head: null,
            dirty: false,
            files: canonicalFence.nodes.map((n) => ({
              path: n.path,
              rawDigest: sha256Digest(readFenceSource('alpha', n.path)),
              byteLength: readFenceSource('alpha', n.path).length,
            })),
          },
        ],
      },
      graph: canonicalFence,
      readSource: readFenceSource,
    },
    profile,
    scope,
    clock: () => '2026-01-05T10:00:00Z',
  })
  const fenceNote = fencePrepared.manifest.notes.find((n) => n.nodeId === 'alpha:fence-source')
  assert.ok(fenceNote)
  const fenceEmitted = fencePrepared.files.find((f) => f.path === fenceNote.path).bytes.toString('utf8')
  assert.match(fenceEmitted, /const open = true\n```\n/)
  assert.equal(unclosedFenceAtEnd(fenceEmitted), null)

  // Sol R12 A12-3 / Opus R12 A12-1: Obsidian materialization on list-indented fences:
  // (a) outdent after a list-indented fence closes it cleanly with NO bogus generated closer,
  // so generated Relations stay outside code blocks;
  // (b) an unindented closer after a list-indented fence opens a root fence that prepareView closes.
  const listOutdentBytes = Buffer.from(
    `---
title: List Fence Outdent
summary: Closes list-indented fence on column-0 outdent before Relations.
kg:
  id: alpha:list-fence-outdent
  type: guide
  status: active
  audience: team
  relations:
    related:
      - alpha:target
---

- item
  \`\`\`
  code
outside
`,
    'utf8',
  )
  const listUnindentedCloserBytes = Buffer.from(
    `---
title: List Fence Unindented Closer
summary: Unindented closer ends list fence and opens a root fence closed by prepareView.
kg:
  id: alpha:list-fence-root-open
  type: guide
  status: active
  audience: team
  relations:
    related:
      - alpha:target
---

- item
  \`\`\`
  code
\`\`\`

still code
`,
    'utf8',
  )
  const listMarkerFenceBytes = Buffer.from(
    `---
title: Runbook Marker-Line Fence
summary: Closed fence opened on a list-marker line needs no generated closing fence.
kg:
  id: alpha:list-marker-fence
  type: guide
  status: active
  audience: team
  relations:
    related:
      - alpha:target
---

1. \`\`\`bash
   npm i
   \`\`\`
`,
    'utf8',
  )
  const nestedNonInterruptBytes = Buffer.from(
    `---
title: Nested Non-Interrupting Marker
summary: Non-interrupting 42. inside a list paragraph does not create a nested fence.
kg:
  id: alpha:nested-non-interrupt
  type: guide
  status: active
  audience: team
  relations:
    related:
      - alpha:target
---

- parent
  42. item
      ~~~
      prose
`,
    'utf8',
  )
  fs.writeFileSync(path.join(root, 'alpha', 'list-fence-outdent.md'), listOutdentBytes)
  fs.writeFileSync(path.join(root, 'alpha', 'list-fence-root-open.md'), listUnindentedCloserBytes)
  fs.writeFileSync(path.join(root, 'alpha', 'list-marker-fence.md'), listMarkerFenceBytes)
  fs.writeFileSync(path.join(root, 'alpha', 'nested-non-interrupt.md'), nestedNonInterruptBytes)
  const canonicalListFence = withEligibility(buildCanonicalGraph(project), () => true)
  assert.equal(canonicalListFence.ok, true, canonicalListFence.errors.join('\n'))
  const listFenceFiles = new Map([
    ['alpha/target.md', targetBytes],
    ['alpha/source.md', sourceBytes],
    ['alpha/fence-source.md', fenceSourceBytes],
    ['alpha/list-fence-outdent.md', listOutdentBytes],
    ['alpha/list-fence-root-open.md', listUnindentedCloserBytes],
    ['alpha/list-marker-fence.md', listMarkerFenceBytes],
    ['alpha/nested-non-interrupt.md', nestedNonInterruptBytes],
  ])
  const readListFenceSource = (repoId, rel) => listFenceFiles.get(`${repoId}/${rel}`)
  const listFencePrepared = prepareView({
    snapshot: {
      document: {
        ...snapshot.document,
        snapshotId: 'snap-ref-3',
        graphPin: {
          graphDigest: sha256Digest(Buffer.from(JSON.stringify([canonicalListFence.nodes, canonicalListFence.edges]))),
          nodeCount: canonicalListFence.nodes.length,
          edgeCount: canonicalListFence.edges.length,
        },
        repositories: [
          {
            repoId: 'alpha',
            head: null,
            dirty: false,
            files: canonicalListFence.nodes.map((n) => ({
              path: n.path,
              rawDigest: sha256Digest(readListFenceSource('alpha', n.path)),
              byteLength: readListFenceSource('alpha', n.path).length,
            })),
          },
        ],
      },
      graph: canonicalListFence,
      readSource: readListFenceSource,
    },
    profile,
    scope,
    clock: () => '2026-01-05T10:00:00Z',
  })
  const expectedRelationsTail =
    '## Relations (generated)\n\n%% Generated from the canonical graph. Edits to this section are not applied to any source. %%\n\n- related → [[alpha/Target Record.md|Target Record]]\n'
  const outdentNote = listFencePrepared.manifest.notes.find((n) => n.nodeId === 'alpha:list-fence-outdent')
  assert.ok(outdentNote)
  const outdentEmitted = listFencePrepared.files.find((f) => f.path === outdentNote.path).bytes.toString('utf8')
  assert.ok(
    outdentEmitted.endsWith(`outside\n\n${expectedRelationsTail}`),
    `expected exact generated tail after list-fence outdent:\n${outdentEmitted}`,
  )
  assert.equal(outdentNote.regions.generated[0].ext, undefined)
  assert.equal(unclosedFenceAtEnd(outdentEmitted), null)

  const rootOpenNote = listFencePrepared.manifest.notes.find((n) => n.nodeId === 'alpha:list-fence-root-open')
  assert.ok(rootOpenNote)
  const rootOpenEmitted = listFencePrepared.files.find((f) => f.path === rootOpenNote.path).bytes.toString('utf8')
  assert.ok(
    rootOpenEmitted.endsWith(`still code\n\`\`\`\n\n${expectedRelationsTail}`),
    `expected exact root closer + generated tail:\n${rootOpenEmitted}`,
  )
  assert.equal(unclosedFenceAtEnd(rootOpenEmitted), null)

  const markerFenceNote = listFencePrepared.manifest.notes.find((n) => n.nodeId === 'alpha:list-marker-fence')
  assert.ok(markerFenceNote)
  const markerFenceEmitted = listFencePrepared.files.find((f) => f.path === markerFenceNote.path).bytes.toString('utf8')
  assert.ok(
    markerFenceEmitted.endsWith(`   \`\`\`\n\n${expectedRelationsTail}`),
    `expected no spurious extra closing fence after closed marker-line fence:\n${markerFenceEmitted}`,
  )
  assert.equal(markerFenceNote.regions.generated[0].ext, undefined)

  const nestedNoIntNote = listFencePrepared.manifest.notes.find((n) => n.nodeId === 'alpha:nested-non-interrupt')
  assert.ok(nestedNoIntNote)
  const nestedNoIntEmitted = listFencePrepared.files.find((f) => f.path === nestedNoIntNote.path).bytes.toString('utf8')
  assert.ok(
    nestedNoIntEmitted.endsWith(`      prose\n\n${expectedRelationsTail}`),
    `expected no spurious ~~~ closer for non-interrupting nested 42.:\n${nestedNoIntEmitted}`,
  )
  assert.equal(nestedNoIntNote.regions.generated[0].ext, undefined)
})

test('strict links match CommonMark/GFM on leading-zero ordered markers, table escapes/single-column/interruption, list-relative col-4+ blocks & fence outdent, and type-7 closing tags & non-paragraph containers (Sol R12 A12-1..A12-4, Opus R12 A12-1/A12-N1)', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(
    path.join(sample.dir, 'content/r13-strict-edges.md'),
    `---
title: Round 13 CommonMark/GFM edge cases
summary: Verifies A12-1 through A12-4 strict-link target parity.
kg:
  id: sample-workspace:r13-strict-edges
  type: guide
  status: active
  audience: private
---

[u-01][after-01] [u-001][after-001] [u-bs-pipe][after-bs-pipe] [u-1col][after-1col]
[u-table-t7][after-table-type7] [u-table-list][after-table-list] [u-table-ol2][after-table-ol2]
[u-lf][after-list-fence] [u-c4div][after-col4-div] [u-c4f][after-col4-fence]
[u-cpre][after-close-pre] [u-cta][after-close-textarea] [u-empty-list-f][after-empty-list-blank-fence]
[u-notdef][notdef]

para before leading-zero dot
01. item
===
[after-01]: ./ignored-after-01.md

para before leading-zero paren
001) item
===
[after-001]: ./ignored-after-001.md

a \\\\| b | c
|---|---|
===
[after-bs-pipe]: ./ignored-after-bs-pipe.md

Header
---:
===
[after-1col]: ./ignored-after-1col.md

| h |
|---|
<custom-tag>
[bad](./ignored-in-table-type7.md)
\`\`\`

[after-table-type7]: ./missing-after-table-type7.md

| h |
|---|
-
[after-table-list]: ./missing-after-table-list.md

| h |
|---|
2.
[after-table-ol2]: ./missing-after-table-ol2.md

- item
  \`\`\`
  code
[after-list-fence]: ./missing-after-list-fence.md

- item
  \`\`\`
  code
after [real](./missing-after-list-fence-outdent.md)
\`\`\`
[bad](./ignored-in-root-fence-after-outdent.md)
\`\`\`

42. item
    <div>
    [bad](./ignored-in-col4-div.md)
[after-col4-div]: ./missing-after-col4-div.md

42. item
    ~~~
    [bad](./ignored-in-col4-fence.md)
    ~~~
[after-col4-fence]: ./missing-after-col4-fence.md

</pre>
[bad](./ignored-in-close-pre.md)
\`\`\`

[after-close-pre]: ./missing-after-close-pre.md

</textarea>
[bad](./ignored-in-close-textarea.md)
\`\`\`

[after-close-textarea]: ./missing-after-close-textarea.md

> # heading
<custom-tag>
[bad](./ignored-after-quote-heading-type7.md)

>
<custom-tag>
[bad](./ignored-after-empty-quote-type7.md)

> quote
> ===
<custom-tag>
[bad](./ignored-after-quote-setext-type7.md)

-
<custom-tag>
[bad](./ignored-after-empty-list-type7.md)

> quote
<custom-tag>
[ok-lazy-quote](./missing-in-lazy-quote.md)

- item

  para
<custom-tag>
[ok-lazy-list](./missing-in-lazy-list-para.md)

[notdef]:
- "title"

-

  \`\`\`
  code
[after-empty-list-blank-fence]: ./ignored-in-root-fence-after-empty-list.md
`,
  )
  // Also test the unindented-closer case in a separate file because its unclosed root fence runs to EOF.
  fs.writeFileSync(
    path.join(sample.dir, 'content/r13-unindented-closer.md'),
    `---
title: Unindented closer opens root fence
summary: Verifies Opus A12-1 row 3.
kg:
  id: sample-workspace:r13-unindented-closer
  type: guide
  status: active
  audience: private
---

- item
  \`\`\`
  code
\`\`\`

after [a](./ignored-after-unindented-closer.md)
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  const expectedMissing = [
    'missing-after-table-type7.md',
    'missing-after-table-list.md',
    'missing-after-table-ol2.md',
    'missing-after-list-fence.md',
    'missing-after-list-fence-outdent.md',
    'missing-after-col4-div.md',
    'missing-after-col4-fence.md',
    'missing-after-close-pre.md',
    'missing-after-close-textarea.md',
    'missing-in-lazy-quote.md',
    'missing-in-lazy-list-para.md',
  ]
  assert.equal(
    errors.length,
    expectedMissing.length,
    `expected exactly ${expectedMissing.length} unresolved link errors, got ${errors.length}:\n${errors.join('\n')}`,
  )
  for (const name of expectedMissing) {
    assert.ok(
      errors.some((e) => e.includes(name)),
      `expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
    )
  }
  assert.equal(
    errors.some((e) => e.includes('ignored-') || e.includes('"-')),
    false,
    `unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
  )
})

test('strict links match CommonMark/GFM on nested list interruption, quote tabs & deep nesting, marker-line fences/nested lists/5-space code, table->indented-code termination, and balanced ref-def parens (Sol R13 A13-1..A13-4, Opus R13 P3-1/N2)', (t) => {
  const sample = makeSampleProject(t)
  const deepQuote = '> '.repeat(11)
  fs.writeFileSync(
    path.join(sample.dir, 'content/r14-strict-edges.md'),
    `---
title: Round 14 CommonMark/GFM edge cases
summary: Verifies A13-1 through A13-4, P3-1, and N2 strict-link target parity.
kg:
  id: sample-workspace:r14-strict-edges
  type: guide
  status: active
  audience: private
---

[u-tq][after-tab-quote] [u-stq][after-sp-tab-quote] [u-ttq][after-double-tab-quote]
[u-dq][after-deep-quote] [u-dqh][after-deep-quote-h]
[u-sln][after-sameline-nested] [u-5sp][after-5sp-code] [u-4sp][after-4sp-para]
[u-mdiv][after-marker-div] [u-tc][after-table-indented-code] [u-pc][after-para-indented]
[u-bp][bad-paren] [u-op][ok-paren]

- parent
  42. item
      ~~~
      [a](./missing-nested-42-tilde.md)

- parent
  42. item
      <div>
      [b](./missing-nested-42-div.md)

- parent

  42. item
      ~~~
      [in](./ignored-nested-42-after-blank.md)

- parent
  1. item
     ~~~
     [in](./ignored-nested-1.md)

- parent
  1. first
  2. second
     ~~~
     [in](./ignored-nested-sibling-2.md)

>\tquote
[after-tab-quote]: ./ignored-tab-quote.md

> \tquote
[after-sp-tab-quote]: ./ignored-sp-tab-quote.md

>\t\tcode
[after-double-tab-quote]: ./missing-after-double-tab-quote.md

${deepQuote}quote
[after-deep-quote]: ./ignored-deep-quote.md

${deepQuote}# heading
[after-deep-quote-h]: ./missing-after-deep-quote-heading.md

- \`\`\`
  [in](./ignored-in-marker-fence.md)
  \`\`\`
  [after](./missing-after-marker-fence.md)

1. ~~~
   [in](./ignored-in-ol-marker-fence.md)
   ~~~
   [after](./missing-after-ol-marker-fence.md)

- 42. nested
      ~~~
      [in](./ignored-in-sameline-nested-fence.md)
      ~~~
[after-sameline-nested]: ./missing-after-sameline-nested.md

-     code
[after-5sp-code]: ./missing-after-5sp-code.md

-    para
[after-4sp-para]: ./ignored-after-4sp-para.md

- <div>
  [in](./ignored-in-marker-div.md)
[after-marker-div]: ./missing-after-marker-div.md

| a | b |
|---|---|
    code
[after-table-indented-code]: ./missing-after-table-indented-code.md

para
    code
[after-para-indented]: ./ignored-after-para-indented.md

[bad-paren]: ./ignored-unbalanced).md

[ok-paren]: ./missing-balanced(1).md
`,
  )

  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const errors = unresolvedLinkErrors(project)
  const expectedMissing = [
    'missing-nested-42-tilde.md',
    'missing-nested-42-div.md',
    'missing-after-double-tab-quote.md',
    'missing-after-deep-quote-heading.md',
    'missing-after-marker-fence.md',
    'missing-after-ol-marker-fence.md',
    'missing-after-sameline-nested.md',
    'missing-after-5sp-code.md',
    'missing-after-marker-div.md',
    'missing-after-table-indented-code.md',
    'missing-balanced(1).md',
  ]
  assert.equal(
    errors.length,
    expectedMissing.length,
    `expected exactly ${expectedMissing.length} unresolved link errors, got ${errors.length}:\n${errors.join('\n')}`,
  )
  for (const name of expectedMissing) {
    assert.ok(
      errors.some((e) => e.includes(name)),
      `expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
    )
  }
  assert.equal(
    errors.some((e) => e.includes('ignored-')),
    false,
    `unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
  )
  // Also verify scaling on 80k single-line nested quotes and list markers (Sol A13-2 / Opus scaling check).
  const t0 = performance.now()
  assert.deepEqual(scanMarkdownLinks(`${'> '.repeat(80000)}quote\n`), [])
  assert.deepEqual(scanMarkdownLinks(`${'- '.repeat(80000)}item\n`), [])
  assert.deepEqual(scanMarkdownLinks(`> ${'- '.repeat(80000)}item\n`), [])
  assert.ok(performance.now() - t0 < 2000, 'single-line deep container nesting must stay linear')
})

test('strict links enforce container-scoped quote/Setext transitions, inner definition block classification, and arbitrary-depth balanced reference destinations (Sol R14 A14-1..A14-4)', (t) => {
  const sample = makeSampleProject(t)
  const deep33 = `${'('.repeat(33)}a${')'.repeat(33)}`
  const deep32 = `${'('.repeat(32)}a${')'.repeat(32)}`
  const body = `---
title: Round 15 container-scoped transitions and deep reference destinations
summary: Verifies A14-1 through A14-4 positive and negative controls.
kg:
  id: sample-workspace:r15-strict-edges
  type: guide
  status: active
  audience: private
---

[u1][outdent-quote] [u2][cont-quote] [u3][unquoted-setext] [u4][quoted-setext]
[u5][lazy-setext] [u6][shallow-setext] [u7][direct-setext]
[u8][nested-inner-def] [u9][nested-inner-prose] [u10][marker-inner-def]
[u11][quote-inner-def] [u12][quote-para-def] [u13][deep-33] [u14][deep-32]

- > q
>\t\tcode
[outdent-quote]: ./missing-outdent-quote.md

- > q
  >\t\tcode
[cont-quote]: ./ignored-cont-quote.md

- > q
     >\t\tcode
  ===
[unquoted-setext]: ./ignored-unquoted-setext.md

- > q
  > ===
[quoted-setext]: ./missing-quoted-setext.md

- > q
  lazy
  ===
[lazy-setext]: ./ignored-lazy-setext.md

- parent
  - child
  ===
[shallow-setext]: ./ignored-shallow-setext.md

- item
  ===
[direct-setext]: ./missing-direct-setext.md

- - t

      [other]: ./ignored-container-target.md
[nested-inner-def]: ./missing-after-nested-inner-def.md

- - t

      ordinary prose
[nested-inner-prose]: ./ignored-after-nested-prose.md

- [other2]: ./ignored-marker-def-target.md
[marker-inner-def]: ./missing-after-marker-inner-def.md

> [other3]: ./ignored-quote-def-target.md
[quote-inner-def]: ./missing-after-quote-inner-def.md

> quote
> [other4]: ./ignored-quote-para-def-target.md
[quote-para-def]: ./ignored-after-quote-para-def.md

[deep-33]: ./missing-${deep33}.md
[deep-32]: ./missing-${deep32}.md
`
  fs.writeFileSync(path.join(sample.dir, 'content/r15-strict-edges.md'), body)
  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const expectedMissing = [
    'missing-outdent-quote.md',
    'missing-quoted-setext.md',
    'missing-direct-setext.md',
    'missing-after-nested-inner-def.md',
    'missing-after-marker-inner-def.md',
    'missing-after-quote-inner-def.md',
    `missing-${deep33}.md`,
    `missing-${deep32}.md`,
  ]
  const checkErrors = (label) => {
    const errors = unresolvedLinkErrors(project)
    assert.equal(
      errors.length,
      expectedMissing.length,
      `[${label}] expected exactly ${expectedMissing.length} unresolved link errors, got ${errors.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        errors.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
    )
  }
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r15-strict-edges.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')
})

test('strict links enforce CommonMark Phase 1 container stack, multi-line/empty definitions, container precedence, blockquote fences/HTML, and container GFM tables (Sol A15-1..A15-4, Opus R15-1..R15-3, P3-A)', (t) => {
  const sample = makeSampleProject(t)
  const over1000 = 'a'.repeat(1000)
  const ok999 = 'b'.repeat(999)
  const body = `---
title: Round 16 Phase 1 container stack and reference definition semantics
summary: Verifies A15-1..A15-4, R15-1..R15-3, and P3-A in LF and CRLF.
kg:
  id: sample-workspace:r16-phase1
  type: guide
  status: active
  audience: private
---

[u1][a15-1a] [u2][a15-1b] [u3][a15-1c]
[u4][a15-2-1000q] [u5][a15-2-999q] [u6][a15-2-1000l] [u7][a15-2-999l]
[u8][a15-3a] [u9][a15-3b] [u10][a15-3c] [u11][a15-3d] [u12][ml1 ml2]
[u13][a15-4a] [u14][a15-4b] [u15][a15-4c] [u16][a15-4d] [u17][a15-4e]
[u18][r15-1a] [u19][r15-1b] [u20][r15-1c] [u21][r15-1d]
[u22][r15-2a] [u23][r15-2b] [u24][r15-2c]
[u25][shadow] [u26][shadow-empty]
[u27][p3-list-tbl] [u28][p3-quote-tbl] [u29][p3-indented-hdr]

- > q
> ===
> >\t\tcode
[a15-1a]: ./missing-a15-1a.md

- > q
> ===
> > ===
[a15-1b]: ./ignored-a15-1b.md

> - [o1]: ./ignored-a15-1c-inner.md
  >\t\tcode
[a15-1c]: ./ignored-a15-1c.md

> [${over1000}]: ./ignored-1000q-inner.md
[a15-2-1000q]: ./ignored-1000q.md

> [${ok999}]: ./ignored-999q-inner.md
[a15-2-999q]: ./missing-999q.md

- [${over1000}]: ./ignored-1000l-inner.md
[a15-2-1000l]: ./ignored-1000l.md

- [${ok999}]: ./ignored-999l-inner.md
[a15-2-999l]: ./missing-999l.md

> [m1]:
> ./ignored-m1-inner.md
[a15-3a]: ./missing-a15-3a.md

> [m2]: ./ignored-m2-inner.md
> "title"
[a15-3b]: ./missing-a15-3b.md

> [m3]: ./ignored-m3-inner.md
"title"
===
[a15-3c]: ./ignored-a15-3c.md

> [m4]: ./ignored-m4-inner.md
> "multi
> line title"
> ===
[a15-3d]: ./ignored-a15-3d.md

[ml1
ml2]: ./missing-multiline-label.md

[e1]: <>
===
[a15-4a]: ./ignored-a15-4a.md

- [e2]: <>
===
[a15-4b]: ./ignored-a15-4b.md

> [e3]: <>
===
[a15-4c]: ./ignored-a15-4c.md

[e4]: <>
[a15-4d]: ./missing-a15-4d.md

> [e5]: <>
[a15-4e]: ./missing-a15-4e.md

> [c1]: ./ignored-r15-1a-inner.md
    > x
[r15-1a]: ./ignored-r15-1a.md

> - 42. [c2]: ./ignored-r15-1b-inner.md
>       text
[r15-1b]: ./ignored-r15-1b.md

> [c3]: ./ignored-r15-1c-inner.md "t"
     > ===
[r15-1c]: ./ignored-r15-1c.md

42. [c4]:
42. "t"
[r15-1d]: ./ignored-r15-1d.md

- > [c5]:
\t===
[r15-2a]: ./missing-r15-2a.md

- > <div>
     > [c6]: ./ignored-r15-2b-inner.md
     > ===
[r15-2b]: ./missing-r15-2b.md

>\t~~~
>\t[c7]: ./ignored-r15-2c-inner.md
>\t===
[r15-2c]: ./missing-r15-2c.md

> \`\`\`
> [in-q-fence](./ignored-in-quote-fence.md)
> \`\`\`
[after-q-fence](./missing-after-quote-fence.md)

> [shadow]: ./ignored-container-winner.md

[shadow]: ./ignored-later-root-shadowed.md

> [shadow-empty]: <>

[shadow-empty]: ./ignored-later-root-shadowed-empty.md

- | a | b |
  | - | - |
[p3-list-tbl]: ./missing-after-list-table.md

> | a | b |
> | - | - |
[p3-quote-tbl]: ./missing-after-quote-table.md

a
    | b | c |
| - | - |
[p3-indented-hdr]: ./ignored-after-indented-header.md
`
  fs.writeFileSync(path.join(sample.dir, 'content/r16-phase1.md'), body)
  const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
  const expectedMissing = [
    'missing-a15-1a.md',
    'missing-999q.md',
    'missing-999l.md',
    'missing-a15-3a.md',
    'missing-a15-3b.md',
    'missing-multiline-label.md',
    'missing-a15-4d.md',
    'missing-a15-4e.md',
    'missing-r15-2a.md',
    'missing-r15-2b.md',
    'missing-r15-2c.md',
    'missing-after-quote-fence.md',
    'missing-after-list-table.md',
    'missing-after-quote-table.md',
  ]
  const checkErrors = (label) => {
    const errors = unresolvedLinkErrors(project)
    assert.equal(
      errors.length,
      expectedMissing.length,
      `[${label}] expected exactly ${expectedMissing.length} unresolved link errors, got ${errors.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        errors.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
    )
  }
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r16-phase1.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')

  // Verify linear scaling on blank-line runs after deeply nested lists and alternating
  // mismatched GFM delimiter rows following an unclosed `[` label opener.
  const t0 = performance.now()
  assert.equal(
    scanMarkdownLinks(`${'- '.repeat(80000)}x\n${'\n'.repeat(10000)}[r]: ./ok.md\n\n[u][r]\n`).length,
    1,
  )
  assert.equal(
    scanMarkdownLinks(`[a\n| a | b |\n${'| - |\n| - | - |\n'.repeat(25000)}\n[r]: ./ok.md\n\n[u][r]\n`).length,
    1,
  )
  assert.ok(performance.now() - t0 < 2000, 'nested-container blank runs and alternating GFM delimiters must stay linear')
})

test('strict links enforce list-vs-table and table-header precedence, def-only quote type-7 HTML, 4-col continuation ownership, inline-code block/cell boundaries, Unicode case-fold precedence, CR line endings, and linear container scaling (Sol R16 1..7, Opus R16-1..3)', (t) => {
  const sample = makeSampleProject(t)
  const overLabel = 'a'.repeat(1000)
  const overDest = `./${'d'.repeat(4100)}.md`
  const body = `---
title: Round 17 scanner semantics and inline-code boundaries
summary: Verifies Sol R16 1..7 and Opus R16-1..3 across LF, CRLF, and standalone CR.
kg:
  id: sample-workspace:r17-phase1
  type: guide
  status: active
  audience: private
---

[u1][s16-2a] [u2][s16-2b] [u3][s16-2c] [u4][s16-2d] [u5][s16-2e]
[u6][s16-3a] [u7][s16-3b] [u8][s16-3c]
[u9][s16-4a] [u10][s16-4b] [u11][s16-4c]
[u12][ss] [u13][ss-root] [u14][over-dest-dup] [u15][after-over-label]

> | x | y |
> - | - |
[s16-2a]: ./ignored-s16-2a.md

- | x | y |
  - | - |
[s16-2b]: ./ignored-s16-2b.md

| x | y |
- | - |
[s16-2c]: ./ignored-s16-2c.md

[s16-2d]: ./ignored-s16-2d.md "a|b"
| - | - |

[s16-2e]: ./missing-s16-2e.md
| x | y |
| - | - |

- > [c3a]: ./ignored-c3a.md
    <custom/>
[s16-3a]: ./missing-s16-3a.md

- > prose
    <custom/>
[s16-3b]: ./ignored-s16-3b.md

[c3c]: ./ignored-c3c.md
<custom/>
[s16-3c]: ./ignored-s16-3c.md

prose
> 42. [c4a]: <>
    [s16-4a]: ./ignored-s16-4a.md

> 42. [c4b]: <>
    [s16-4b]: ./ignored-s16-4b.md

> [c4c]: <>
[s16-4c]: ./missing-s16-4c.md

[t-backtick]: ./ignored-title-backtick.md "\`"
[u-tb][s16-5a]
\`end\`

> \`open
>
> [u-qb][s16-5b]
> close\`

\`open
# h [u-atx][s16-5c]
close\`

| \`a | [u-th][s16-5d] | b\` |
| - | - | - |

| h1 | h2 | h3 |
| - | - | - |
| \`a | [u-tb2][s16-5e] | b\` |

| \`a\\|[u-esc][s16-5f]\\|b\` | x |
| - | - |

[s16-5a]: ./missing-s16-5a.md
[s16-5b]: ./missing-s16-5b.md
[s16-5c]: ./missing-s16-5c.md
[s16-5d]: ./missing-s16-5d.md
[s16-5e]: ./missing-s16-5e.md
[s16-5f]: ./ignored-s16-5f.md

> [ß]: ./ignored-container-eszett.md

[ss]: ./ignored-later-root-ss.md

[ss-root]: ./missing-ss-root-control.md

[over-dest-dup]: ${overDest}

[over-dest-dup]: ./ignored-after-over-dest.md

[${overLabel}]: ./ignored-over-label.md
[after-over-label]: ./ignored-after-over-label.md
`
  const checkErrors = (label) => {
    const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
    const errors = unresolvedLinkErrors(project)
    const limitErrors = errors.filter((e) => e.includes('link-exceeds-scanner-limit'))
    const unresolved = errors.filter((e) => e.includes('link-target-unresolved'))
    assert.equal(limitErrors.length, 2, `[${label}] expected 2 limit diagnostics (over-dest + over-label), got:\n${errors.join('\n')}`)
    const expectedMissing = [
      'missing-s16-2e.md',
      'missing-s16-3a.md',
      'missing-s16-4c.md',
      'missing-s16-5a.md',
      'missing-s16-5b.md',
      'missing-s16-5c.md',
      'missing-s16-5d.md',
      'missing-s16-5e.md',
      'missing-ss-root-control.md',
    ]
    assert.equal(
      unresolved.length,
      expectedMissing.length,
      `[${label}] expected ${expectedMissing.length} unresolved errors, got ${unresolved.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        unresolved.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
    )
  }

  fs.writeFileSync(path.join(sample.dir, 'content/r17-phase1.md'), body)
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r17-phase1.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')

  // Verify root `[ẞ]` matches `[x][ss]` (CommonMark §4.7 Unicode case folding) and
  // standalone CR line endings suppress inline links inside multiline definition titles (Sol P3 #6/#7, Opus R16-2).
  assert.deepEqual(
    scanMarkdownLinks('[ẞ]: ./first.md\n\n[ss]: ./second.md\n\n[x][ss]\n').map((x) => x.href),
    ['./first.md'],
  )
  assert.deepEqual(
    scanMarkdownLinks('> [a]: ./a.md\r> "title\r> [bad](./missing.md)"\r'),
    [],
  )
  assert.deepEqual(
    scanMarkdownLinks('> [a]: ./a.md\r> "title"\r[r]: ./ok.md\r\r[u][r]\r').map((x) => x.href),
    ['./ok.md'],
  )

  // Verify linear scaling for Sol P2 #1 (deep non-blank list continuations) and
  // Opus R16-1 (deep bullet/ordered lists inside block quotes followed by 80k `>` blank lines, LF and CRLF).
  const t0 = performance.now()
  assert.deepEqual(scanMarkdownLinks(`${'- '.repeat(8000)}x\n${' '.repeat(16000)}cont\n`), [])
  assert.deepEqual(scanMarkdownLinks(`> ${'- '.repeat(80000)}x\n${'>\n'.repeat(80000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`> ${'- '.repeat(80000)}x\r\n${'>\r\n'.repeat(80000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`> ${'1. '.repeat(50000)}x\n${'>\n'.repeat(50000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`[a\n${'<custom/>\n'.repeat(50000)}`), [])
  assert.ok(performance.now() - t0 < 2000, 'deep list continuations and quoted blank runs must stay linear')
})

test('strict links enforce escaped/inline-title code-span precedence, same-container/multiline-title type-7 HTML, paragraph-owned 4-col defs, block/table link barriers, dotless-i folding, multiline image refs, separated shortcuts, and quoted checkboxes (Sol R17 1..9, Opus A17-1..3)', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(path.join(sample.dir, 'content/asset.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  fs.writeFileSync(
    path.join(sample.dir, 'content/ok-target.md'),
    `---
title: OK Target
summary: Valid target for Round 18 controls.
kg:
  id: sample-workspace:ok-target
  type: guide
  status: active
  audience: private
---

# OK Target
`,
  )
  const overLabel = 'a'.repeat(1000)
  const body = `---
title: Round 18 inline-code, type-7 HTML, ownership, and reference semantics
summary: Verifies Sol R17 1..9 and Opus A17-1..3 in LF and CRLF.
kg:
  id: sample-workspace:r18-phase1
  type: guide
  status: active
  audience: private
---

[def-tick]: ./ok-target.md "\`"
\\\`not-code [first](./missing-s17-1a.md) [second](./missing-s17-1b.md) \`

[inline-tick](./ok-target.md "\`") [after-inline-tick](./missing-s17-1c.md) \`

[\`code-in-label\`](./ok-target.md "\`") [after-code-label](./missing-s17-1d.md) \`

\`code-first [killed](./ignored-s17-1e.md "\`")

[a2a]: ./ok-target.md
<custom/>
[z2a](./missing-s17-2a.md)

- [a2b]: ./ok-target.md
  <custom/>
  [z2b](./missing-s17-2b.md)

> [a2c]: ./ok-target.md
> <custom/>
> [z2c](./missing-s17-2c.md)

[a2d]: ./ok-target.md

<custom/>
[z2d](./ignored-s17-2d-blank-html.md)

[mt1]: ./ok-target.md
"multi
<x-y>
[z](./ignored-a17-2-root-title.md) end"

> [mt2]: ./ok-target.md
> "multi
> <x-y>
> [z](./ignored-a17-2-quote-title.md) end"

- > [mt3]: ./ok-target.md
  > "multi
    <x-y>
    [z](./ignored-a17-2-lazy-title.md) end"

[u-mt1][mt1]

[c3a]: <>
    [r3a]: ./missing-s17-3a.md
[r3a]: ./missing-s17-3a.md

[u-3a][r3a]

> [c3b]: <>
    [r3b]: ./missing-s17-3b.md
[r3b]: ./missing-s17-3b.md

[u-3b][r3b]

[c3c]: ./ok-target.md
    [r3c]: ./missing-a17-3.md

[u-3c][r3c]

| [label | text](./ignored-s17-4a-cell.md) |
| - | - |

| [label | a |
| - | - |
| text](./ignored-s17-4b-row.md) | b |

> [label
>
> text](./ignored-s17-4c-qblank.md)

[label
# heading
text](./ignored-s17-4d-atx.md)

| [label \\| text](./missing-s17-4e-escpipe.md) | b |
| - | - |

[${overLabel}]: ./ok-target.md "see [visible](./missing-s17-5-overlabel.md)"

[ı]: ./ignored-dotless-i.md

[i]: ./missing-s17-6-ascii-i.md

[u-i][i]

![caption][ml-img
ref]

[ml-img ref]: ./asset.png

[sc-a] [sc-b] and [sc-c] (parenthetical)

[sc-a]: ./missing-s17-8a.md
[sc-b]: ./missing-s17-8b.md
[sc-c]: ./missing-s17-8c.md

> - [x] quoted task checkbox

> [x] quoted non-list ref

[x]: ./missing-s17-9-nonlist.md
`
  const checkErrors = (label) => {
    const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
    const errors = unresolvedLinkErrors(project)
    const limitErrors = errors.filter((e) => e.includes('link-exceeds-scanner-limit'))
    const unresolved = errors.filter((e) => e.includes('link-target-unresolved'))
    assert.equal(limitErrors.length, 1, `[${label}] expected 1 limit error (>999 label), got:\n${errors.join('\n')}`)
    const expectedMissing = [
      'missing-s17-1a.md',
      'missing-s17-1b.md',
      'missing-s17-1c.md',
      'missing-s17-1d.md',
      'missing-s17-2a.md',
      'missing-s17-2b.md',
      'missing-s17-2c.md',
      'missing-s17-3a.md',
      'missing-s17-3b.md',
      'missing-a17-3.md',
      'missing-s17-4e-escpipe.md',
      'missing-s17-5-overlabel.md',
      'missing-s17-6-ascii-i.md',
      'missing-s17-8a.md',
      'missing-s17-8b.md',
      'missing-s17-8c.md',
      'missing-s17-9-nonlist.md',
    ]
    assert.equal(
      unresolved.length,
      expectedMissing.length,
      `[${label}] expected ${expectedMissing.length} unresolved errors, got ${unresolved.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        unresolved.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-') || e.includes('asset.png')),
      false,
      `[${label}] unexpected literal/suppressed/asset diagnostic:\n${errors.join('\n')}`,
    )
  }

  fs.writeFileSync(path.join(sample.dir, 'content/r18-phase1.md'), body)
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r18-phase1.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')

  // Verify standalone CR parity on multiline image embed and quoted task checkbox
  const crImg = scanMarkdownLinks('![caption][a\rb]\r\r[a b]: ./asset.png\r')
  assert.equal(crImg.length, 1)
  assert.equal(crImg[0].embed, true)
  assert.equal(crImg[0].href, './asset.png')
  assert.deepEqual(scanMarkdownLinks('> - [x] done\r\r[x]: ./x.md\r'), [])

  // Scaling: 50k chained inline links with title backticks + 50k lazy <custom/> inside unmatched quote
  const t0 = performance.now()
  assert.equal(scanMarkdownLinks(`${'[a](./ok.md "`") '.repeat(50000)}\`\n`).length, 50000)
  assert.deepEqual(scanMarkdownLinks(`- > [a\n${'    <custom/>\n'.repeat(50000)}`), [])
  assert.ok(performance.now() - t0 < 2000, 'chained inline-title backticks and lazy type-7 checks must stay linear')
})

test('strict links enforce O(N) lazy type-7 containment, HTML/autolink/empty-link backtick precedence, O(1) GFM checkboxes, quoted/CRLF-999 refs, partial-match ownership, balanced brackets, and shortcut/whitespace-label rules (Sol R18 1..9, Opus R18-1..6)', (t) => {
  const sample = makeSampleProject(t)
  fs.writeFileSync(
    path.join(sample.dir, 'content/ok-target.md'),
    `---
title: OK Target
summary: Valid target for Round 19 controls.
kg:
  id: sample-workspace:ok-target-r19
  type: guide
  status: active
  audience: private
---

# OK Target
`,
  )
  const label499a = 'a'.repeat(499)
  const label499b = 'b'.repeat(499)
  const label500a = 'a'.repeat(500)
  const body = `---
title: Round 19 scanner semantics and backtick/container parity
summary: Verifies Sol R18 1..9 and Opus R18-1..5 across LF, CRLF, and standalone CR.
kg:
  id: sample-workspace:r19-phase1
  type: guide
  status: active
  audience: private
---

> [a2a]: ./ok-target.md
<custom/>
[z2a](./missing-r18-2a-root.md)

> [a2b]: ./ok-target.md
<custom/>
- [z2b](./missing-r18-2b-list.md)

> > [a2c]: ./ok-target.md
> <custom/>
> [z2c](./missing-r18-2c-qq.md)

- > [a2d]: ./ok-target.md
  <custom/>
[z2d](./missing-r18-2d-lq-root.md)

- > [a2e]: ./ok-target.md
  <custom/>
  [z2e](./missing-r18-2e-lq-list.md)

[ok](./ok-target.md "a") [e](<> "\`") [after-empty-dest](./missing-r18-bt-empty-dest.md) \`

[ok](./ok-target.md "a") [](./ok-target.md "\`") [after-empty-label](./missing-r18-bt-empty-label.md) \`

[](./missing-r18-empty-label.md)

<a title="\`"> [after-html-attr](./missing-r18-bt-html-hide.md) \`

\` [in-code-html](./ignored-r18-bt-html-inv.md) <a title="\`">

<https://example.com/\`foo> [after-uri-auto](./missing-r18-bt-uri-hide.md) \`

\` [in-code-uri](./ignored-r18-bt-uri-inv.md) <https://example.com/\`foo>

<foo\`bar@example.com> [after-email-auto](./missing-r18-bt-email-hide.md) \`

x <!-- \` --> [after-comment](./missing-r18-bt-comment.md) \`

![cap][${label499a}
${label499b}]

[${label499a} ${label499b}]: ./missing-r18-999-img.png

![cap][${label500a}
${label499b}]

[${label500a} ${label499b}]: ./ignored-r18-1000-img.png

> [c][q-ml
> full]

> [q-ml
> short]

> ![c][q-ml
> img]

> > [c][q-ml
> > nested]

[q-ml full]: ./missing-r18-q-full.md
[q-ml short]: ./missing-r18-q-short.md
[q-ml img]: ./missing-r18-q-img.png
[q-ml nested]: ./missing-r18-q-nested.md

> 12345. [c6]: <>
>     [r6]: ./missing-r18-partial-own.md
[r6]: ./missing-r18-partial-own.md

[u6][r6]

[sc8a](note text) and [sc8b](<x y> z) and [sc8c]() and [sc8d](<>)

[sc8a]: ./missing-r18-sc-bad-inline1.md
[sc8b]: ./missing-r18-sc-bad-inline2.md
[sc8c]: ./ignored-r18-sc-empty-paren.md
[sc8d]: ./ignored-r18-sc-empty-angle.md

[ws5][
] and [ws5][ ]

[ws5]: ./ignored-r18-ws-collapsed.md

[link [literal]](./missing-r18-bal-inline.md) and [link [a [b]]](./missing-r18-bal-nested.md)

[link [literal]][bal-ref]

[bal-ref]: ./missing-r18-bal-ref.md

[outer [inner-ref]](./ignored-r18-nested-ref-outer.md)

[inner-ref]: ./missing-r18-nested-ref-inner.md
`
  const expectedMissing = [
    'missing-r18-2a-root.md',
    'missing-r18-2b-list.md',
    'missing-r18-2c-qq.md',
    'missing-r18-2d-lq-root.md',
    'missing-r18-2e-lq-list.md',
    'missing-r18-bt-empty-dest.md',
    'missing-r18-bt-empty-label.md',
    'missing-r18-empty-label.md',
    'missing-r18-bt-html-hide.md',
    'missing-r18-bt-uri-hide.md',
    'missing-r18-bt-email-hide.md',
    'missing-r18-bt-comment.md',
    'missing-r18-999-img.png',
    'missing-r18-q-full.md',
    'missing-r18-q-short.md',
    'missing-r18-q-img.png',
    'missing-r18-q-nested.md',
    'missing-r18-partial-own.md',
    'missing-r18-sc-bad-inline1.md',
    'missing-r18-sc-bad-inline2.md',
    'missing-r18-bal-inline.md',
    'missing-r18-bal-nested.md',
    'missing-r18-bal-ref.md',
    'missing-r18-nested-ref-inner.md',
  ]
  const checkErrors = (label) => {
    const project = resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir })
    const errors = unresolvedLinkErrors(project)
    const unresolved = errors.filter((e) => e.includes('link-target-unresolved'))
    assert.equal(
      unresolved.length,
      expectedMissing.length,
      `[${label}] expected ${expectedMissing.length} unresolved errors, got ${unresolved.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        unresolved.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
    )
  }

  fs.writeFileSync(path.join(sample.dir, 'content/r19-phase1.md'), body)
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r19-phase1.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')
  // Verify standalone CR parity on core scanner across every case in the fixture
  const crHrefs = new Set(scanMarkdownLinks(body.replace(/\n/g, '\r')).map((x) => x.href))
  for (const name of expectedMissing) {
    assert.ok(crHrefs.has(`./${name}`), `[CR] expected ./${name}, got: ${[...crHrefs].join(', ')}`)
  }
  assert.equal([...crHrefs].some((h) => h.includes('ignored-')), false, `[CR] unexpected ignored href: ${[...crHrefs].join(', ')}`)

  // Independent GFM §5.3 `[x]` task-checkbox vs reference assertions across LF, CRLF, and CR (Sol R18 #4)
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
    assert.deepEqual(
      scanMarkdownLinks(`> prose${eol}> 2. [x] ordinary prose${eol}${eol}[x]: ./x.md${eol}`).map((l) => l.href),
      ['./x.md'],
      `[${eolName}] non-interrupting 2. [x] must remain a reference link`,
    )
    assert.deepEqual(
      scanMarkdownLinks(`> - [x]${eol}${eol}[x]: ./x.md${eol}`).map((l) => l.href),
      ['./x.md'],
      `[${eolName}] terminal > - [x] with no following content must remain a reference link`,
    )
    assert.deepEqual(
      scanMarkdownLinks(`> - [x]   ${eol}${eol}[x]: ./x.md${eol}`).map((l) => l.href),
      ['./x.md'],
      `[${eolName}] terminal > - [x] with only spaces must remain a reference link`,
    )
    assert.deepEqual(
      scanMarkdownLinks(`> -${eol}>   [x] done${eol}${eol}[x]: ./x.md${eol}`),
      [],
      `[${eolName}] empty list item followed by indented [x] done must be a GFM checkbox`,
    )
    assert.deepEqual(
      scanMarkdownLinks(`> - [x]${eol}>   continued${eol}${eol}[x]: ./x.md${eol}`),
      [],
      `[${eolName}] multiline task item [x]\\ncontinued must be a GFM checkbox`,
    )
    assert.deepEqual(
      scanMarkdownLinks(`- first${eol}${eol}  [x] done${eol}${eol}[x]: ./x.md${eol}`).map((l) => l.href),
      ['./x.md'],
      `[${eolName}] second paragraph of list item must not be a GFM checkbox`,
    )
  }

  // Linear scaling regressions for Opus R18-1, Sol R18 #1, Sol R18 #3, and adversarial inline HTML/brackets
  const t0 = performance.now()
  assert.deepEqual(scanMarkdownLinks(`> [a]: ./a\n${'[a]: ./a\n'.repeat(16000)}${'x"\n<custom/>\n'.repeat(16000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`> [a]: ./a\r\n${'[a]: ./a\r\n'.repeat(16000)}${'x"\r\n<custom/>\r\n'.repeat(16000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`${'> [a]: ./a\n'.repeat(4000)}prose\n${'<x a="1"/>\n'.repeat(4000)}`), [])
  assert.deepEqual(scanMarkdownLinks(`${'> [a]: ./a\n'.repeat(8000)}"unclosed\n${'<custom/>\n'.repeat(8000)}`), [])
  assert.deepEqual(
    scanMarkdownLinks(`[x]: ./x.md\n\n${'> '.repeat(4000)}${'[x] '.repeat(4000)}\n`).map((l) => l.href),
    ['./x.md'],
  )
  assert.deepEqual(
    scanMarkdownLinks(`${'<a x=" '.repeat(5000)} ! > [ok](./ok.md)\n`).map((l) => l.href),
    ['./ok.md'],
  )
  assert.ok(performance.now() - t0 < 2000, 'lazy type-7 dry-runs, deeply quoted checkboxes, and inline HTML scans must stay linear')
})

test('strict links enforce Phase 2 bracket-stack precedence, quoted inline HTML/destinations/titles, 999-char continuations, single-pass HTML decoding, and linear HTML delimiter scaling (Sol R19 1..7, Opus R19-2..4)', (t) => {
  const sample = makeSampleProject(t)
  const runStrictFail = () => {
    try {
      execFileSync(process.execPath, [bin, 'graph', '--validate', '--strict-links', '--project', sample.config], {
        cwd: sample.dir,
        stdio: 'pipe',
      })
      assert.fail('expected strict-links to fail on unresolved Round 20 fixture targets')
    } catch (err) {
      assert.equal(err.status, 1)
      return `${err.stdout?.toString('utf8') ?? ''}\n${err.stderr?.toString('utf8') ?? ''}`
        .split(/\r?\n/)
        .filter((line) => line.includes('link-'))
    }
  }

  fs.writeFileSync(
    path.join(sample.dir, 'content/ok.md'),
    `---
title: Ok
summary: Valid target.
kg:
  id: sample-workspace:ok-r20
  type: guide
  status: active
  audience: private
  origin: human-authored
---

# Ok
`,
  )
  // CodeQL #23 regression: single-pass decodeHtml does not double-unescape `&amp;lt;` -> `<`
  fs.writeFileSync(
    path.join(sample.dir, 'content/entities.html'),
    '<!doctype html><html><head><meta name="atelier:summary" content="Literal &amp;lt;script&amp;gt; &amp;quot;q&amp;quot; &amp;#39;a&amp;#39; and &lt;b&gt;"><title>Entities</title></head><body>Ok</body></html>\n',
  )
  fs.writeFileSync(
    path.join(sample.dir, 'content/entities.html.kg.json'),
    JSON.stringify({
      schema: 'mnstry.source-sidecar@v1',
      asset: 'entities.html',
      title: 'Entities',
      summary: '',
      tags: [],
      kg: {
        id: 'sample-workspace:entities-r20',
        type: 'artifact',
        domain: 'guides',
        status: 'active',
        lifecycle: 'active',
        audience: 'private',
        relations: {},
      },
    }),
  )

  const label499a = 'a'.repeat(499)
  const label499b = 'b'.repeat(499)
  const body = `---
title: R20 Phase 2 Fixture
summary: Exercises CommonMark Phase 1 -> Phase 2 link precedence and strict-links parity.
kg:
  id: sample-workspace:r20-phase2
  type: guide
  status: active
  audience: private
  origin: human-authored
---

[a \`]\`](./ok.md "\`") [z1](./r20-code-close-bracket.md) \`

[a \`[\` b](./ok.md "\`") [z2](./r20-code-open-bracket.md) \`

[a \`]]\` b](./ok.md "\`") [z3](./r20-code-double-bracket.md) \`

[a <i title="]">](./ok.md "\`") [z4](./r20-html-bracket.md) \`

[a <http://x/]>](./ok.md "\`") [z5](./r20-autolink-bracket.md) \`

![a \`]\`](./r20-img-code-bracket.png "\`") [z6](./r20-after-img-code-bracket.md) \`

[a](./ok.md) [b](<./ok.md>) [c](./r20-back\`tick.md) [z7](./r20-after-backtick-dest.md) \`

> x <a
> title="\`"> [z8](./r20-quoted-html-tick.md) \`

> x <a
> title="[z](./ignored-quoted-html-attr.md)">

> [z9](
> ./r20-quoted-dest.md)

> [z10](./r20-quoted-title.md
> "title")

- [z11](
  ./r20-list-dest-title.md
  "title")

[rdeep]: ./r20-depth2-ref.md
[rok]: ./ok.md
[rz]: ./ok.md
[rshort1]: ./r20-spaced-frag-1.md
[rshort2]: ./r20-spaced-frag-2.md
[rshort3]: ./r20-spaced-frag-3.md
[rempty]: <>
[rfrag]: #heading
[rimg]: ./r20-ref-img-in-link.png
[rinimg]: ./ignored-ref-inside-img-alt.md
[${label499a} ${label499b}]: ./r20-list-999.png
[q${label499a.slice(1)} ${label499b}]: ./r20-quote-999.png

[outer [literal [rdeep]]](./ignored-outer-depth2.md)

[outer [rok][undefined]](./r20-outer-unresolved-inner.md)

[outer [inner [rok]]][rz](./r20-adjacent-after-inner-ref.md)

- ![cap][${label499a}
  ${label499b}]

> ![cap][q${label499a.slice(1)}
>   ${label499b}]

[rshort1](#x y)

[](# [rshort2])

[]([rshort3]# \`)

[outer [rempty]](./ignored-after-empty-def.md)

[outer [rfrag]](./ignored-after-frag-def.md)

> [rcont]: ./ignored-container-def.md

[outer [rcont]](./ignored-after-container-def.md)

[![a][rimg]](./r20-outer-around-ref-img.md)

![[in](./ignored-inline-inside-img.md)](./r20-img-strips-inner-link.png)

![[a][rinimg]](./r20-img-strips-inner-ref.png)

![unclosed [in](./r20-unclosed-img-keeps-link.md)

[[a \`]]\` b](./r20-wiki-code-close.md)

[[a <i title="]]"> b](./r20-wiki-html-close.md)

[a [b](bad dest) c](./r20-malformed-inner-outer.md)

| h1 | h2 |
|---|---|
| [c1](./r20-table-col1.md) | [c2](./r20-table-col2.md) | [c3](./ignored-table-surplus.md) |
`

  const expectedMissing = [
    'r20-code-close-bracket.md',
    'r20-code-open-bracket.md',
    'r20-code-double-bracket.md',
    'r20-html-bracket.md',
    'r20-autolink-bracket.md',
    'r20-img-code-bracket.png',
    'r20-after-img-code-bracket.md',
    'r20-back`tick.md',
    'r20-after-backtick-dest.md',
    'r20-quoted-html-tick.md',
    'r20-quoted-dest.md',
    'r20-quoted-title.md',
    'r20-list-dest-title.md',
    'r20-depth2-ref.md',
    'r20-outer-unresolved-inner.md',
    'r20-adjacent-after-inner-ref.md',
    'r20-list-999.png',
    'r20-quote-999.png',
    'r20-spaced-frag-1.md',
    'r20-spaced-frag-2.md',
    'r20-spaced-frag-3.md',
    'r20-ref-img-in-link.png',
    'r20-outer-around-ref-img.md',
    'r20-img-strips-inner-link.png',
    'r20-img-strips-inner-ref.png',
    'r20-unclosed-img-keeps-link.md',
    'r20-wiki-code-close.md',
    'r20-wiki-html-close.md',
    'r20-malformed-inner-outer.md',
    'r20-table-col1.md',
    'r20-table-col2.md',
  ]

  const checkErrors = (label) => {
    const errors = runStrictFail()
    const unresolved = errors.filter((e) => e.includes('link-target-unresolved'))
    assert.equal(
      unresolved.length,
      expectedMissing.length,
      `[${label}] expected ${expectedMissing.length} unresolved errors, got ${unresolved.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        unresolved.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected literal/suppressed diagnostic:\n${errors.join('\n')}`,
    )
  }

  fs.writeFileSync(path.join(sample.dir, 'content/r20-phase2.md'), body)
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r20-phase2.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')

  // Verify standalone CR parity on core scanner across every case in the fixture
  const crHrefs = new Set(scanMarkdownLinks(body.replace(/\n/g, '\r')).map((x) => x.href))
  for (const name of expectedMissing) {
    assert.ok(crHrefs.has(`./${name}`), `[CR] expected ./${name}, got: ${[...crHrefs].join(', ')}`)
  }
  assert.equal([...crHrefs].some((h) => h.includes('ignored-')), false, `[CR] unexpected ignored href: ${[...crHrefs].join(', ')}`)

  // Verify decodeHtml single-pass summary on the HTML sidecar node (CodeQL #23)
  const built = buildCanonicalGraph(resolveProjectConfig({ argv: [`--project=${sample.config}`], cwd: sample.dir }))
  const entityNode = built.nodes.find((n) => n.id === 'sample-workspace:entities-r20')
  assert.equal(entityNode?.summary, 'Literal &lt;script&gt; &quot;q&quot; &#39;a&#39; and <b>')

  // Verify exact UTF-16 range and targetRange on multiline quoted/list links across LF, CRLF, and CR
  for (const eol of ['\n', '\r\n', '\r']) {
    const q = `> 🧭 [wrapped${eol}> label](${eol}> ./missing.md${eol}> "title")${eol}`
    const links = scanMarkdownLinks(q)
    assert.equal(links.length, 1)
    assert.equal(q.slice(links[0].range.start, links[0].range.end), `[wrapped${eol}> label](${eol}> ./missing.md${eol}> "title")`)
    assert.equal(q.slice(links[0].targetRange.start, links[0].targetRange.end), './missing.md')
  }

  // Linear scaling regressions for Sol R19 #1 (unclosed comments across 32k paragraphs and 20k repeated incomplete `<a `)
  const t0 = performance.now()
  assert.deepEqual(scanMarkdownLinks('Text <!-- plain\n\n'.repeat(32000)), [])
  assert.deepEqual(scanMarkdownLinks('[x] ' + '<a '.repeat(20000) + '>'), [])
  assert.deepEqual(scanMarkdownLinks('[x] <a a="' + ' <a b=" c=" '.repeat(5000) + '!>'), [])
  assert.equal(scanMarkdownLinks('[[a]] '.repeat(20000) + '`').length, 20000)
  assert.ok(performance.now() - t0 < 2000, 'inline HTML delimiter searches and wikilink scans must remain linear')
})

test('strict links and Obsidian materialization enforce O(1) image-frame deactivation, isolated monotone wikilink lookahead, JS-trimmed Unicode-whitespace and container-safe wikilink ranges, §6.6 declarations, shared §2.3 NUL handling, lazy type-7 checkboxes, full-label wiki/ref precedence, and escaped targets (Sol R20 1..8, Opus R20-1, Sol R21 1..5, Opus R21-1..4, Sol R22 1..4, Opus R22-1..3)', (t) => {
  const sample = makeSampleProject(t)
  const runStrictFail = () => {
    try {
      execFileSync(process.execPath, [bin, 'graph', '--validate', '--strict-links', '--project', sample.config], {
        cwd: sample.dir,
        stdio: 'pipe',
      })
      assert.fail('expected strict-links to fail on unresolved Round 21/22 fixture targets')
    } catch (err) {
      assert.equal(err.status, 1)
      return `${err.stdout?.toString('utf8') ?? ''}\n${err.stderr?.toString('utf8') ?? ''}`
        .split(/\r?\n/)
        .filter((line) => line.includes('link-'))
    }
  }

  for (const [slug, title] of [
    ['ok', 'Ok'],
    ['a1', 'A1 Note'],
    ['a2', 'A2 Note'],
    ['a3', 'A3 Note'],
    ['a4', 'A4 Note'],
  ]) {
    fs.writeFileSync(
      path.join(sample.dir, `content/${slug}.md`),
      `---
title: ${title}
summary: Enrolled note ${slug}.
kg:
  id: sample-workspace:${slug}-r22
  type: guide
  status: active
  audience: private
  origin: human-authored
---

# ${title}
`,
    )
  }

  const body = `---
title: R22 Fixture
summary: Exercises Round 20 and Round 21 findings from Sol 6.2 and Opus 5.5.
kg:
  id: sample-workspace:r22-fixture
  type: guide
  status: active
  audience: private
  origin: human-authored
---

Text <!D[z](./ignored-decl-inner.md)>

Text <!D\`> [z1](./r21-after-decl-tick.md) \`

Text <!1[z2](./r21-not-a-decl.md)>

[[w1 <!D> <b title="]]> [z](./ignored-spec-short-attr.md)">]]

[[w2 <!D x> <b title="]]> [z](./ignored-spec-spaced-attr.md)">]]

[[w3 <!D> <b title="]]> \`">]] [z3](./r22-spec-short-decl.md) \`

[[w4 <!D x> <b title="]]> \`">]] [z4](./r22-spec-spaced-decl.md) \`

[nul1](./r21-nul\u0000inline.md)

[rnul]: ./r21-nul\u0000ref.md

[rnul]

[x]: ./r21-lazy-checkbox-ref.md
[a1]: ./r22-adj-collapsed-plain.md
[a2]: ./r22-adj-inline-plain.md
[a3|b]: ./r22-adj-collapsed-alias.md
[a4#Part]: ./r22-adj-inline-frag.md

- [x]
<m>

[[a1]][]

[[a2]][z](./ok.md)

[[a3|b]][]

[[a4#Part]][z](./ok.md)
`

  const expectedMissing = [
    'r21-after-decl-tick.md',
    'r21-not-a-decl.md',
    'r22-spec-short-decl.md',
    'r22-spec-spaced-decl.md',
    'r21-nul\uFFFDinline.md',
    'r21-nul\uFFFDref.md',
    'r21-lazy-checkbox-ref.md',
    'r22-adj-collapsed-plain.md',
    'r22-adj-inline-plain.md',
    'r22-adj-collapsed-alias.md',
    'r22-adj-inline-frag.md',
  ]

  const checkErrors = (label) => {
    const errors = runStrictFail()
    const unresolved = errors.filter((e) => e.includes('link-target-unresolved'))
    assert.equal(
      unresolved.length,
      expectedMissing.length,
      `[${label}] expected ${expectedMissing.length} unresolved errors, got ${unresolved.length}:\n${errors.join('\n')}`,
    )
    for (const name of expectedMissing) {
      assert.ok(
        unresolved.some((e) => e.includes(name)),
        `[${label}] expected unresolved error for ${name}, got:\n${errors.join('\n')}`,
      )
    }
    assert.equal(
      errors.some((e) => e.includes('ignored-')),
      false,
      `[${label}] unexpected ignored diagnostic:\n${errors.join('\n')}`,
    )
  }

  fs.writeFileSync(path.join(sample.dir, 'content/r22-fixture.md'), body)
  checkErrors('LF')
  fs.writeFileSync(path.join(sample.dir, 'content/r22-fixture.md'), body.replace(/\n/g, '\r\n'))
  checkErrors('CRLF')

  // Verify standalone CR parity on core scanner plus quoted/spaced lazy type-7 vs real checkboxes across LF, CRLF, and CR
  const crHrefs = new Set(scanMarkdownLinks(body.replace(/\n/g, '\r')).map((x) => x.href))
  for (const name of expectedMissing) {
    assert.ok(crHrefs.has(`./${name}`), `[CR] expected ./${name}, got: ${[...crHrefs].join(', ')}`)
  }
  assert.equal([...crHrefs].some((h) => h.includes('ignored-')), false, `[CR] unexpected ignored href: ${[...crHrefs].join(', ')}`)
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}- [x]${eol}<m>${eol}`).map((l) => l.href), ['./x.md'], `[${eolName}] - [x]\\n<m>`)
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}> - [x]${eol}> <m>${eol}`).map((l) => l.href), ['./x.md'], `[${eolName}] > - [x]\\n> <m>`)
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}- [x] ${eol}<b>${eol}`).map((l) => l.href), ['./x.md'], `[${eolName}] - [x] \\n<b>`)
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}> - [x]${eol}>   <m>${eol}`), [], `[${eolName}] > - [x]\\n>   <m> stays checkbox`)
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}- [x]${eol}<a@b.c>${eol}`), [], `[${eolName}] - [x]\\n<a@b.c> stays checkbox`)
    assert.deepEqual(scanMarkdownLinks(`[x]: ./x.md${eol}${eol}- [x]${eol}foo${eol}`), [], `[${eolName}] - [x]\\nfoo stays checkbox`)
  }

  // Sol R20 #3/#8, Sol R21 #2/#5, Opus R21-1, and Sol R22 #1 / Opus R22-1: verify root, blockquote, list-blockquote, NUL, Unicode-whitespace wikilinks, and escaped Markdown targets through strict validation and Obsidian materialization across LF, CRLF, and CR
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `atelier-r23-mat-${eolName}-`)))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const repoRoot = path.join(root, 'alpha')
    fs.mkdirSync(repoRoot, { recursive: true })
    execFileSync('git', ['init', '-q', repoRoot])
    fs.writeFileSync(
      path.join(root, 'atelier.project.json'),
      JSON.stringify({
        schema: 'mnstry.atelier-project-config@v1',
        name: `r23-mat-${eolName}`,
        roots: { workspace: '.', repoOps: '.' },
        graph: { repoAccessPath: 'repo-access.v1.json', outputPath: 'atelier-output/knowledge.graph.json' },
        projection: { outputRoot: 'atelier-output', readinessPath: 'atelier-output/atelier-readiness.json' },
        repos: [{ name: 'alpha', path: 'alpha', readBoundary: 'team' }],
      }),
    )
    fs.writeFileSync(
      path.join(root, 'repo-access.v1.json'),
      JSON.stringify({
        schema: 'mnstry.atelier-repo-access@v1',
        defaultReadBoundary: 'team',
        repos: { alpha: { readBoundary: 'team' } },
      }),
    )
    const fmEol = eol === '\r' ? '\n' : eol
    const targetText = `---${fmEol}title: Target Note${fmEol}summary: Target note.${fmEol}kg:${fmEol}  id: alpha:target${fmEol}  type: guide${fmEol}  status: active${fmEol}  audience: team${fmEol}---${fmEol}${fmEol}# Target Note${eol}`
    const nulTargetText = `---${fmEol}title: Nul Target${fmEol}summary: Enrolled note with U+FFFD.${fmEol}kg:${fmEol}  id: alpha:nul-target${fmEol}  type: guide${fmEol}  status: active${fmEol}  audience: team${fmEol}---${fmEol}${fmEol}# Nul Target${eol}`
    const sourceText =
      `---${fmEol}title: Source Note${fmEol}summary: Source note.${fmEol}kg:${fmEol}  id: alpha:source${fmEol}  type: guide${fmEol}  status: active${fmEol}  audience: team${fmEol}---${fmEol}${fmEol}` +
      `Root [[target${eol}|root alias]] and [escaped](./target\\.md) and [angled](<./target\\.md>) and [[tar\u0000get|nul alias]].${eol}${eol}` +
      `> Quote [[target${eol}> |quote alias]] here.${eol}${eol}` +
      `- > ListQuote [[target${eol}  > |list-quote alias]] here.${eol}${eol}` +
      `> Spaced [[target ${eol}> |spaced alias]] here.${eol}${eol}` +
      `Unicode [[\u00A0target\u00A0|nbsp alias]] and [[target\f|ff alias]] and [[\u000btarget]] and [[target\u3000]] and [[\uFEFFtarget]].${eol}${eol}` +
      `> NbspQuote [[\u00A0target\u00A0${eol}> |nbsp-quote alias]] here.${eol}`
    const targetBytes = Buffer.from(targetText, 'utf8')
    const nulTargetBytes = Buffer.from(nulTargetText, 'utf8')
    const sourceBytes = Buffer.from(sourceText, 'utf8')
    fs.writeFileSync(path.join(repoRoot, 'target.md'), targetBytes)
    fs.writeFileSync(path.join(repoRoot, 'tar\uFFFDget.md'), nulTargetBytes)
    fs.writeFileSync(path.join(repoRoot, 'source.md'), sourceBytes)

    // Wikilink targetRange stays trimmed to the exact target text (no surrounding ASCII/Unicode space or line break)
    const wikiLinks = scanMarkdownLinks(sourceText).filter((l) => l.syntax === 'wikilink')
    assert.equal(wikiLinks.length, 11)
    assert.equal(sourceText.slice(wikiLinks[0].targetRange.start, wikiLinks[0].targetRange.end), 'target')
    assert.equal(sourceText.slice(wikiLinks[1].targetRange.start, wikiLinks[1].targetRange.end), 'tar\u0000get')
    for (let idx = 2; idx < wikiLinks.length; idx += 1) {
      assert.equal(
        sourceText.slice(wikiLinks[idx].targetRange.start, wikiLinks[idx].targetRange.end),
        'target',
        `[${eolName}] wikilink[${idx}] targetRange should be exact 'target'`,
      )
    }

    const project = resolveProjectConfig({ argv: [`--project=${path.join(root, 'atelier.project.json')}`], cwd: root })
    const canonical = withEligibility(buildCanonicalGraph(project), () => true)
    assert.equal(canonical.ok, true, `[${eolName}] graph build errors: ${canonical.errors.join('\n')}`)
    // Strict link validation must succeed (exit 0) for all Unicode whitespace, NUL, blockquote, and escaped links
    execFileSync(process.execPath, [bin, 'graph', '--validate', '--strict-links', '--project', path.join(root, 'atelier.project.json')], {
      cwd: root,
      stdio: 'pipe',
    })

    const filesByKey = new Map([
      ['alpha/target.md', targetBytes],
      ['alpha/tar\uFFFDget.md', nulTargetBytes],
      ['alpha/source.md', sourceBytes],
    ])
    const readSource = (repoId, rel) => filesByKey.get(`${repoId}/${rel}`)
    const prepared = prepareView({
      snapshot: {
        document: {
          schema: 'atelier-obsidian-source-snapshot/v1',
          snapshotId: `snap-r23-${eolName}`,
          workspaceId: 'ws-r23-test',
          capturedAt: '2026-01-05T10:00:00Z',
          readConsistency: 'single-read',
          graphPin: {
            graphDigest: sha256Digest(Buffer.from(JSON.stringify([canonical.nodes, canonical.edges]))),
            nodeCount: canonical.nodes.length,
            edgeCount: canonical.edges.length,
          },
          versions: { source: '1', config: '1', emitter: '1.0.0' },
          repositories: [
            {
              repoId: 'alpha',
              head: null,
              dirty: false,
              files: canonical.nodes.map((n) => ({
                path: n.path,
                rawDigest: sha256Digest(readSource('alpha', n.path)),
                byteLength: readSource('alpha', n.path).length,
              })),
            },
          ],
        },
        graph: canonical,
        readSource,
      },
      profile: {
        schema: 'atelier-obsidian-corpus-profile/v1',
        workspaceId: 'ws-r23-test',
        repositories: [{ repoId: 'alpha', root: 'repos/alpha', enrollment: 'enrolled' }],
        audience: { allow: ['team'] },
      },
      scope: {
        schema: 'atelier-obsidian-scope/v1',
        scopeId: 'scope-full',
        mode: 'full',
        selector: { all: true },
      },
      clock: () => '2026-01-05T10:00:00Z',
    })
    const sourceNote = prepared.manifest.notes.find((n) => n.nodeId === 'alpha:source')
    const targetNote = prepared.manifest.notes.find((n) => n.nodeId === 'alpha:target')
    const nulTargetNote = prepared.manifest.notes.find((n) => n.nodeId === 'alpha:nul-target')
    assert.ok(sourceNote && targetNote && nulTargetNote, `[${eolName}] missing materialized notes`)
    const emittedText = prepared.files.find((f) => f.path === sourceNote.path).bytes.toString('utf8')

    // Compute exact vault-relative markdown target and wikilink target from the allocated manifest paths
    const relMdTarget = encodeURI(targetNote.path)
    const wikiTarget = targetNote.path
    const nulWikiTarget = nulTargetNote.path
    assert.ok(emittedText.includes(`[escaped](${relMdTarget})`), `[${eolName}] expected exact rewritten escaped link: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[angled](<${relMdTarget}>)`), `[${eolName}] expected exact rewritten angled link: ${JSON.stringify(emittedText)}`)
    assert.equal(emittedText.includes('./target\\.md'), false, `[${eolName}] raw escaped target should be rewritten`)
    assert.ok(emittedText.includes(`[[${wikiTarget}${eol}|root alias]]`), `[${eolName}] expected root multiline wikilink intact: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[${nulWikiTarget}|nul alias]]`), `[${eolName}] expected NUL wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`> Quote [[${wikiTarget}${eol}> |quote alias]] here.`), `[${eolName}] expected blockquote wikilink intact: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`- > ListQuote [[${wikiTarget}${eol}  > |list-quote alias]] here.`), `[${eolName}] expected list-quote wikilink intact: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`> Spaced [[${wikiTarget} ${eol}> |spaced alias]] here.`), `[${eolName}] expected spaced blockquote wikilink intact: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[\u00A0${wikiTarget}\u00A0|nbsp alias]]`), `[${eolName}] expected NBSP wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[${wikiTarget}\f|ff alias]]`), `[${eolName}] expected form-feed wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[\u000b${wikiTarget}|target]]`), `[${eolName}] expected vertical-tab wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[${wikiTarget}\u3000|target]]`), `[${eolName}] expected ideographic-space wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`[[\uFEFF${wikiTarget}|target]]`), `[${eolName}] expected BOM wikilink rewritten cleanly: ${JSON.stringify(emittedText)}`)
    assert.ok(emittedText.includes(`> NbspQuote [[\u00A0${wikiTarget}\u00A0${eol}> |nbsp-quote alias]] here.`), `[${eolName}] expected NBSP blockquote wikilink intact: ${JSON.stringify(emittedText)}`)

    // Re-scan authored body to prove every rewritten wikilink resolves cleanly without pulling `>` into href
    const authoredBody = emittedText.split('## Relations (generated)')[0]
    const rescannedWikis = scanMarkdownLinks(authoredBody).filter((l) => l.syntax === 'wikilink').map((l) => l.href)
    assert.deepEqual(
      rescannedWikis,
      [wikiTarget, nulWikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget, wikiTarget],
      `[${eolName}] rescanned materialized wikilinks must not absorb container markers`,
    )
  }

  // Sol R20 #1 / Opus R20-1 & Sol R20 #2: linear scaling for unclosed `![` + sibling links/refs and consecutive wikilinks with code-span aliases
  const t0 = performance.now()
  assert.deepEqual(scanMarkdownLinks('!['.repeat(32000) + '[]()'.repeat(32000)), [])
  assert.equal(scanMarkdownLinks('[a]: ./a.md\n\n' + '!['.repeat(32000) + '[a][a] '.repeat(32000)).length, 1)
  assert.equal(scanMarkdownLinks('[a]: ./a.md\n\n' + '!['.repeat(32000) + '[a] '.repeat(32000)).length, 1)
  assert.equal(scanMarkdownLinks('[[a|`b`]] '.repeat(32000)).length, 32000)
  const elapsed = performance.now() - t0
  assert.ok(elapsed < 2000, `R20 scaling shapes must remain linear, took ${elapsed.toFixed(1)} ms`)
})
