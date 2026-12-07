import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  INGESTION_BATCH_MAX_SOURCES,
  createIngestionStore,
  deduplicateSourcesByDigest,
} from '../src/ingestion/store.mjs'
import { estimateJevTriageBudget } from '../src/ingestion/optional/jev/judgments.mjs'

const DIGEST_A = `sha256:${'a'.repeat(64)}`
const DIGEST_B = `sha256:${'b'.repeat(64)}`
const DIGEST_C = `sha256:${'c'.repeat(64)}`

test('deduplicateSourcesByDigest keys by digest + processor identity and ignores non-digests', () => {
  const input = [
    { id: 'repo-a:guide', ref: 'docs/guide.md', sourceDigest: DIGEST_A, processor: { id: 'utf8-lines' } },
    { id: 'repo-b:guide-copy', ref: 'copies/guide.md', sourceDigest: DIGEST_A, processor: { id: 'utf8-lines' } },
    { id: 'repo-b:empty-sd', ref: 'copies/guide-empty.md', sourceDigest: '', digest: DIGEST_A, processor: { id: 'utf8-lines' } },
    { id: 'repo-b:same-bytes-csv', ref: 'copies/guide.csv', sourceDigest: DIGEST_A, processor: { id: 'csv-cells' } },
    { id: 'repo-b:same-bytes-csv-2', ref: 'copies/guide-2.csv', sourceDigest: DIGEST_A, processor: { id: 'csv-cells' } },
    { id: 'repo-a:notes', ref: 'docs/notes.md', digest: DIGEST_B, processor: { id: 'utf8-lines' } },
    { id: 'repo-c:pending-1', ref: 'docs/draft-1.md', digest: 'pending' },
    { id: 'repo-c:pending-2', ref: 'docs/draft-2.md', digest: 'pending' },
  ]
  const result = deduplicateSourcesByDigest(input)
  assert.equal(INGESTION_BATCH_MAX_SOURCES, 128)
  assert.equal(result.totalCount, 8)
  assert.equal(result.uniqueCount, 5)
  assert.equal(result.duplicateCount, 3)
  assert.deepEqual(
    result.unique.map((s) => s.id),
    ['repo-a:guide', 'repo-b:same-bytes-csv', 'repo-a:notes', 'repo-c:pending-1', 'repo-c:pending-2'],
  )
  assert.deepEqual(
    result.duplicatesByDigest[DIGEST_A].map((s) => s.id),
    ['repo-a:guide', 'repo-b:guide-copy', 'repo-b:empty-sd', 'repo-b:same-bytes-csv', 'repo-b:same-bytes-csv-2'],
  )
})

test('createIngestionStore.plan deduplicates by digest + processor and persists a bound companion record', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-ingest-dedup-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-local/\n')
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  const identical = 'col1,col2\nalpha,beta\n'
  fs.writeFileSync(path.join(dir, 'docs/a.txt'), identical, 'utf8')
  fs.writeFileSync(path.join(dir, 'docs/b.txt'), identical, 'utf8')
  fs.writeFileSync(path.join(dir, 'docs/a.csv'), identical, 'utf8')
  fs.writeFileSync(path.join(dir, 'docs/c.md'), '# Distinct note\n', 'utf8')

  const store = createIngestionStore({ workspaceRoot: dir, workspaceId: 'ws-dedup' })
  const planInput = {
    scope: { project: 'studio', activity: 'intake' },
    purpose: 'Initial corpus inventory.',
    budget: { maxInputBytes: 65536, maxOutputBytes: 65536, maxAttempts: 16 },
    sources: [
      { id: 'src-a-txt', ref: 'docs/a.txt' },
      { id: 'src-b-txt', ref: 'docs/b.txt' },
      { id: 'src-a-csv', ref: 'docs/a.csv' },
      { id: 'src-c-md', ref: 'docs/c.md' },
    ],
  }
  const defaultPlan = store.plan(planInput)
  assert.equal(defaultPlan.items.length, 4)
  assert.equal(store.deduplication({ planId: defaultPlan.planId, planDigest: defaultPlan.planDigest }), null)

  const dedupPlan = store.plan(planInput, { deduplicateByDigest: true })
  // docs/b.txt collapses into docs/a.txt (same digest + utf8-lines), while docs/a.csv stays distinct (csv-cells)
  assert.deepEqual(
    dedupPlan.items.map((item) => item.id),
    ['src-a-txt', 'src-a-csv', 'src-c-md'],
  )
  const record = store.deduplication({ planId: dedupPlan.planId, planDigest: dedupPlan.planDigest })
  assert.equal(record.schema, 'mnstry.atelier-ingestion-deduplication@v1')
  assert.equal(record.planId, dedupPlan.planId)
  assert.equal(record.planDigest, dedupPlan.planDigest)
  assert.equal(record.totalCount, 4)
  assert.equal(record.uniqueCount, 3)
  assert.equal(record.duplicateCount, 1)
  assert.equal(record.duplicates.length, 1)
  assert.equal(record.duplicates[0].duplicateId, 'src-b-txt')
  assert.equal(record.duplicates[0].keptId, 'src-a-txt')
  assert.equal(record.duplicates[0].processorId, 'utf8-lines')

  // Required-companion and expectedDigest verification fail closed on mismatch or absence
  const verified = store.deduplication(
    { planId: dedupPlan.planId, planDigest: dedupPlan.planDigest },
    { requireCompanion: true, expectedDigest: record.digest },
  )
  assert.equal(verified.digest, record.digest)
  assert.throws(
    () =>
      store.deduplication(
        { planId: dedupPlan.planId, planDigest: dedupPlan.planDigest },
        { requireCompanion: true, expectedDigest: `sha256:${'0'.repeat(64)}` },
      ),
    (err) => err.code === 'INGESTION_INTEGRITY',
  )
  assert.throws(
    () =>
      store.deduplication(
        { planId: defaultPlan.planId, planDigest: defaultPlan.planDigest },
        { requireCompanion: true },
      ),
    (err) => err.code === 'INGESTION_MISSING',
  )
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
