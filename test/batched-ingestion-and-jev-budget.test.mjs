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

  // Sol R5 A3: plan.nonce carries the dd1: companion commitment so missing or
  // tampered deduplication.json fails closed automatically on status() and deduplication(),
  // while non-deduplicated plans keep loading normally.
  assert.ok(dedupPlan.nonce.startsWith('dd1:'))
  assert.equal(dedupPlan.nonce.length, 36)
  const companionFile = path.join(dir, '.atelier-local/ingestion/plans', dedupPlan.planId, 'deduplication.json')
  const savedCompanion = fs.readFileSync(companionFile)
  fs.unlinkSync(companionFile)
  assert.throws(
    () => store.status({ planId: dedupPlan.planId, planDigest: dedupPlan.planDigest }),
    (err) => err.code === 'INGESTION_MISSING',
  )
  assert.throws(
    () => store.deduplication({ planId: dedupPlan.planId, planDigest: dedupPlan.planDigest }),
    (err) => err.code === 'INGESTION_MISSING',
  )
  // Legacy / non-deduplicated plan still loads fine with no companion
  assert.equal(store.status({ planId: defaultPlan.planId, planDigest: defaultPlan.planDigest }).items.length, 4)

  // Restore companion -> status() succeeds again; tampering companion -> INGESTION_INTEGRITY
  fs.writeFileSync(companionFile, savedCompanion)
  assert.equal(store.status({ planId: dedupPlan.planId, planDigest: dedupPlan.planDigest }).items.length, 3)
  const tampered = JSON.parse(savedCompanion.toString('utf8'))
  tampered.duplicateCount = 99
  fs.writeFileSync(companionFile, JSON.stringify(tampered) + '\n')
  assert.throws(
    () => store.status({ planId: dedupPlan.planId, planDigest: dedupPlan.planDigest }),
    (err) => err.code === 'INGESTION_INTEGRITY',
  )

  // Oversize companion refuses with INGESTION_LIMIT and leaves NO plan.json on disk
  // (128 identical sources collapse to 1 plan item -> tiny ~2KB plan.json, while 127
  // duplicate records carrying ~840-char refs + 128-char IDs exceed 256KB INGESTION_MAX_PLAN_BYTES).
  // Skip deep-path fixture only on win32 where MAX_PATH is 260 chars.
  if (process.platform !== 'win32') {
    const plansDir = path.join(dir, '.atelier-local/ingestion/plans')
    const beforePlans = new Set(fs.readdirSync(plansDir))
    const deepSegments = Array.from({ length: 4 }, (_, idx) => `${String(idx).padStart(2, '0')}-${'p'.repeat(182)}`)
    const hugeDir = path.posix.join('docs', ...deepSegments)
    fs.mkdirSync(path.join(dir, hugeDir), { recursive: true })
    const hugeSources = []
    for (let i = 0; i < 128; i += 1) {
      const idx = String(i).padStart(3, '0')
      const rel = `${hugeDir}/dup-${idx}-${'f'.repeat(135)}.txt`
      fs.writeFileSync(path.join(dir, rel), identical, 'utf8')
      hugeSources.push({ id: `huge-${idx}-${'i'.repeat(55)}`, ref: rel })
    }
    assert.throws(
      () =>
        store.plan(
          {
            scope: { project: 'studio', activity: 'intake' },
            purpose: 'Oversize companion check.',
            budget: { maxInputBytes: 65536, maxOutputBytes: 65536, maxAttempts: 128 },
            sources: hugeSources,
          },
          { deduplicateByDigest: true },
        ),
      (err) => err.code === 'INGESTION_LIMIT',
    )
    const afterPlans = fs.readdirSync(plansDir).filter((name) => !beforePlans.has(name))
    assert.deepEqual(afterPlans, [], 'oversize companion must not publish any plan directory or plan.json')
  }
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

  // Sol R19 #9: estimator shares digest + processor.id identity with deduplicateSourcesByDigest
  const processorDistinct = estimateJevTriageBudget(
    [
      { id: 'p1', sourceDigest: DIGEST_A, inputBytes: 4000, processor: { id: 'utf8-lines', version: '1.0.0' } },
      { id: 'p2', sourceDigest: DIGEST_A, inputBytes: 4000, processor: { id: 'csv-cells', version: '1.0.0' } },
      { id: 'p3', sourceDigest: DIGEST_A, inputBytes: 4000, processor: { id: 'utf8-lines', version: '1.0.0' } },
    ],
    { estimatedAmbiguityRate: 1 },
  )
  assert.equal(processorDistinct.totalSources, 3)
  assert.equal(processorDistinct.uniqueSources, 2)
  assert.equal(processorDistinct.duplicateSourcesSkipped, 1)
  assert.equal(processorDistinct.estimatedInputTokens, 2000)
  assert.equal(processorDistinct.estimatedHumanReviewItems, 2)
})
