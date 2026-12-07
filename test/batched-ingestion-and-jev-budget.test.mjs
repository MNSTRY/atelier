import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  INGESTION_BATCH_MAX_SOURCES,
  chunkSourcesForPlans,
  createIngestionStore,
  deduplicateSourcesByDigest,
} from '../src/ingestion/store.mjs'
import { estimateJevTriageBudget } from '../src/ingestion/optional/jev/judgments.mjs'

const DIGEST_A = `sha256:${'a'.repeat(64)}`
const DIGEST_B = `sha256:${'b'.repeat(64)}`
const DIGEST_C = `sha256:${'c'.repeat(64)}`

test('deduplicateSourcesByDigest keeps one canonical entry per valid SHA-256 digest and ignores non-digests', () => {
  const input = [
    { id: 'repo-a:guide', ref: 'docs/guide.md', sourceDigest: DIGEST_A },
    { id: 'repo-b:guide-copy', ref: 'copies/guide.md', sourceDigest: DIGEST_A },
    { id: 'repo-b:empty-sd', ref: 'copies/guide-empty.md', sourceDigest: '', digest: DIGEST_A },
    { id: 'repo-a:notes', ref: 'docs/notes.md', digest: DIGEST_B },
    { id: 'repo-c:pending-1', ref: 'docs/draft-1.md', digest: 'pending' },
    { id: 'repo-c:pending-2', ref: 'docs/draft-2.md', digest: 'pending' },
  ]
  const result = deduplicateSourcesByDigest(input)
  assert.equal(result.totalCount, 6)
  assert.equal(result.uniqueCount, 4)
  assert.equal(result.duplicateCount, 2)
  assert.deepEqual(
    result.unique.map((s) => s.id),
    ['repo-a:guide', 'repo-a:notes', 'repo-c:pending-1', 'repo-c:pending-2'],
  )
  assert.deepEqual(
    result.duplicatesByDigest[DIGEST_A].map((s) => s.id),
    ['repo-a:guide', 'repo-b:guide-copy', 'repo-b:empty-sd'],
  )
})

test('createIngestionStore.plan supports opt-in deduplicateByDigest without changing default planning', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-ingest-dedup-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-local/\n')
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'docs/a.md'), '# Identical note\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'docs/b.md'), '# Identical note\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'docs/c.md'), '# Distinct note\n', 'utf8')

  const store = createIngestionStore({ workspaceRoot: dir, workspaceId: 'ws-dedup' })
  const planInput = {
    scope: { project: 'studio', activity: 'intake' },
    purpose: 'Initial corpus inventory.',
    budget: { maxInputBytes: 65536, maxOutputBytes: 65536, maxAttempts: 16 },
    sources: [
      { id: 'src-a', ref: 'docs/a.md' },
      { id: 'src-b', ref: 'docs/b.md' },
      { id: 'src-c', ref: 'docs/c.md' },
    ],
  }
  const defaultPlan = store.plan(planInput)
  assert.equal(defaultPlan.items.length, 3)

  const dedupPlan = store.plan(planInput, { deduplicateByDigest: true })
  assert.deepEqual(
    dedupPlan.items.map((item) => item.id),
    ['src-a', 'src-c'],
  )
})

test('chunkSourcesForPlans deterministically batches large corpora under the 128-source plan ceiling', () => {
  const sources = Array.from({ length: 300 }, (_, i) => ({ id: `src-${i}`, ref: `docs/item-${i}.md` }))
  const chunks = chunkSourcesForPlans(sources)
  assert.equal(INGESTION_BATCH_MAX_SOURCES, 128)
  assert.deepEqual(
    chunks.map((c) => ({ chunkIndex: c.chunkIndex, offset: c.offset, count: c.count })),
    [
      { chunkIndex: 0, offset: 0, count: 128 },
      { chunkIndex: 1, offset: 128, count: 128 },
      { chunkIndex: 2, offset: 256, count: 44 },
    ],
  )
  assert.throws(() => chunkSourcesForPlans(sources, { maxPerPlan: 129 }), /maxPerPlan/)
  assert.throws(() => chunkSourcesForPlans(sources, { maxPerPlan: 0 }), /maxPerPlan/)
})

test('estimateJevTriageBudget computes deduplicated token cost and projected human review queue offline', () => {
  const sources = [
    { id: 's1', sourceDigest: DIGEST_A, inputBytes: 4000 }, // 1000 tokens
    { id: 's2', sourceDigest: DIGEST_A, inputBytes: 4000 }, // duplicate skipped
    { id: 's3', sourceDigest: DIGEST_B, inputBytes: 2000 }, // 500 tokens
    { id: 's4', sourceDigest: DIGEST_C },                   // fallback 500 tokens
  ]
  const estimate = estimateJevTriageBudget(sources, {
    avgTokensPerSource: 500,
    usdPerMillionInputTokens: 0.042,
    estimatedAmbiguityRate: 0.2,
  })
  assert.equal(estimate.totalSources, 4)
  assert.equal(estimate.uniqueSources, 3)
  assert.equal(estimate.duplicateSourcesSkipped, 1)
  assert.equal(estimate.estimatedInputTokens, 2000)
  assert.equal(estimate.estimatedInputUsd, 0.000084)
  assert.equal(estimate.estimatedHumanReviewItems, 1)
  assert.match(estimate.estimateNotice, /Offline pre-flight estimate/)
})
