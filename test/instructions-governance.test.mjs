import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { createLearningStore } from '../src/learning/store.mjs'
import { applyInstructionAdoption, planInstructionAdoption } from '../src/capabilities/instructions.mjs'
import * as instructionsPublic from '../src/instructions/index.mjs'
import {
  applyInstructionRemove,
  applyInstructionSync,
  auditInstructions,
  inspectInstructionStatus,
  parseGovernedUnits,
  planInstructionRemove,
  planInstructionSync,
} from '../src/instructions/steward.mjs'
import { hashBlockBody, renderToolingBlock } from '../src/instructions/tooling-block.mjs'
import {
  BASELINE_FILE_REL,
  OBSERVATION_LEDGER_REL,
  buildInstructionCandidates,
  inspectInstructionBaseline,
  isValidIsoUtc,
  parseAndValidateObservationLedger,
  parseJsonStrictNoDuplicateKeys,
  recordInstructionBaseline,
  recordInstructionObservation,
  validateInstructionStewardDocument,
} from '../src/instructions/governance.mjs'
import { TOOLING_BLOCK_V1, TOOLING_REV_LEDGER } from '../src/instructions/tooling-block.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BIN = path.join(ROOT, 'bin', 'atelier.mjs')
const posixTest = (name, fn) => test(name, { skip: process.platform === 'win32' ? 'POSIX filesystem semantics required' : false }, fn)

function initRepo(t, { prefix = 'atelier-gov-', ignoreLocal = true, commitInitial = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'tester@example.invalid'])
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Tester'])
  if (ignoreLocal) {
    fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-local/\n', 'utf8')
  }
  if (commitInitial && ignoreLocal) {
    execFileSync('git', ['-C', dir, 'add', '.gitignore'])
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'Initial commit'])
  }
  return dir
}

function runCli(cwd, args) {
  const env = { ...process.env }
  delete env.GITHUB_ACTOR
  delete env.MNSTRY_ATELIER_ACTOR
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env })
}

test('parseGovernedUnits parses sections and practice slots with fence, code-span, and conflict rules', () => {
  const bom = Buffer.from([0xef, 0xbb, 0xbf])
  const doc = [
    '# Agent Rules\r\n',
    'Setext Title\r\n',
    '=======\r\n',
    '\r\n',
    'Intro with unmatched ` backtick on previous paragraph.\r\n',
    '\r\n',
    'Prose with multi-line inline code `start example\r\n',
    'see <!-- atelier:section:inline-example:start --> and\r\n',
    'end example` here.\r\n',
    '\r\n',
    '```markdown\r\n',
    '<<<<<<< HEAD\r\n',
    '=======\r\n',
    '>>>>>>> branch\r\n',
    '<!-- atelier:section:fenced:start -->\r\n',
    '```\r\n',
    '\r\n',
    '<!-- atelier:section:build-policy:start -->\r\n',
    'Always run `atelier doctor`.   \r\n',
    '<!-- atelier:section:build-policy:end -->\r\n',
    '\r\n',
    '<!-- atelier:practice:team-rule:start -->\r\n',
    'Practice body.\r\n',
    '<!-- atelier:practice:team-rule:end -->\r\n',
  ].join('')

  const parsed = parseGovernedUnits(Buffer.concat([bom, Buffer.from(doc, 'utf8')]))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.errors.length, 0)
  assert.equal(parsed.warnings.length, 0)
  assert.deepEqual(
    parsed.units.map((u) => ({ kind: u.kind, id: u.id })),
    [
      { kind: 'section', id: 'build-policy' },
      { kind: 'practice', id: 'team-rule' },
    ],
  )
  assert.equal(parsed.units[0].bodyDigest, `sha256:${hashBlockBody('Always run `atelier doctor`.')}`)

  // Real unclosed backtick followed directly by column-0 section marker is NOT swallowed.
  const backtickThenSection = [
    'Line with unmatched ` backtick',
    '<!-- atelier:section:direct-next:start -->',
    'Body',
    '<!-- atelier:section:direct-next:end -->',
    '',
  ].join('\n')
  const parsedAfterTick = parseGovernedUnits(Buffer.from(backtickThenSection, 'utf8'))
  assert.equal(parsedAfterTick.ok, true)
  assert.equal(parsedAfterTick.units[0].id, 'direct-next')

  // Stray no-space marker is caught cleanly.
  const stray = parseGovernedUnits(Buffer.from('<!--atelier:section:no-space:start-->\nbody\n', 'utf8'))
  assert.equal(stray.ok, false)
  assert.equal(stray.errors[0].code, 'malformed-unit-marker')

  // Conflict stanza enclosing duplicate markers reports conflict-marker-in-unit before duplicate-unit-id.
  const conflicted = [
    '<!-- atelier:section:rules:start -->',
    '<<<<<<< HEAD',
    '<!-- atelier:section:rules:start -->',
    'Variant A',
    '||||||| base',
    'Base',
    '=======',
    'Variant B',
    '>>>>>>> main',
    '<!-- atelier:section:rules:end -->',
    '',
  ].join('\n')
  const conflictParsed = parseGovernedUnits(Buffer.from(conflicted, 'utf8'))
  assert.equal(conflictParsed.ok, false)
  assert.deepEqual(conflictParsed.errors.map((e) => e.code), ['conflict-marker-in-unit'])

  // Duplicate ID across section and practice produces error.
  const crossDup = [
    '<!-- atelier:practice:shared-id:start -->',
    'P',
    '<!-- atelier:practice:shared-id:end -->',
    '<!-- atelier:section:shared-id:start -->',
    'S',
    '<!-- atelier:section:shared-id:end -->',
    '',
  ].join('\n')
  const crossParsed = parseGovernedUnits(Buffer.from(crossDup, 'utf8'))
  assert.equal(crossParsed.ok, false)
  assert.equal(crossParsed.errors.some((e) => e.code === 'duplicate-unit-id'), true)
})

test('practice anomalies and blockOf divergence warn cleanly without failing status or audit', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
    '# Guide',
    '',
    '```markdown',
    '<!-- atelier:practice:example-slot:start -->',
    'Example',
    '<!-- atelier:practice:example-slot:end -->',
    '```',
    '',
    '<!-- atelier:practice:orphan-slot:start -->',
    'Left open intentionally in practice legacy state.',
    '',
  ].join('\n'), 'utf8')

  const status = inspectInstructionStatus({ workspaceRoot: dir })
  assert.equal(status.ok, true)
  assert.equal(status.files[0].governedUnitErrors.length, 0)
  assert.equal(status.files[0].governedUnitWarnings.some((w) => w.code === 'practice-blockof-divergence'), true)
  assert.equal(status.files[0].governedUnitWarnings.some((w) => w.code === 'practice-slot-unparseable'), true)

  const cliAudit = runCli(dir, ['instructions', 'audit', '--json'])
  assert.equal(cliAudit.status, 0, cliAudit.stderr)
  const auditReport = JSON.parse(cliAudit.stdout)
  assert.equal(auditReport.ok, true)
  assert.equal(auditReport.summary.errors, 0)

  // Unclosed fence at EOF emits only malformed-tooling-markers (no duplicate malformed-unit-marker).
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Unclosed\n```md\n<!-- atelier:section:x:start -->\n', 'utf8')
  const unclosedAudit = auditInstructions({ workspaceRoot: dir })
  assert.equal(unclosedAudit.summary.errors, 1)
  assert.equal(unclosedAudit.findings[0].code, 'malformed-tooling-markers')
})

test('read-only commands preserve absent state, preserve custom modes, and refuse redirected private dirs', (t) => {
  // 1. Fresh non-git dir with no .atelier-local.
  const nonGit = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-gov-nongit-')))
  t.after(() => fs.rmSync(nonGit, { recursive: true, force: true }))
  fs.writeFileSync(path.join(nonGit, 'AGENTS.md'), '# Rules\n', 'utf8')

  const candNonGit = buildInstructionCandidates({ workspaceRoot: nonGit })
  assert.equal(candNonGit.ok, true)
  assert.deepEqual(candNonGit.candidates, [])
  const baseNonGit = inspectInstructionBaseline({ workspaceRoot: nonGit })
  assert.equal(baseNonGit.ok, true)
  assert.equal(baseNonGit.status, 'no-baseline')
  assert.equal(fs.existsSync(path.join(nonGit, '.atelier-local')), false)

  // 2. Git repo with custom mode on existing .atelier-local/instruction-steward.
  const repo = initRepo(t)
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Rules\n', 'utf8')
  const stewardDir = path.join(repo, '.atelier-local', 'instruction-steward')
  fs.mkdirSync(stewardDir, { recursive: true, mode: 0o750 })
  if (process.platform !== 'win32') fs.chmodSync(stewardDir, 0o750)

  assert.equal(buildInstructionCandidates({ workspaceRoot: repo }).ok, true)
  assert.equal(inspectInstructionBaseline({ workspaceRoot: repo }).status, 'no-baseline')
  if (process.platform !== 'win32') {
    const mode = fs.lstatSync(stewardDir).mode & 0o777
    assert.equal(mode, 0o750, 'read-only calls must never chmod existing private directories')
  }

  // 3. Redirected ancestor file/symlink refuses without mistaking for absent.
  fs.rmSync(path.join(repo, '.atelier-local'), { recursive: true, force: true })
  fs.writeFileSync(path.join(repo, '.atelier-local'), 'not-a-directory', 'utf8')
  assert.throws(() => buildInstructionCandidates({ workspaceRoot: repo }), /non-directory component/)
  assert.throws(() => inspectInstructionBaseline({ workspaceRoot: repo }), /non-directory component/)
})

posixTest('pre-lock placement guard, hard-link refusal, symlinked ancestor refusal, and corrupt-ledger fail-closed', (t) => {
  // Missing gitignore refuses BEFORE creating operation.lock or observations.ndjson.lock.
  const unignored = initRepo(t, { ignoreLocal: false, commitInitial: false })
  fs.writeFileSync(path.join(unignored, 'AGENTS.md'), '# Rules\n', 'utf8')
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: unignored, workflowKey: 'docs.check', signal: 'missing-guidance', target: 'AGENTS.md' }),
    /git-ignored/,
  )
  assert.equal(fs.existsSync(path.join(unignored, '.atelier-local')), false)

  const preStatus = inspectInstructionBaseline({ workspaceRoot: unignored })
  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: unignored, confirm: preStatus.reviewDigest }),
    /git-ignored/,
  )
  assert.equal(fs.existsSync(path.join(unignored, '.atelier-local')), false)

  // Corrupt ledger refuses both candidates (zero candidates, no sentinel prose leak) and subsequent observe.
  const repo = initRepo(t)
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Rules\n', 'utf8')
  recordInstructionObservation({
    workspaceRoot: repo,
    workflowKey: 'docs.check',
    signal: 'missing-guidance',
    target: 'AGENTS.md',
    at: '2026-12-01T10:00:00.000Z',
  })

  const ledgerAbs = path.join(repo, OBSERVATION_LEDGER_REL)
  const validLine = fs.readFileSync(ledgerAbs, 'utf8')
  const validEvent = JSON.parse(validLine.trim())

  // Test 1: Version gap rejected by BOTH candidates and observe, leaving ledger byte-identical.
  const gapEvent = {
    ...validEvent,
    version: 3,
  }
  const gapSerialized = JSON.stringify(gapEvent)
  const sentinel = 'SENTINEL_CONFIDENTIAL_PROSE_NEVER_PRINT'
  fs.writeFileSync(ledgerAbs, `${validLine}{"extra":"${sentinel}"}\n${gapSerialized}\n`, 'utf8')
  const corruptBytes = fs.readFileSync(ledgerAbs)

  const cliCand = runCli(repo, ['instructions', 'candidates', '--json'])
  assert.equal(cliCand.status, 1)
  assert.equal(cliCand.stdout.includes(sentinel), false)
  assert.equal(cliCand.stderr.includes(sentinel), false)
  const candErr = JSON.parse(cliCand.stdout)
  assert.equal(candErr.ok, false)
  assert.deepEqual(candErr.candidates, [])

  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: repo, workflowKey: 'docs.check', signal: 'repeated-correction', target: 'AGENTS.md' }),
    /observation ledger is invalid/,
  )
  assert.equal(fs.readFileSync(ledgerAbs).equals(corruptBytes), true, 'refused write must leave ledger byte-identical')

  // Test 2: Extra envelope key or wrong actor rejected identically on both paths.
  const extraKeyEvent = { ...validEvent, extraEnvelopeField: 'bad' }
  fs.writeFileSync(ledgerAbs, `${JSON.stringify(extraKeyEvent)}\n`, 'utf8')
  assert.equal(parseAndValidateObservationLedger(fs.readFileSync(ledgerAbs)).ok, false)
  assert.throws(() => buildInstructionCandidates({ workspaceRoot: repo }), /observation ledger validation failed/)
  assert.throws(() => recordInstructionObservation({ workspaceRoot: repo, workflowKey: 'other.flow', signal: 'missing-guidance' }), /observation ledger is invalid/)

  // Test 3: Hard-linked ledger refused.
  fs.writeFileSync(ledgerAbs, validLine, 'utf8')
  const hardCopy = path.join(repo, 'hardlink-copy.bin')
  fs.linkSync(ledgerAbs, hardCopy)
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: repo, workflowKey: 'docs.check', signal: 'missing-guidance' }),
    /hard-linked/,
  )
  assert.throws(() => buildInstructionCandidates({ workspaceRoot: repo }), /hard-linked/)
})

test('observe enforces closed schema, bounds, relational constraints, and contiguous versions', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')

  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'missing-guidance', extraProse: 'no' }),
    /unknown instruction observation fields/,
  )
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'missing-guidance', section: 'build-policy' }),
    /section observation requires target/,
  )
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'unused-section', target: 'AGENTS.md' }),
    /requires section/,
  )
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'missing-guidance', target: `${'a/'.repeat(17)}AGENTS.md` }),
    /16 path segments/,
  )
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'missing-guidance', target: 'a/'.repeat(5) + 'b'.repeat(250) + '/AGENTS.md' }),
    /256 UTF-8 bytes/,
  )
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'docs.check', signal: 'missing-guidance', at: 'Dec 2 2026' }),
    /ISO-8601 UTC/,
  )

  // Repeated --target via CLI exits 2.
  assert.equal(runCli(dir, ['instructions', 'observe', '--workflow', 'docs.check', '--signal', 'missing-guidance', '--target', 'AGENTS.md', '--target', 'GEMINI.md']).status, 2)

  // Valid repeated appends increment version contiguously.
  const r1 = recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'docs.check',
    signal: 'missing-guidance',
    target: './AGENTS.md',
    host: 'claude',
    outcome: 'missing',
    at: '2026-12-01T01:00:00.000Z',
  })
  const r2 = recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'docs.check',
    signal: 'missing-guidance',
    target: 'AGENTS.md',
    host: 'codex',
    outcome: 'missing',
    at: '2026-12-02T01:00:00.000Z',
  })
  assert.equal(r1.observation.version, 1)
  assert.equal(r2.observation.version, 2)
  assert.equal(r1.observation.target, 'AGENTS.md')
  assert.deepEqual(validateInstructionStewardDocument(r1, '#/$defs/observationReceipt'), [])
})

test('candidates enforce distinct-UTC-day anti-burst, cross-workflow retire veto, and per-target windowing', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
    '# Agents',
    '<!-- atelier:section:old-rule:start -->',
    'Legacy instruction.',
    '<!-- atelier:section:old-rule:end -->',
    '',
  ].join('\n'), 'utf8')
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n', 'utf8')

  // Single-day burst (3 missing-guidance on same UTC day) MUST NOT promote.
  for (let i = 1; i <= 3; i += 1) {
    recordInstructionObservation({
      workspaceRoot: dir,
      workflowKey: 'release.check',
      signal: 'missing-guidance',
      target: 'AGENTS.md',
      at: `2026-12-01T0${i}:00:00.000Z`,
    })
  }
  assert.deepEqual(buildInstructionCandidates({ workspaceRoot: dir }).candidates, [])
  const withAll = buildInstructionCandidates({ workspaceRoot: dir, includeInsufficient: true })
  assert.equal(withAll.candidates.length, 1)
  assert.equal(withAll.candidates[0].kind, 'observe')
  assert.equal(withAll.candidates[0].status, 'insufficient-evidence')

  // Two additional distinct UTC days promote AGENTS.md create, plus cross-host reconcile & alsoEligible.
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'release.check',
    signal: 'missing-guidance',
    target: 'AGENTS.md',
    at: '2026-12-02T01:00:00.000Z',
  })
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'release.check',
    signal: 'missing-guidance',
    target: 'AGENTS.md',
    at: '2026-12-03T01:00:00.000Z',
  })
  // Also qualify Gemini missing-guidance and targetless create before partial baseline.
  for (const day of ['01', '02', '03']) {
    recordInstructionObservation({
      workspaceRoot: dir,
      workflowKey: 'gemini.flow',
      signal: 'missing-guidance',
      target: 'GEMINI.md',
      at: `2026-12-${day}T02:00:00.000Z`,
    })
    recordInstructionObservation({
      workspaceRoot: dir,
      workflowKey: 'general.flow',
      signal: 'tool-adoption-miss',
      at: `2026-12-${day}T03:00:00.000Z`,
    })
  }

  // Multi-host reconcile on release.check + AGENTS.md also triggers reconcile on top of create (testing alsoEligible).
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'release.check',
    signal: 'host-drift',
    target: 'AGENTS.md',
    host: 'codex',
    at: '2026-12-04T01:00:00.000Z',
  })
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'release.check',
    signal: 'host-drift',
    target: 'AGENTS.md',
    host: 'claude',
    at: '2026-12-05T01:00:00.000Z',
  })

  // Cross-workflow retire across workflow-a and workflow-b on AGENTS.md#old-rule.
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'workflow.a',
    signal: 'superseded-section',
    target: 'AGENTS.md',
    section: 'old-rule',
    at: '2026-12-01T04:00:00.000Z',
  })
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'workflow.b',
    signal: 'superseded-section',
    target: 'AGENTS.md',
    section: 'old-rule',
    at: '2026-12-02T04:00:00.000Z',
  })

  const beforePartial = buildInstructionCandidates({ workspaceRoot: dir })
  assert.deepEqual(validateInstructionStewardDocument(beforePartial, '#/$defs/candidateReport'), [])
  const releaseCand = beforePartial.candidates.find((c) => c.workflowKey === 'release.check')
  assert.equal(releaseCand.kind, 'reconcile')
  assert.deepEqual(releaseCand.alsoEligible, ['create'])
  const retireCand = beforePartial.candidates.find((c) => c.scope === 'section' && c.kind === 'retire')
  assert.ok(retireCand)
  assert.deepEqual(retireCand.workflows, ['workflow.a', 'workflow.b'])
  assert.equal(retireCand.sectionPresent, true)

  // Any successful-follow vetoes retire in the active window.
  recordInstructionObservation({
    workspaceRoot: dir,
    workflowKey: 'workflow.c',
    signal: 'successful-follow',
    target: 'AGENTS.md',
    section: 'old-rule',
    outcome: 'success',
    at: '2026-12-03T04:00:00.000Z',
  })
  const vetoed = buildInstructionCandidates({ workspaceRoot: dir })
  assert.equal(vetoed.candidates.some((c) => c.kind === 'retire'), false)

  // Partial baseline review for AGENTS.md clears ONLY AGENTS.md pre-baseline evidence; GEMINI.md and general.flow stay!
  const agentsStatus = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['AGENTS.md'] })
  assert.equal(agentsStatus.ok, true)
  recordInstructionBaseline({
    workspaceRoot: dir,
    targets: ['AGENTS.md'],
    confirm: agentsStatus.reviewDigest,
    clock: () => '2026-12-06T00:00:00.000Z',
  })

  const afterPartial = buildInstructionCandidates({ workspaceRoot: dir })
  assert.equal(afterPartial.window.mode, 'since-baseline')
  assert.equal(afterPartial.candidates.some((c) => c.target === 'AGENTS.md'), false)
  assert.equal(afterPartial.candidates.some((c) => c.target === 'GEMINI.md' && c.kind === 'create'), true)
  assert.equal(afterPartial.candidates.some((c) => c.workflowKey === 'general.flow' && c.kind === 'create'), true)

  // --all-history restores pre-baseline AGENTS.md candidates.
  const fullHist = buildInstructionCandidates({ workspaceRoot: dir, allHistory: true })
  assert.equal(fullHist.window.mode, 'all')
  assert.equal(fullHist.candidates.some((c) => c.target === 'AGENTS.md'), true)
})

posixTest('candidates canonicalize symlink aliases at read time and check live section presence', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
    '# Agents',
    '<!-- atelier:section:docs-sync:start -->',
    'Run check.',
    '<!-- atelier:section:docs-sync:end -->',
    '',
  ].join('\n'), 'utf8')
  fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'))

  for (const [day, targ] of [['01', 'CLAUDE.md'], ['02', 'AGENTS.md'], ['03', 'CLAUDE.md']]) {
    recordInstructionObservation({
      workspaceRoot: dir,
      workflowKey: 'docs.sync',
      signal: 'repeated-correction',
      target: targ,
      section: 'docs-sync',
      at: `2026-12-${day}T00:00:00.000Z`,
    })
  }
  const cand = buildInstructionCandidates({ workspaceRoot: dir }).candidates[0]
  assert.equal(cand.target, 'AGENTS.md')
  assert.deepEqual(cand.aliases, ['AGENTS.md', 'CLAUDE.md'])
  assert.equal(cand.targetPresent, true)
  assert.equal(cand.sectionPresent, true)
  assert.equal(cand.evidenceCount, 3)
})

test('baseline anti-bypass, confirmation binding, merge vs --replace, workspace-mismatch, and retargeted alias rules', (t) => {
  const dir = initRepo(t)
  const agentsPath = path.join(dir, 'AGENTS.md')
  const claudePath = path.join(dir, 'CLAUDE.md')
  const geminiPath = path.join(dir, 'GEMINI.md')

  // Initial AGENTS.md with NO trailing newline + BOM + CRLF, CLAUDE.md importing @AGENTS.md with Claude-specific note, GEMINI.md with section.
  const bom = Buffer.from([0xef, 0xbb, 0xbf])
  fs.writeFileSync(agentsPath, Buffer.concat([bom, Buffer.from('# Agents\r\nRule 1', 'utf8')]))
  fs.writeFileSync(claudePath, '# Claude\n\n@AGENTS.md\n\nClaude-specific guidance.\n', 'utf8')
  fs.writeFileSync(geminiPath, '# Gemini\n\n<!-- atelier:section:g-rules:start -->\nBody.\n<!-- atelier:section:g-rules:end -->\n', 'utf8')
  execFileSync('git', ['-C', dir, 'add', '.'])
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'Add instructions'])

  const initialStatus = inspectInstructionBaseline({ workspaceRoot: dir })
  assert.equal(initialStatus.status, 'no-baseline')
  assert.equal(initialStatus.warnings.some((w) => w.code === 'double-load-risk'), false)
  assert.deepEqual(initialStatus.files.map((f) => f.canonicalTarget), ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'])

  // Missing or bad confirm exits 2 in CLI.
  assert.equal(runCli(dir, ['instructions', 'baseline', 'record']).status, 2)
  assert.equal(runCli(dir, ['instructions', 'baseline', 'record', '--confirm', 'bad']).status, 2)

  // Record root baseline.
  const recorded = recordInstructionBaseline({
    workspaceRoot: dir,
    confirm: initialStatus.reviewDigest,
    clock: () => '2026-12-01T00:00:00.000Z',
  })
  assert.match(recorded.gitHead, /^[0-9a-f]{40,64}$/)
  assert.equal(inspectInstructionBaseline({ workspaceRoot: dir }).status, 'clean')

  // Clean POSIX insert at EOF on AGENTS.md classifies as tooling-only-changed (needsReview: false)!
  if (process.platform !== 'win32') {
    const syncPlan = planInstructionSync({ workspaceRoot: dir, targets: ['AGENTS.md'] })
    applyInstructionSync({ workspaceRoot: dir, targets: ['AGENTS.md'], confirm: syncPlan.planDigest })
    const afterSync = inspectInstructionBaseline({ workspaceRoot: dir })
    assert.equal(afterSync.status, 'clean')
    assert.equal(afterSync.needsReview, false)
    assert.equal(afterSync.files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'tooling-only-changed')

    // Anti-bypass 1: Rewrite tooling body and recompute valid marker sha256 -> MUST classify as changed (needsReview: true)!
    const agentsWithTooling = fs.readFileSync(agentsPath, 'utf8')
    const spoofedBody = 'Bypass attempt inside markers.'
    const spoofedBlock = `<!-- atelier:tooling:start rev=1 sha256=${hashBlockBody(spoofedBody)} -->\r\n${spoofedBody}\r\n<!-- atelier:tooling:end -->`
    const spoofed = agentsWithTooling.replace(/<!-- atelier:tooling:start[\s\S]*<!-- atelier:tooling:end -->/, spoofedBlock)
    fs.writeFileSync(agentsPath, spoofed, 'utf8')
    const spoofStatus = inspectInstructionBaseline({ workspaceRoot: dir })
    assert.equal(spoofStatus.status, 'review-recommended')
    assert.equal(spoofStatus.needsReview, true)
    assert.equal(spoofStatus.files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'changed')

    // Anti-bypass 2: Future rev=999 -> MUST classify as changed!
    const futureBlock = `<!-- atelier:tooling:start rev=999 sha256=${'a'.repeat(64)} -->\r\nFuture text.\r\n<!-- atelier:tooling:end -->`
    fs.writeFileSync(agentsPath, agentsWithTooling.replace(/<!-- atelier:tooling:start[\s\S]*<!-- atelier:tooling:end -->/, futureBlock), 'utf8')
    const futureStatus = inspectInstructionBaseline({ workspaceRoot: dir })
    assert.equal(futureStatus.needsReview, true)
    assert.equal(futureStatus.files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'changed')

    // Restore clean synced AGENTS.md and test moved block -> MUST classify as changed!
    fs.writeFileSync(agentsPath, agentsWithTooling, 'utf8')
    const moved = `${renderToolingBlock()}\r\n\r\n# Agents\r\nRule 1\r\n`
    fs.writeFileSync(agentsPath, Buffer.concat([bom, Buffer.from(moved, 'utf8')]))
    const movedStatus = inspectInstructionBaseline({ workspaceRoot: dir })
    assert.equal(movedStatus.needsReview, true)
    assert.equal(movedStatus.files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'changed')

    // Restore original AGENTS.md and test retargeted symlink alias -> MUST return review-recommended!
    fs.writeFileSync(agentsPath, Buffer.concat([bom, Buffer.from('# Agents\r\nRule 1', 'utf8')]))
    fs.unlinkSync(claudePath)
    fs.symlinkSync('AGENTS.md', claudePath)
    const linkStatus = inspectInstructionBaseline({ workspaceRoot: dir })
    const mergedBaseline = recordInstructionBaseline({
      workspaceRoot: dir,
      confirm: linkStatus.reviewDigest,
      clock: () => '2026-12-01T01:00:00.000Z',
    })
    assert.equal(mergedBaseline.aliases.find((a) => a.alias === 'CLAUDE.md').isSymlink, true)

    fs.unlinkSync(claudePath)
    fs.symlinkSync('GEMINI.md', claudePath)
    const retargetedStatus = inspectInstructionBaseline({ workspaceRoot: dir })
    assert.equal(retargetedStatus.status, 'review-recommended')
    assert.equal(retargetedStatus.needsReview, true)
    assert.equal(retargetedStatus.aliases.find((a) => a.alias === 'CLAUDE.md').status, 'retargeted')

    // Partial --target CLAUDE.md inspection/merge MUST NOT falsely flag root AGENTS.md as removed.
    const partialRetarget = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['CLAUDE.md'] })
    assert.equal(partialRetarget.files.some((f) => f.canonicalTarget === 'AGENTS.md' && f.status === 'removed'), false)
    assert.equal(partialRetarget.aliases.find((a) => a.alias === 'CLAUDE.md').status, 'retargeted')

    // Re-restore CLAUDE.md as normal file and check clean tooling update, marker-repair, and remove -> tooling-only-changed!
    fs.unlinkSync(claudePath)
    fs.writeFileSync(claudePath, '# Claude\n\n@AGENTS.md\n\nClaude-specific guidance.\n', 'utf8')
    const baseCleanStat = inspectInstructionBaseline({ workspaceRoot: dir })
    recordInstructionBaseline({ workspaceRoot: dir, confirm: baseCleanStat.reviewDigest })

    // Clean insert -> tooling-only-changed
    const previous = { workspaceRoot: dir, targets: ['AGENTS.md'], currentRev: 1, body: TOOLING_BLOCK_V1 }
    const insPlan = planInstructionSync(previous)
    applyInstructionSync({ ...previous, confirm: insPlan.planDigest })
    assert.equal(inspectInstructionBaseline({ workspaceRoot: dir }).files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'tooling-only-changed')

    // Clean update (rev=1 -> rev=2 via ledger) -> tooling-only-changed
    const rev2Body = '## Updated Tooling Rev 2\nRun `atelier doctor`.'
    const rev2Ledger = { ...TOOLING_REV_LEDGER, 2: hashBlockBody(rev2Body) }
    const updPlan = planInstructionSync({ workspaceRoot: dir, targets: ['AGENTS.md'], currentRev: 2, body: rev2Body, revLedger: rev2Ledger })
    applyInstructionSync({ workspaceRoot: dir, targets: ['AGENTS.md'], confirm: updPlan.planDigest, currentRev: 2, body: rev2Body, revLedger: rev2Ledger })
    const afterUpd = inspectInstructionBaseline({ workspaceRoot: dir, currentRev: 2, revLedger: rev2Ledger })
    assert.equal(afterUpd.files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'tooling-only-changed')

    // Clean remove -> tooling-only-changed (relative to baseline with rev=1 or rev=2!)
    const baseRev2Stat = inspectInstructionBaseline({ workspaceRoot: dir, currentRev: 2, revLedger: rev2Ledger })
    recordInstructionBaseline({ workspaceRoot: dir, confirm: baseRev2Stat.reviewDigest, currentRev: 2, revLedger: rev2Ledger })
    const remPlan = planInstructionRemove({ workspaceRoot: dir, targets: ['AGENTS.md'], currentRev: 2, revLedger: rev2Ledger })
    applyInstructionRemove({ workspaceRoot: dir, targets: ['AGENTS.md'], confirm: remPlan.planDigest, currentRev: 2, revLedger: rev2Ledger })
    assert.equal(inspectInstructionBaseline({ workspaceRoot: dir, currentRev: 2, revLedger: rev2Ledger }).files.find((f) => f.canonicalTarget === 'AGENTS.md').status, 'tooling-only-changed')

    // Re-insert rev=1 and reset clean baseline for subsequent tests.
    fs.writeFileSync(agentsPath, Buffer.concat([bom, Buffer.from('# Agents\r\nRule 1', 'utf8')]))
    const resetStat = inspectInstructionBaseline({ workspaceRoot: dir })
    recordInstructionBaseline({ workspaceRoot: dir, confirm: resetStat.reviewDigest })
  }

  // Merge vs --replace confirmation isolation + stale --replace invalidation:
  const mergeStat = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['GEMINI.md'] })
  const replaceStat = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['GEMINI.md'], replace: true })
  assert.notEqual(mergeStat.reviewDigest, replaceStat.reviewDigest)
  assert.deepEqual(replaceStat.removedFromBaseline.files, ['AGENTS.md', 'CLAUDE.md'])

  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: dir, targets: ['GEMINI.md'], replace: true, confirm: mergeStat.reviewDigest }),
    /exact current reviewDigest/,
  )
  // Concurrent baseline addition invalidates stale --replace confirmation!
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\nUpdated before replace.\n', 'utf8')
  const concurrentMerge = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['AGENTS.md'] })
  recordInstructionBaseline({ workspaceRoot: dir, targets: ['AGENTS.md'], confirm: concurrentMerge.reviewDigest })
  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: dir, targets: ['GEMINI.md'], replace: true, confirm: replaceStat.reviewDigest }),
    /exact current reviewDigest/,
  )

  // Editing GEMINI.md updates section unitChanges.
  fs.writeFileSync(geminiPath, '# Gemini\n\n<!-- atelier:section:g-rules:start -->\nBody updated.\n<!-- atelier:section:g-rules:end -->\n', 'utf8')
  const editedStatus = inspectInstructionBaseline({ workspaceRoot: dir })
  assert.equal(editedStatus.files.find((f) => f.canonicalTarget === 'GEMINI.md').status, 'changed')
  assert.deepEqual(editedStatus.files.find((f) => f.canonicalTarget === 'GEMINI.md').unitChanges.modified, ['g-rules'])

  // Moving workspace root causes workspace-mismatch rather than corrupt error.
  const movedParent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-gov-moved-')))
  t.after(() => fs.rmSync(movedParent, { recursive: true, force: true }))
  const movedDir = path.join(movedParent, 'relocated')
  fs.renameSync(dir, movedDir)
  const mismatch = inspectInstructionBaseline({ workspaceRoot: movedDir })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.status, 'workspace-mismatch')
  assert.match(mismatch.errors[0].message, /--replace/)
  fs.renameSync(movedDir, dir)
})

test('audit reports cross-host parity warnings without false-positive warnings on stubs or unique sections', (t) => {
  const dir = initRepo(t)
  const block = renderToolingBlock()
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), `# Shared\n\n<!-- atelier:section:checks:start -->\nRun A.\n<!-- atelier:section:checks:end -->\n\n${block}\n`, 'utf8')
  // CLAUDE.md stub importing @AGENTS.md must NOT trigger cross-host-tooling-mismatch.
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n@AGENTS.md\n', 'utf8')
  // Independent GEMINI.md absent of tooling AND with diverging checks section AND host-only section.
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n\n<!-- atelier:section:checks:start -->\nRun B.\n<!-- atelier:section:checks:end -->\n\n<!-- atelier:section:gemini-only:start -->\nUnique.\n<!-- atelier:section:gemini-only:end -->\n', 'utf8')

  const audit = auditInstructions({ workspaceRoot: dir })
  assert.equal(audit.ok, true)
  const codes = new Set(audit.findings.map((f) => f.code))
  assert.equal(codes.has('cross-host-tooling-mismatch'), true)
  assert.equal(codes.has('cross-host-section-drift'), true)
  assert.equal(audit.findings.some((f) => f.message.includes('gemini-only')), false)
  assert.equal(audit.findings.some((f) => f.code === 'cross-host-tooling-mismatch' && f.file === 'CLAUDE.md'), false)

  // Duplicated identical non-symlink file detection.
  const sameText = '# Identical Instructions\n\nSame content everywhere.\n'
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), sameText, 'utf8')
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), sameText, 'utf8')
  const dupAudit = auditInstructions({ workspaceRoot: dir })
  assert.equal(dupAudit.findings.some((f) => f.code === 'duplicated-host-file'), true)
})

posixTest('curated ./instructions barrel validates all steward schemas and strips internal hooks', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  const plan = instructionsPublic.planInstructionSync({ workspaceRoot: dir })
  assert.equal(plan.applyAllowed, true)

  // Even if someone passes beforeExchangeHook to public applyInstructionSync, it is stripped cleanly.
  let hookCalled = false
  const receipt = instructionsPublic.applyInstructionSync({
    workspaceRoot: dir,
    confirm: plan.planDigest,
    beforeExchangeHook: () => { hookCalled = true },
  })
  assert.equal(receipt.ok, true)
  assert.equal(hookCalled, false)
  assert.equal(typeof instructionsPublic.recordInstructionObservation, 'function')
  assert.equal(typeof instructionsPublic.buildInstructionCandidates, 'function')
  assert.equal(typeof instructionsPublic.inspectInstructionBaseline, 'function')
  assert.equal(typeof instructionsPublic.recordInstructionBaseline, 'function')

  // Verify --help mentions observe, candidates, and baseline cleanly.
  const helpOut = runCli(dir, ['instructions', '--help']).stdout
  assert.match(helpOut, /\bobserve\b/)
  assert.match(helpOut, /\bcandidates\b/)
  assert.match(helpOut, /\bbaseline\b/)

  // Verify end-to-end CLI flow: observe -> candidates -> baseline status -> baseline record -> clean candidates.
  for (const day of ['01', '02', '03']) {
    const obsRes = runCli(dir, [
      'instructions', 'observe',
      '--workflow', 'cli.docs',
      '--signal', 'missing-guidance',
      '--target', 'AGENTS.md',
      '--host', 'claude',
      '--outcome', 'missing',
      '--json',
    ])
    assert.equal(obsRes.status, 0, obsRes.stderr)
    assert.equal(JSON.parse(obsRes.stdout).ok, true)
  }
  // Bare `baseline` defaults to status, emits reviewDigest, and records cleanly.
  const bareBase = runCli(dir, ['instructions', 'baseline', '--json'])
  assert.equal(bareBase.status, 0, bareBase.stderr)
  const baseJson = JSON.parse(bareBase.stdout)
  assert.equal(baseJson.status, 'no-baseline')
  const recRes = runCli(dir, ['instructions', 'baseline', 'record', '--confirm', baseJson.reviewDigest, '--json'])
  assert.equal(recRes.status, 0, recRes.stderr)
  assert.equal(JSON.parse(recRes.stdout).files[0].canonicalTarget, 'AGENTS.md')
  // Wait for baseline status -> clean, and bogus sub-action -> exit 2.
  assert.equal(JSON.parse(runCli(dir, ['instructions', 'baseline', 'status', '--json']).stdout).status, 'clean')
  assert.equal(runCli(dir, ['instructions', 'baseline', 'bogus']).status, 2)
})

posixTest('regression fixes: malformed baseline status, --replace recovery, nested merge, partial confirm binding, and partial removals', (t) => {
  // 1. Malformed tooling block produces structured status: error with toolingState: null (no schema crash).
  const malDir = initRepo(t)
  fs.writeFileSync(path.join(malDir, 'AGENTS.md'), '# A\n<!-- atelier:tooling:end -->\n', 'utf8')
  const malRes = runCli(malDir, ['instructions', 'baseline', 'status', '--json'])
  assert.equal(malRes.status, 1)
  const malJson = JSON.parse(malRes.stdout)
  assert.equal(malJson.status, 'error')
  assert.equal(malJson.files[0].toolingState, null)

  // 2. Relocated workspace (--replace recovery) & corrupt baseline (--replace + candidates --all-history).
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\nRule A.\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\nRule G.\n', 'utf8')
  fs.mkdirSync(path.join(dir, 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'pkg', 'AGENTS.md'), '# Pkg Agents\nSub rule.\n', 'utf8')

  const rootPre = inspectInstructionBaseline({ workspaceRoot: dir })
  recordInstructionBaseline({ workspaceRoot: dir, confirm: rootPre.reviewDigest })

  // Merge nested pkg/AGENTS.md into root baseline -> subsequent plain status MUST keep it unchanged!
  const pkgPre = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['pkg/AGENTS.md'] })
  const afterPkgMerge = recordInstructionBaseline({ workspaceRoot: dir, targets: ['pkg/AGENTS.md'], confirm: pkgPre.reviewDigest })
  assert.equal(afterPkgMerge.scope, 'root')
  const rootAfterPkg = inspectInstructionBaseline({ workspaceRoot: dir })
  assert.equal(rootAfterPkg.status, 'clean')
  assert.equal(rootAfterPkg.files.find((f) => f.canonicalTarget === 'pkg/AGENTS.md')?.status, 'unchanged')

  // Partial confirm isolation: --target AGENTS.md digest MUST NOT confirm root record.
  const partialAgents = inspectInstructionBaseline({ workspaceRoot: dir, targets: ['AGENTS.md'] })
  const rootStatusAgain = inspectInstructionBaseline({ workspaceRoot: dir })
  assert.notEqual(partialAgents.reviewDigest, rootStatusAgain.reviewDigest)
  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: dir, confirm: partialAgents.reviewDigest }),
    /exact current reviewDigest/,
  )

  // Relocate checkout and recover end-to-end with --replace.
  const movedParent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-reloc-')))
  t.after(() => fs.rmSync(movedParent, { recursive: true, force: true }))
  const movedDir = path.join(movedParent, 'moved-checkout')
  fs.renameSync(dir, movedDir)
  const mismatch = inspectInstructionBaseline({ workspaceRoot: movedDir })
  assert.equal(mismatch.status, 'workspace-mismatch')
  assert.equal(mismatch.reviewDigest, null)

  const replaceMismatch = inspectInstructionBaseline({ workspaceRoot: movedDir, replace: true })
  assert.equal(replaceMismatch.ok, true)
  assert.equal(replaceMismatch.needsReview, true)
  assert.ok(replaceMismatch.reviewDigest)
  assert.deepEqual(replaceMismatch.removedFromBaseline.files, ['pkg/AGENTS.md'])
  const replaced = recordInstructionBaseline({
    workspaceRoot: movedDir,
    replace: true,
    confirm: replaceMismatch.reviewDigest,
  })
  assert.equal(replaced.files.some((f) => f.canonicalTarget === 'pkg/AGENTS.md'), false)
  assert.equal(inspectInstructionBaseline({ workspaceRoot: movedDir }).status, 'clean')

  // Corrupt baseline.json: blocked on plain status/candidates, recoverable on candidates --all-history & baseline --replace.
  recordInstructionObservation({
    workspaceRoot: movedDir,
    workflowKey: 'corrupt.flow',
    signal: 'missing-guidance',
    at: '2026-12-01T00:00:00.000Z',
  })
  fs.writeFileSync(path.join(movedDir, BASELINE_FILE_REL), '{not-valid', 'utf8')
  assert.throws(() => buildInstructionCandidates({ workspaceRoot: movedDir }), /corrupt/)
  const allHist = buildInstructionCandidates({ workspaceRoot: movedDir, includeInsufficient: true, allHistory: true })
  assert.equal(allHist.ok, true)
  assert.equal(allHist.candidates.length, 1)
  const recoverCorrupt = inspectInstructionBaseline({ workspaceRoot: movedDir, replace: true })
  assert.equal(recoverCorrupt.ok, true)
  assert.equal(recoverCorrupt.needsReview, true)
  recordInstructionBaseline({ workspaceRoot: movedDir, replace: true, confirm: recoverCorrupt.reviewDigest })
  assert.equal(inspectInstructionBaseline({ workspaceRoot: movedDir }).status, 'clean')

  // Partial removal of AGENTS.md while CLAUDE.md -> AGENTS.md symlink dangles refuses cleanly with reviewDigest: null.
  fs.symlinkSync('AGENTS.md', path.join(movedDir, 'CLAUDE.md'))
  const withLink = inspectInstructionBaseline({ workspaceRoot: movedDir })
  recordInstructionBaseline({ workspaceRoot: movedDir, confirm: withLink.reviewDigest })
  fs.unlinkSync(path.join(movedDir, 'AGENTS.md'))
  const partialRemoveDangling = inspectInstructionBaseline({ workspaceRoot: movedDir, targets: ['AGENTS.md'] })
  assert.equal(partialRemoveDangling.ok, false)
  assert.equal(partialRemoveDangling.reviewDigest, null)
  assert.equal(partialRemoveDangling.aliases.some((a) => a.alias === 'CLAUDE.md' && a.status === 'invalid'), true)

  // Explicit scope removal drops removed target from explicitTargets cleanly.
  const expDir = initRepo(t)
  fs.writeFileSync(path.join(expDir, 'AGENTS.md'), '# A\n', 'utf8')
  fs.mkdirSync(path.join(expDir, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(expDir, 'sub', 'GEMINI.md'), '# G\n', 'utf8')
  const expInit = inspectInstructionBaseline({ workspaceRoot: expDir, targets: ['AGENTS.md', 'sub/GEMINI.md'] })
  recordInstructionBaseline({ workspaceRoot: expDir, targets: ['AGENTS.md', 'sub/GEMINI.md'], confirm: expInit.reviewDigest })
  fs.unlinkSync(path.join(expDir, 'sub', 'GEMINI.md'))
  const expDrop = inspectInstructionBaseline({ workspaceRoot: expDir, targets: ['sub/GEMINI.md'] })
  assert.equal(expDrop.ok, true)
  const expAfter = recordInstructionBaseline({ workspaceRoot: expDir, targets: ['sub/GEMINI.md'], confirm: expDrop.reviewDigest })
  assert.deepEqual(expAfter.explicitTargets, ['AGENTS.md'])
  assert.equal(inspectInstructionBaseline({ workspaceRoot: expDir }).status, 'clean')
})

posixTest('security preflight, case-folded git tracking, lock-owner gitignore, duplicate JSON keys, and size cap', (t) => {
  // 1. Corrupt ledger leaves custom mode 0750 untouched and creates zero lock-owner records.
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  const stewardDir = path.join(dir, '.atelier-local', 'instruction-steward')
  fs.mkdirSync(stewardDir, { recursive: true })
  fs.chmodSync(stewardDir, 0o750)
  const ledgerAbs = path.join(dir, OBSERVATION_LEDGER_REL)
  fs.writeFileSync(ledgerAbs, '{}\n', 'utf8')
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: dir, workflowKey: 'sec.flow', signal: 'missing-guidance' }),
    /observation ledger is invalid/,
  )
  assert.equal(fs.statSync(stewardDir).mode & 0o777, 0o750)
  assert.equal(fs.existsSync(path.join(stewardDir, 'observations.ndjson.lock.owners')), false)

  // Duplicate JSON object key in ledger rejected fail-closed.
  const validRec = initRepo(t)
  fs.writeFileSync(path.join(validRec, 'AGENTS.md'), '# Agents\n', 'utf8')
  recordInstructionObservation({ workspaceRoot: validRec, workflowKey: 'dup.flow', signal: 'missing-guidance' })
  const validRaw = fs.readFileSync(path.join(validRec, OBSERVATION_LEDGER_REL), 'utf8').trim()
  const dupLine = validRaw.replace('"signal":"missing-guidance"', '"signal":"host-drift","signal":"missing-guidance"')
  assert.equal(parseAndValidateObservationLedger(Buffer.from(`${dupLine}\n`, 'utf8')).ok, false)

  // Hard-linked baseline.json refuses record BEFORE creating operation.lock.owners.
  const bRepo = initRepo(t)
  fs.writeFileSync(path.join(bRepo, 'AGENTS.md'), '# Agents\n', 'utf8')
  const bInit = inspectInstructionBaseline({ workspaceRoot: bRepo })
  recordInstructionBaseline({ workspaceRoot: bRepo, confirm: bInit.reviewDigest })
  fs.rmSync(path.join(bRepo, '.atelier-local/capabilities/instructions'), { recursive: true, force: true })
  fs.linkSync(path.join(bRepo, BASELINE_FILE_REL), path.join(bRepo, 'baseline-hardlink.json'))
  fs.writeFileSync(path.join(bRepo, 'AGENTS.md'), '# Agents\nEdited.\n', 'utf8')
  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: bRepo, confirm: bInit.reviewDigest }),
    /hard-linked/,
  )
  assert.equal(fs.existsSync(path.join(bRepo, '.atelier-local/capabilities/instructions/operation.lock.owners')), false)

  // 2. Ignoring only the data leaf without covering lock-owner records is refused.
  const leafOnly = initRepo(t, { ignoreLocal: false, commitInitial: false })
  fs.writeFileSync(path.join(leafOnly, '.gitignore'), '.atelier-local/instruction-steward/observations.ndjson\n', 'utf8')
  fs.writeFileSync(path.join(leafOnly, 'AGENTS.md'), '# Agents\n', 'utf8')
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: leafOnly, workflowKey: 'lock.cov', signal: 'missing-guidance' }),
    /git-ignored/,
  )

  // 3. Case-insensitive .ATELIER-LOCAL tracked check on write AND read.
  const caseRepo = initRepo(t)
  fs.writeFileSync(path.join(caseRepo, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.mkdirSync(path.join(caseRepo, '.ATELIER-LOCAL/instruction-steward'), { recursive: true })
  fs.writeFileSync(path.join(caseRepo, '.ATELIER-LOCAL/instruction-steward/probe.txt'), 'x\n', 'utf8')
  execFileSync('git', ['-C', caseRepo, 'add', '-f', '.ATELIER-LOCAL/instruction-steward/probe.txt'])
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: caseRepo, workflowKey: 'case.flow', signal: 'missing-guidance' }),
    /tracked private/,
  )
  assert.throws(() => inspectInstructionBaseline({ workspaceRoot: caseRepo }), /tracked private/)

  // 4. Oversized (> 1 MiB) baseline rejected BEFORE issuing reviewDigest.
  const hugeDir = initRepo(t)
  const units = []
  for (let i = 0; i < 6500; i += 1) {
    units.push(`<!-- atelier:section:u-${i}:start -->\nx\n<!-- atelier:section:u-${i}:end -->`)
  }
  fs.writeFileSync(path.join(hugeDir, 'AGENTS.md'), `${units.join('\n')}\n`, 'utf8')
  const hugeStatus = inspectInstructionBaseline({ workspaceRoot: hugeDir })
  assert.equal(hugeStatus.ok, false)
  assert.equal(hugeStatus.status, 'error')
  assert.equal(hugeStatus.reviewDigest, null)
  assert.equal(hugeStatus.errors.some((e) => e.code === 'baseline-byte-limit'), true)

  // 5. Large junk ledger caps diagnostics at <= 51 with ledger-diagnostics-truncated & omits schema on CLI failureReport.
  const spamDir = initRepo(t)
  fs.mkdirSync(path.dirname(path.join(spamDir, OBSERVATION_LEDGER_REL)), { recursive: true })
  fs.writeFileSync(path.join(spamDir, OBSERVATION_LEDGER_REL), '{bad\n'.repeat(200), 'utf8')
  const spamCheck = parseAndValidateObservationLedger(fs.readFileSync(path.join(spamDir, OBSERVATION_LEDGER_REL)))
  assert.equal(spamCheck.ok, false)
  assert.equal(spamCheck.diagnostics.length, 51)
  assert.equal(spamCheck.diagnostics.at(-1).code, 'ledger-diagnostics-truncated')
  const spamCli = runCli(spamDir, ['instructions', 'candidates', '--json'])
  assert.equal(spamCli.status, 1)
  const spamJson = JSON.parse(spamCli.stdout)
  assert.equal(spamJson.ok, false)
  assert.equal(Object.hasOwn(spamJson, 'schema'), false)
})

test('parser, EOF tooling proof, stub governed units, schema bounds, timestamp instants, and CLI redaction', (t) => {
  // 1. Multiline HTML comment prevents false fences; escaped backtick does not hide stray marker; list items isolate backticks; dual stray markers classified.
  const md = [
    '<!--',
    '```js',
    'inside comment',
    '-->',
    '- first item with unmatched `tick',
    '- second item <!-- atelier:section:hidden-stray:start --> `closing',
    'text with \\` <!-- atelier:section:escaped-tick-stray:start -->',
    '<!-- atelier:practice:p1 --> <!-- atelier:section:s1 -->',
    '<!-- atelier:section:live:start -->',
    'Real content.',
    '<!-- atelier:section:live:end -->',
    '',
  ].join('\n')
  const scan = parseGovernedUnits(Buffer.from(md, 'utf8'))
  assert.equal(scan.skippedDueToUnclosedFence, false)
  assert.deepEqual(scan.units.map((u) => u.id), ['live'])
  assert.equal(scan.errors.length, 3)
  assert.equal(scan.warnings.some((w) => w.code === 'practice-slot-unparseable'), true)

  // Section + practice id collision emits duplicate-unit-id without extra practice-blockof-divergence.
  const collide = [
    '<!-- atelier:section:same-id:start -->',
    'A',
    '<!-- atelier:section:same-id:end -->',
    '<!-- atelier:practice:same-id:start -->',
    'B',
    '<!-- atelier:practice:same-id:end -->',
    '',
  ].join('\n')
  const colRes = parseGovernedUnits(Buffer.from(collide, 'utf8'))
  assert.equal(colRes.errors.some((e) => e.code === 'duplicate-unit-id'), true)
  assert.equal(colRes.warnings.some((w) => w.code === 'practice-blockof-divergence'), false)

  // 2. Exact EOF trailing-EOL edit alongside tooling insert classifies as changed (not tooling-only-changed).
  const eofRepo = initRepo(t)
  const eofAgents = path.join(eofRepo, 'AGENTS.md')
  fs.writeFileSync(eofAgents, '# Agents\n\n\n', 'utf8')
  const eofBase = inspectInstructionBaseline({ workspaceRoot: eofRepo })
  recordInstructionBaseline({ workspaceRoot: eofRepo, confirm: eofBase.reviewDigest })
  fs.writeFileSync(eofAgents, `# Agents\n${renderToolingBlock()}\n`, 'utf8')
  const afterTrimInsert = inspectInstructionBaseline({ workspaceRoot: eofRepo })
  assert.equal(afterTrimInsert.needsReview, true)
  assert.equal(afterTrimInsert.files[0].status, 'changed')

  // 3. Orphan section in CLAUDE.md import stub fails `instructions status` cleanly while keeping sync deduplication.
  const stubDir = initRepo(t)
  fs.writeFileSync(path.join(stubDir, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.writeFileSync(path.join(stubDir, 'CLAUDE.md'), '# Claude\n@AGENTS.md\n<!-- atelier:section:orphan:start -->\nBody\n', 'utf8')
  const stRes = runCli(stubDir, ['instructions', 'status', '--json'])
  assert.equal(stRes.status, 1)
  const stJson = JSON.parse(stRes.stdout)
  assert.equal(stJson.ok, false)
  assert.equal(stJson.skippedImports[0].governedUnitErrors.length > 0, true)

  // 4. Schema validates calendar dates, normalized paths, and observation relation rules.
  const badDateErrs = validateInstructionStewardDocument({
    schema: 'mnstry.atelier-instructions-observation-receipt@v1',
    ok: true,
    observation: {
      id: `event-${'a'.repeat(32)}`,
      workflowKey: 'bad.date',
      version: 1,
      signal: 'missing-guidance',
      target: 'AGENTS.md',
      section: null,
      host: null,
      outcome: 'unknown',
      observedAt: '2026-02-31T00:00:00Z',
    },
    storage: OBSERVATION_LEDGER_REL,
    authority: { telemetry: false, egress: false, promptCapture: false },
  }, '#/$defs/observationReceipt')
  assert.equal(badDateErrs.length > 0, true)

  const badRelErrs = validateInstructionStewardDocument({
    schema: 'mnstry.atelier-instructions-observation-receipt@v1',
    ok: true,
    observation: {
      id: `event-${'a'.repeat(32)}`,
      workflowKey: 'bad.rel',
      version: 1,
      signal: 'unused-section',
      target: '../AGENTS.md',
      section: null,
      host: null,
      outcome: 'unknown',
      observedAt: '2026-12-01T00:00:00Z',
    },
    storage: OBSERVATION_LEDGER_REL,
    authority: { telemetry: false, egress: false, promptCapture: false },
  }, '#/$defs/observationReceipt')
  assert.equal(badRelErrs.length > 0, true)

  // Baseline { files: {} } returns schema error cleanly without crashing.
  const badShapeErrs = validateInstructionStewardDocument({ files: {} }, '#/$defs/baselineDocument')
  assert.equal(badShapeErrs.length > 0, true)

  // 5. Timestamp instant comparison & practice slot does not set sectionPresent.
  const tsDir = initRepo(t)
  fs.writeFileSync(path.join(tsDir, 'AGENTS.md'), [
    '# Agents',
    '<!-- atelier:practice:p-slot:start -->',
    'P.',
    '<!-- atelier:practice:p-slot:end -->',
    '',
  ].join('\n'), 'utf8')
  recordInstructionObservation({
    workspaceRoot: tsDir,
    workflowKey: 'ts.flow',
    signal: 'repeated-correction',
    target: 'AGENTS.md',
    section: 'p-slot',
    at: '2026-12-01T10:00:00Z',
  })
  const candBefore = buildInstructionCandidates({ workspaceRoot: tsDir, includeInsufficient: true })
  assert.equal(candBefore.candidates[0].sectionPresent, false)
  const tsBase = inspectInstructionBaseline({ workspaceRoot: tsDir })
  recordInstructionBaseline({
    workspaceRoot: tsDir,
    confirm: tsBase.reviewDigest,
    clock: () => '2026-12-01T10:00:00.000Z',
  })
  const candAtCutoff = buildInstructionCandidates({ workspaceRoot: tsDir, includeInsufficient: true })
  assert.equal(candAtCutoff.includedObservationCount, 0)

  // 6. Removed symlink alias cutoff preserved instead of resurrected; CLI redacts synthetic paths & rejects repeated flags/bad signals.
  if (process.platform !== 'win32') {
    const aliasDir = initRepo(t)
    fs.writeFileSync(path.join(aliasDir, 'AGENTS.md'), '# Agents\n', 'utf8')
    fs.symlinkSync('AGENTS.md', path.join(aliasDir, 'CLAUDE.md'))
    for (const d of ['01', '02', '03']) {
      recordInstructionObservation({
        workspaceRoot: aliasDir,
        workflowKey: 'alias.drop',
        signal: 'repeated-correction',
        target: 'CLAUDE.md',
        at: `2026-12-${d}T00:00:00.000Z`,
      })
    }
    const alBase = inspectInstructionBaseline({ workspaceRoot: aliasDir })
    recordInstructionBaseline({ workspaceRoot: aliasDir, confirm: alBase.reviewDigest, clock: () => '2026-12-05T00:00:00.000Z' })
    fs.unlinkSync(path.join(aliasDir, 'CLAUDE.md'))
    const alCands = buildInstructionCandidates({ workspaceRoot: aliasDir, includeInsufficient: true })
    assert.equal(alCands.includedObservationCount, 0)
  }

  // CLI redaction & strict usage checks.
  const cliDir = initRepo(t)
  fs.writeFileSync(path.join(cliDir, 'AGENTS.md'), '<!-- atelier:tooling:start SECRET_TOKEN=leak -->\n<!-- atelier:tooling:end -->\n', 'utf8')
  const syntheticAbs = '/synthetic/secret/host/path/AGENTS.md'
  const stLeak = runCli(cliDir, ['instructions', 'status', '--target', syntheticAbs, '--json'])
  assert.equal(stLeak.status, 1)
  assert.equal(stLeak.stdout.includes('/synthetic/secret'), false)
  assert.equal(stLeak.stdout.includes('SECRET_TOKEN'), false)
  const auLeak = runCli(cliDir, ['instructions', 'audit', '--target', syntheticAbs, '--json'])
  assert.equal(auLeak.stdout.includes('/synthetic/secret'), false)
  assert.equal(auLeak.stdout.includes('SECRET_TOKEN'), false)
  const blLeak = runCli(cliDir, ['instructions', 'baseline', 'status', '--target', syntheticAbs, '--json'])
  assert.equal(blLeak.stdout.includes('/synthetic/secret'), false)

  const posLeak = runCli(cliDir, ['instructions', 'observe', '--workflow', 'x', '--signal', 'missing-guidance', 'secret-positional'])
  assert.equal(posLeak.status, 2)
  assert.equal(posLeak.stderr.includes('secret-positional'), false)
  assert.equal(runCli(cliDir, ['instructions', 'observe', '--workflow', 'a', '--workflow', 'b', '--signal', 'missing-guidance']).status, 2)
  assert.equal(runCli(cliDir, ['instructions', 'observe', '--workflow', 'a', '--signal', 'bogus']).status, 2)
  assert.equal(runCli(cliDir, ['instructions', 'observe', '--workflow', 'a', '--signal', 'missing-guidance', '--section', 'sec']).status, 2)
})

posixTest('round-2 regressions: interior block removal, default explicit pruning, owner-dir gitignore, symlinked lock, broken HEAD, and 17MiB replace', (t) => {
  // 1. Removing an interior tooling block (toolingAtEof: false) MUST still require review.
  const intRepo = initRepo(t)
  const intAgents = path.join(intRepo, 'AGENTS.md')
  fs.writeFileSync(intAgents, `# Intro\n\n${renderToolingBlock()}\n\n# Tail Section\n`, 'utf8')
  const intBase = inspectInstructionBaseline({ workspaceRoot: intRepo })
  assert.equal(intBase.files[0].canonicalTarget, 'AGENTS.md')
  recordInstructionBaseline({ workspaceRoot: intRepo, confirm: intBase.reviewDigest })
  fs.writeFileSync(intAgents, '# Intro\n\n# Tail Section\n', 'utf8')
  const intAfter = inspectInstructionBaseline({ workspaceRoot: intRepo })
  assert.equal(intAfter.needsReview, true)
  assert.equal(intAfter.files[0].status, 'changed')

  // 2. Explicit-scope default status/record (NO --target) drops deleted target from explicitTargets.
  const defExp = initRepo(t)
  fs.writeFileSync(path.join(defExp, 'AGENTS.md'), '# A\n', 'utf8')
  fs.mkdirSync(path.join(defExp, 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(defExp, 'pkg', 'GEMINI.md'), '# G\n', 'utf8')
  const deInit = inspectInstructionBaseline({ workspaceRoot: defExp, targets: ['AGENTS.md', 'pkg/GEMINI.md'] })
  recordInstructionBaseline({ workspaceRoot: defExp, targets: ['AGENTS.md', 'pkg/GEMINI.md'], confirm: deInit.reviewDigest })
  fs.unlinkSync(path.join(defExp, 'pkg', 'GEMINI.md'))
  const deDefaultStat = inspectInstructionBaseline({ workspaceRoot: defExp })
  assert.equal(deDefaultStat.ok, true)
  const deRecorded = recordInstructionBaseline({ workspaceRoot: defExp, confirm: deDefaultStat.reviewDigest })
  assert.deepEqual(deRecorded.explicitTargets, ['AGENTS.md'])
  assert.equal(inspectInstructionBaseline({ workspaceRoot: defExp }).status, 'clean')

  // 3. Probe-only ignore pattern for .lock.owners/probe MUST be refused (requires owner dir coverage).
  const giRepo = initRepo(t, { ignoreLocal: false, commitInitial: false })
  fs.writeFileSync(path.join(giRepo, '.gitignore'), [
    '.atelier-local/instruction-steward/observations.ndjson',
    '.atelier-local/instruction-steward/observations.ndjson.lock',
    '.atelier-local/instruction-steward/observations.ndjson.lock.owners/probe',
    '',
  ].join('\n'), 'utf8')
  fs.writeFileSync(path.join(giRepo, 'AGENTS.md'), '# Agents\n', 'utf8')
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: giRepo, workflowKey: 'gi.probe', signal: 'missing-guidance' }),
    /git-ignored/,
  )

  // 4. Redirected legacy lock symlink refuses observe BEFORE chmod(0700) or creating .lock.owners.
  const symlockRepo = initRepo(t)
  fs.writeFileSync(path.join(symlockRepo, 'AGENTS.md'), '# Agents\n', 'utf8')
  const swDir = path.join(symlockRepo, '.atelier-local', 'instruction-steward')
  fs.mkdirSync(swDir, { recursive: true })
  fs.symlinkSync('/tmp/nonexistent-lock-target', path.join(swDir, 'observations.ndjson.lock'))
  fs.chmodSync(swDir, 0o750)
  assert.throws(
    () => recordInstructionObservation({ workspaceRoot: symlockRepo, workflowKey: 'sym.lock', signal: 'missing-guidance' }),
    /regular non-symlink/,
  )
  assert.equal(fs.statSync(swDir).mode & 0o777, 0o750)
  assert.equal(fs.existsSync(path.join(swDir, 'observations.ndjson.lock.owners')), false)

  // 5. Multiline code span with literal <!-- on middle line + mid-line <!-- + <!--> preserve live section,
  //    plus audit subcommand/command redaction, duplicate ./target spellings, and 160+ duplicate markers bound.
  const parserRepo = initRepo(t)
  const mdComplex = [
    'Example `open',
    '<!--',
    'close` end.',
    '',
    'Use <!-- to open comments.',
    '<!-->',
    '<!-- atelier:section:kept-section:start -->',
    'Keep me.',
    '<!-- atelier:section:kept-section:end -->',
    '',
    'Run `atelier instructions /synthetic/secret/audit/token` safely.',
    '',
  ].join('\n')
  const pUnits = parseGovernedUnits(Buffer.from(mdComplex, 'utf8'))
  assert.equal(pUnits.ok, true)
  assert.deepEqual(pUnits.units.map((u) => u.id), ['kept-section'])

  fs.writeFileSync(path.join(parserRepo, 'AGENTS.md'), mdComplex, 'utf8')
  const aud = auditInstructions({ workspaceRoot: parserRepo, targets: ['AGENTS.md', './AGENTS.md'] })
  assert.equal(aud.findings.some((f) => f.message.includes('/synthetic/secret')), false)
  assert.equal(aud.findings.some((f) => f.code === 'unknown-atelier-subcommand'), true)
  const dupSpellStat = inspectInstructionBaseline({ workspaceRoot: parserRepo, targets: ['AGENTS.md', './AGENTS.md'] })
  assert.equal(dupSpellStat.aliases.length, 1)

  const spamMarkers = Array.from({ length: 160 }, () => '<!-- atelier:tooling:start rev=1 sha256=' + 'a'.repeat(64) + ' -->').join('\n') + '\n'
  fs.writeFileSync(path.join(parserRepo, 'AGENTS.md'), spamMarkers, 'utf8')
  const spamBaseStat = inspectInstructionBaseline({ workspaceRoot: parserRepo })
  assert.equal(spamBaseStat.status, 'error')
  assert.equal(spamBaseStat.files[0].reason.length <= 512, true)

  // 6. Broken HEAD ref pointing to nonexistent commit fails cleanly instead of returning a digest.
  const badGit = initRepo(t)
  fs.writeFileSync(path.join(badGit, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.writeFileSync(path.join(badGit, '.git', 'refs', 'heads', 'broken'), `${'0'.repeat(40)}\n`, 'utf8')
  fs.writeFileSync(path.join(badGit, '.git', 'HEAD'), 'ref: refs/heads/broken\n', 'utf8')
  const badGitStat = inspectInstructionBaseline({ workspaceRoot: badGit })
  assert.equal(badGitStat.status, 'error')
  assert.equal(badGitStat.reviewDigest, null)
  assert.equal(badGitStat.errors.some((e) => e.code === 'git-head-unreadable'), true)

  // 7. Oversized >16MiB corrupt baseline.json recovers cleanly via --replace using streaming SHA-256.
  const bigRepo = initRepo(t)
  fs.writeFileSync(path.join(bigRepo, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.mkdirSync(path.join(bigRepo, '.atelier-local', 'instruction-steward'), { recursive: true })
  fs.writeFileSync(path.join(bigRepo, BASELINE_FILE_REL), Buffer.alloc(16 * 1024 * 1024 + 1024, 0x20))
  const bigStatus = inspectInstructionBaseline({ workspaceRoot: bigRepo, replace: true })
  assert.equal(bigStatus.ok, true)
  assert.ok(bigStatus.reviewDigest)
  const bigRec = recordInstructionBaseline({ workspaceRoot: bigRepo, replace: true, confirm: bigStatus.reviewDigest })
  assert.equal(bigRec.files[0].canonicalTarget, 'AGENTS.md')
  assert.equal(inspectInstructionBaseline({ workspaceRoot: bigRepo }).status, 'clean')

  // 8. Early calendar years, Windows reserved targets, and infinite JSON numbers.
  assert.equal(isValidIsoUtc('0050-01-01T00:00:00Z'), true)
  assert.throws(() => parseJsonStrictNoDuplicateKeys('1e999'), /finite range/)
  const conErrs = validateInstructionStewardDocument({
    schema: 'mnstry.atelier-instructions-observation-receipt@v1',
    ok: true,
    observation: {
      id: `event-${'a'.repeat(32)}`,
      workflowKey: 'win.reserved',
      version: 1,
      signal: 'missing-guidance',
      target: 'CON/AGENTS.md',
      section: null,
      host: null,
      outcome: 'unknown',
      observedAt: '2026-12-01T00:00:00Z',
    },
    storage: OBSERVATION_LEDGER_REL,
    authority: { telemetry: false, egress: false, promptCapture: false },
  }, '#/$defs/observationReceipt')
  assert.equal(conErrs.length > 0, true)
})

posixTest('round-3 regressions: retained retargeted alias scope, audit link query/path redaction, blank-line replace invalidation, and empty-scope hint', (t) => {
  // 1. Retargeting AGENTS.md -> GEMINI.md in explicit baseline keeps AGENTS.md in explicitTargets.
  const rtDir = initRepo(t)
  const rtAgents = path.join(rtDir, 'AGENTS.md')
  const rtGemini = path.join(rtDir, 'GEMINI.md')
  fs.writeFileSync(rtAgents, '# Shared Agents\nRule A.\n', 'utf8')
  const rtInit = inspectInstructionBaseline({ workspaceRoot: rtDir, targets: ['AGENTS.md'] })
  recordInstructionBaseline({ workspaceRoot: rtDir, targets: ['AGENTS.md'], confirm: rtInit.reviewDigest })
  fs.renameSync(rtAgents, rtGemini)
  fs.symlinkSync('GEMINI.md', rtAgents)
  const rtStatus = inspectInstructionBaseline({ workspaceRoot: rtDir })
  assert.equal(rtStatus.ok, true)
  assert.ok(rtStatus.reviewDigest)
  assert.equal(rtStatus.aliases.find((a) => a.alias === 'AGENTS.md').status, 'retargeted')
  const rtRecorded = recordInstructionBaseline({ workspaceRoot: rtDir, confirm: rtStatus.reviewDigest })
  assert.deepEqual(rtRecorded.explicitTargets, ['AGENTS.md'])
  assert.equal(inspectInstructionBaseline({ workspaceRoot: rtDir }).status, 'clean')

  // 2. Appending whitespace/blank line to valid baseline.json invalidates previous --replace confirmation.
  const repSt = inspectInstructionBaseline({ workspaceRoot: rtDir, replace: true })
  fs.appendFileSync(path.join(rtDir, BASELINE_FILE_REL), '\n', 'utf8')
  assert.throws(
    () => recordInstructionBaseline({ workspaceRoot: rtDir, replace: true, confirm: repSt.reviewDigest }),
    /exact current reviewDigest/,
  )

  // 3. Deleting sole explicit symlink alias emits baseline-scope-empty warning hint cleanly.
  const soleDir = initRepo(t)
  fs.writeFileSync(path.join(soleDir, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.symlinkSync('AGENTS.md', path.join(soleDir, 'CLAUDE.md'))
  const soleInit = inspectInstructionBaseline({ workspaceRoot: soleDir, targets: ['CLAUDE.md'] })
  recordInstructionBaseline({ workspaceRoot: soleDir, targets: ['CLAUDE.md'], confirm: soleInit.reviewDigest })
  fs.unlinkSync(path.join(soleDir, 'CLAUDE.md'))
  const soleDeleted = inspectInstructionBaseline({ workspaceRoot: soleDir })
  assert.equal(soleDeleted.reviewDigest, null)
  assert.equal(soleDeleted.warnings.some((w) => w.code === 'baseline-scope-empty'), true)

  // 4. Audit strips queries/fragments and redacts absolute/escaping/encoded Markdown link paths in JSON and human output.
  const linkDir = initRepo(t)
  const usersSeg = 'Us' + 'ers'
  const tokParam = 'tok' + 'en='
  const badUnixPath = `/${usersSeg}/alice/secret`
  fs.writeFileSync(path.join(linkDir, 'AGENTS.md'), [
    '# Links',
    `Broken host [bad1](${badUnixPath}/file.md?${tokParam}SECRET_Q1#frag1).`,
    `Escaping [bad2](../../etc/passwd?${tokParam}SECRET_Q2).`,
    `Relative query [bad3](missing-note.md?${tokParam}SECRET_Q3#frag3).`,
    `Encoded drive [bad4](C%3A/${usersSeg}/synthetic/private-note.md?${tokParam}SECRET_Q4).`,
    `Encoded unc [bad5](%5C%5Cserver%5Cshare%5Csecret.md?${tokParam}SECRET_Q5).`,
    '',
  ].join('\n'), 'utf8')
  const jsonAud = runCli(linkDir, ['instructions', 'audit', '--json'])
  const textAud = runCli(linkDir, ['instructions', 'audit'])
  for (const out of [jsonAud.stdout, textAud.stdout]) {
    assert.equal(out.includes(badUnixPath), false)
    assert.equal(out.includes('etc/passwd'), false)
    assert.equal(out.includes('private-note.md'), false)
    assert.equal(out.includes('C%3A'), false)
    assert.equal(out.includes('server'), false)
    assert.equal(out.includes('SECRET_Q1'), false)
    assert.equal(out.includes('SECRET_Q2'), false)
    assert.equal(out.includes('SECRET_Q3'), false)
    assert.equal(out.includes('SECRET_Q4'), false)
    assert.equal(out.includes('SECRET_Q5'), false)
    assert.equal(out.includes('#frag'), false)
    assert.equal(out.includes('missing-note.md'), true)
  }
})
