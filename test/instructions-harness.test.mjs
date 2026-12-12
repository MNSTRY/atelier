import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { commandMap } from '../src/cli/run.mjs'
import { createLearningStore } from '../src/learning/store.mjs'
import { planInstructionAdoption } from '../src/capabilities/instructions.mjs'
import {
  applyInstructionRemove,
  applyInstructionSync,
  auditInstructions,
  computeRemovedBytes,
  computeSyncedBytes,
  inspectInstructionStatus,
  parseToolingBlock,
  planInstructionRemove,
  planInstructionSync,
  summarizeInstructionsAdvisory,
} from '../src/instructions/steward.mjs'
import {
  CURRENT_TOOLING_REV,
  CURRENT_TOOLING_SHA256,
  TOOLING_BLOCK_BODY,
  TOOLING_BLOCK_V1,
  TOOLING_REV_LEDGER,
  hashBlockBody,
  renderToolingBlock,
} from '../src/instructions/tooling-block.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BIN = path.join(ROOT, 'bin', 'atelier.mjs')
const posixTest = (name, fn) => test(name, { skip: process.platform === 'win32' ? 'POSIX atomic exchange required' : false }, fn)

function initRepo(t, { prefix = 'atelier-instr-', ignoreLocal = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'tester@example.invalid'])
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Tester'])
  if (ignoreLocal) {
    fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-local/\n')
  }
  return dir
}

function runCli(cwd, args) {
  const env = { ...process.env }
  delete env.GITHUB_ACTOR
  delete env.MNSTRY_ATELIER_ACTOR
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env })
}

test('TOOLING_REV_LEDGER pins a literal hash matching TOOLING_BLOCK_BODY and cited CLI commands are valid', () => {
  assert.equal(TOOLING_REV_LEDGER[1], '7f8524363cc6fc5403b3de21315d8657f6b7d97323a6981fd6c95dfbee4e4077')
  assert.equal(hashBlockBody(TOOLING_BLOCK_V1), TOOLING_REV_LEDGER[1])
  assert.equal(TOOLING_REV_LEDGER[CURRENT_TOOLING_REV], hashBlockBody(TOOLING_BLOCK_BODY))
  assert.equal(TOOLING_REV_LEDGER[CURRENT_TOOLING_REV], CURRENT_TOOLING_SHA256)

  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-instr-selfaudit-')))
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), `${renderToolingBlock()}\n`, 'utf8')
    const audit = auditInstructions({ workspaceRoot: dir })
    assert.equal(audit.ok, true)
    assert.equal(audit.summary.errors, 0)
    assert.equal(audit.summary.warnings, 0, JSON.stringify(audit.findings))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }

  assert.equal(commandMap.has('instructions'), true)
})

posixTest('two-clone upgrade preserves BOM, CRLF, and Clone B edits while handling drift via quarantine', (t) => {
  const repoA = initRepo(t, { prefix: 'atelier-clone-a-' })
  const bom = Buffer.from([0xef, 0xbb, 0xbf])
  const header = '# Project Agent Rules\r\n\r\nAlways run unit tests.\r\n'
  const agentsA = path.join(repoA, 'AGENTS.md')
  fs.writeFileSync(agentsA, Buffer.concat([bom, Buffer.from(header, 'utf8')]))
  execFileSync('git', ['-C', repoA, 'add', '.gitignore', 'AGENTS.md'])
  execFileSync('git', ['-C', repoA, 'commit', '-q', '-m', 'Initial commit'])

  // Clone A previews and applies rev=1 block.
  const previous = { workspaceRoot: repoA, currentRev: 1, body: TOOLING_BLOCK_V1 }
  const plan1 = planInstructionSync(previous)
  assert.equal(plan1.applyAllowed, true, JSON.stringify(plan1.blockers))
  assert.equal(plan1.entries[0].action, 'insert')
  const receipt1 = applyInstructionSync({ ...previous, confirm: plan1.planDigest })
  assert.equal(receipt1.ok, true)
  assert.equal(fs.existsSync(path.join(repoA, '.atelier-instructions-lock.json')), false)

  const afterA = fs.readFileSync(agentsA)
  assert.equal(afterA.subarray(0, 3).equals(bom), true, 'UTF-8 BOM preserved')
  assert.equal(afterA.toString('utf8').includes('\r\n<!-- atelier:tooling:start rev=1'), true, 'CRLF preserved')

  execFileSync('git', ['-C', repoA, 'add', 'AGENTS.md'])
  execFileSync('git', ['-C', repoA, 'commit', '-q', '-m', 'Add Atelier tooling block'])

  // Clone B (fresh clone, zero .atelier-local).
  const cloneParent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-clone-b-')))
  t.after(() => fs.rmSync(cloneParent, { recursive: true, force: true }))
  const repoB = path.join(cloneParent, 'work')
  execFileSync('git', ['clone', '-q', repoA, repoB])
  assert.equal(fs.existsSync(path.join(repoB, '.atelier-local')), false)

  // Clone B edits surrounding prose both above and below the block (preserving CRLF + BOM).
  const agentsB = path.join(repoB, 'AGENTS.md')
  const originalB = fs.readFileSync(agentsB, 'utf8')
  const editedB = originalB
    .replace('Always run unit tests.\r\n', 'Always run unit tests and lint.\r\n') +
    '\r\n## Local Team Footnote\r\nKeep this untouched.\r\n'
  fs.writeFileSync(agentsB, editedB, 'utf8')

  const parsedB = parseToolingBlock(fs.readFileSync(agentsB))
  const prefixBeforeBlock = fs.readFileSync(agentsB).subarray(0, parsedB.startLine.startByte)
  const suffixAfterBlock = fs.readFileSync(agentsB).subarray(parsedB.endLine.contentEndByte)

  // Simulate Atelier rev=2 guidance upgrade in Clone B.
  const rev2Body = [
    '## MNSTRY Atelier Tooling (v2)',
    '',
    'Run `atelier doctor` and `atelier check --changed`.',
  ].join('\n')
  const rev2Ledger = { ...TOOLING_REV_LEDGER, 2: hashBlockBody(rev2Body) }

  const plan2 = planInstructionSync({
    workspaceRoot: repoB,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(plan2.applyAllowed, true, JSON.stringify(plan2.blockers))
  assert.equal(plan2.entries[0].state, 'stale')
  assert.equal(plan2.entries[0].action, 'update')
  assert.equal('before' in plan2.entries[0], false)

  const receipt2 = applyInstructionSync({
    workspaceRoot: repoB,
    confirm: plan2.planDigest,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(receipt2.ok, true)

  const upgradedB = fs.readFileSync(agentsB)
  const reparsedB = parseToolingBlock(upgradedB, { currentRev: 2, revLedger: rev2Ledger })
  assert.equal(reparsedB.state, 'current')
  assert.equal(upgradedB.subarray(0, reparsedB.startLine.startByte).equals(prefixBeforeBlock), true, 'prefix bytes preserved bit-for-bit')
  assert.equal(upgradedB.subarray(reparsedB.endLine.contentEndByte).equals(suffixAfterBlock), true, 'suffix bytes preserved bit-for-bit')

  // Re-running sync is a no-op.
  const noopPlan = planInstructionSync({
    workspaceRoot: repoB,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(noopPlan.entries[0].action, 'noop')
  assert.equal(noopPlan.entries[0].state, 'current')

  // Hand-editing inside the block triggers drifted blocker until --replace-drifted.
  const handEdited = upgradedB.toString('utf8').replace('Run `atelier doctor`', 'Run `atelier doctor` carefully')
  fs.writeFileSync(agentsB, handEdited, 'utf8')
  const driftedPlan = planInstructionSync({
    workspaceRoot: repoB,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(driftedPlan.applyAllowed, false)
  assert.equal(driftedPlan.entries[0].state, 'drifted')

  const replacePlan = planInstructionSync({
    workspaceRoot: repoB,
    replaceDrifted: true,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(replacePlan.applyAllowed, true)
  assert.equal(replacePlan.entries[0].action, 'replace-drifted')
  const replaceReceipt = applyInstructionSync({
    workspaceRoot: repoB,
    confirm: replacePlan.planDigest,
    replaceDrifted: true,
    currentRev: 2,
    body: rev2Body,
    revLedger: rev2Ledger,
  })
  assert.equal(replaceReceipt.quarantined.length, 1)
  const qBytes = fs.readFileSync(path.join(repoB, replaceReceipt.quarantined[0].path), 'utf8')
  assert.match(qBytes, /Run `atelier doctor` carefully/)
  const finalB = fs.readFileSync(agentsB)
  const finalParsed = parseToolingBlock(finalB, { currentRev: 2, revLedger: rev2Ledger })
  assert.equal(finalB.subarray(0, finalParsed.startLine.startByte).equals(prefixBeforeBlock), true)
  assert.equal(finalB.subarray(finalParsed.endLine.contentEndByte).equals(suffixAfterBlock), true)
})

posixTest('concurrent save between validation and exchange preserves user bytes in target and quarantine', (t) => {
  const dir = initRepo(t)
  const file = path.join(dir, 'AGENTS.md')
  fs.writeFileSync(file, '# Initial\n', 'utf8')
  const plan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(plan.applyAllowed, true)

  const concurrentContent = '# Initial\n\nUser concurrent edit right before swap.\n'
  assert.throws(
    () => applyInstructionSync({
      workspaceRoot: dir,
      confirm: plan.planDigest,
      beforeExchangeHook: ({ targetAbs }) => {
        fs.writeFileSync(targetAbs, concurrentContent, 'utf8')
      },
    }),
    /concurrent instruction writer/,
  )

  assert.equal(fs.readFileSync(file, 'utf8'), concurrentContent)
  const quarantineDir = path.join(dir, '.atelier-local', 'instruction-steward', 'quarantine')
  const qFiles = fs.readdirSync(quarantineDir)
  assert.equal(qFiles.length, 1)
  assert.equal(fs.readFileSync(path.join(quarantineDir, qFiles[0]), 'utf8'), concurrentContent)
})

test('parser enforces strict 7-state precedence, fence awareness, and malformed rules', () => {
  // Fenced markers ignored
  const fencedOnly = [
    '# Guide',
    '```markdown',
    '<!-- atelier:tooling:start rev=1 sha256=0000 -->',
    'example',
    '<!-- atelier:tooling:end -->',
    '```',
    '~~~md',
    '<!-- atelier:tooling:start -->',
    '~~~',
    '',
  ].join('\n')
  assert.equal(parseToolingBlock(Buffer.from(fencedOnly, 'utf8')).state, 'absent')

  // Unclosed fence at EOF is malformed
  assert.equal(parseToolingBlock(Buffer.from('# Doc\n```md\nsome text\n', 'utf8')).state, 'malformed')
  assert.equal(parseToolingBlock(Buffer.from('# Doc\n~~~~\nsome text\n```\n', 'utf8')).state, 'malformed')

  // Orphan, reversed, duplicate, nested, conflict markers, bad attrs
  assert.equal(parseToolingBlock(Buffer.from('<!-- atelier:tooling:start rev=1 sha256=' + CURRENT_TOOLING_SHA256 + ' -->\n', 'utf8')).state, 'malformed')
  assert.equal(parseToolingBlock(Buffer.from('<!-- atelier:tooling:end -->\n', 'utf8')).state, 'malformed')
  assert.equal(parseToolingBlock(Buffer.from('<!-- atelier:tooling:end -->\n<!-- atelier:tooling:start rev=1 sha256=' + CURRENT_TOOLING_SHA256 + ' -->\n', 'utf8')).state, 'malformed')

  const validBlock = renderToolingBlock()
  assert.equal(parseToolingBlock(Buffer.from(`${validBlock}\n${validBlock}\n`, 'utf8')).state, 'malformed')

  const nestedPractice = validBlock.replace('<!-- atelier:tooling:end -->', '<!-- atelier:practice:foo:start -->\n<!-- atelier:tooling:end -->')
  assert.equal(parseToolingBlock(Buffer.from(nestedPractice, 'utf8')).state, 'malformed')

  const conflictInside = validBlock.replace('<!-- atelier:tooling:end -->', '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n<!-- atelier:tooling:end -->')
  assert.equal(parseToolingBlock(Buffer.from(conflictInside, 'utf8')).state, 'malformed')

  const unknownAttrCurrentRev = validBlock.replace('sha256=', 'extra=1 sha256=')
  assert.equal(parseToolingBlock(Buffer.from(unknownAttrCurrentRev, 'utf8')).state, 'malformed')

  // Future rev with BOTH modified body and unknown attrs -> older-cli (precedence over drifted)
  const futureBlock = `<!-- atelier:tooling:start rev=99 sha256=${'0'.repeat(64)} host=future -->\nNewer CLI text.\n<!-- atelier:tooling:end -->\n`
  const parsedFuture = parseToolingBlock(Buffer.from(futureBlock, 'utf8'))
  assert.equal(parsedFuture.state, 'older-cli')

  // marker-repair: body matches shipped (with CRLF/trailing spaces normalized) while marker sha256 is wrong
  const bodyWithTrailing = TOOLING_BLOCK_BODY.split('\n').map((l) => `${l}   `).join('\r\n')
  const wrongMarkerHash = `<!-- atelier:tooling:start rev=${CURRENT_TOOLING_REV} sha256=${'f'.repeat(64)} -->\r\n${bodyWithTrailing}\r\n<!-- atelier:tooling:end -->\r\n`
  const parsedRepair = parseToolingBlock(Buffer.from(wrongMarkerHash, 'utf8'))
  assert.equal(parsedRepair.state, 'marker-repair')
  const repairedBytes = computeSyncedBytes(Buffer.from(wrongMarkerHash, 'utf8'), parsedRepair)
  assert.equal(repairedBytes.toString('utf8').includes(`rev=${CURRENT_TOOLING_REV} sha256=${CURRENT_TOOLING_SHA256} -->`), true)
  assert.equal(repairedBytes.toString('utf8').includes(bodyWithTrailing), true, 'marker-repair preserves body formatting')

  // Removal byte splicing edge cases (BOM at line 1, top of file, no-trailing-newline)
  const bomTop = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(`${renderToolingBlock()}\n\n# Footer\n`, 'utf8'),
  ])
  const removedTop = computeRemovedBytes(bomTop, parseToolingBlock(bomTop))
  assert.equal(removedTop.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), true)
  assert.equal(removedTop.subarray(3).toString('utf8'), '# Footer\n')
})

posixTest('older-cli refuses downgrade on sync and requires --replace-drifted on remove', (t) => {
  const dir = initRepo(t)
  const futureBlock = `<!-- atelier:tooling:start rev=99 sha256=${'a'.repeat(64)} extra=v2 -->\nFuture guidance.\n<!-- atelier:tooling:end -->\n`
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), `# Top\n\n${futureBlock}`, 'utf8')

  const syncPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(syncPlan.applyAllowed, false)
  assert.equal(syncPlan.entries[0].state, 'older-cli')

  const removeBlocked = planInstructionRemove({ workspaceRoot: dir })
  assert.equal(removeBlocked.applyAllowed, false)
  assert.equal(removeBlocked.entries[0].state, 'older-cli')

  const removeAllowed = planInstructionRemove({ workspaceRoot: dir, replaceDrifted: true })
  assert.equal(removeAllowed.applyAllowed, true)
  assert.equal(removeAllowed.entries[0].action, 'remove-quarantined')
  const receipt = applyInstructionRemove({ workspaceRoot: dir, confirm: removeAllowed.planDigest, replaceDrifted: true })
  assert.equal(receipt.quarantined.length, 1)
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), '# Top\n')
})

posixTest('GEMINI.md support, symlinks, hard-link rejection, escaping symlinks, and Claude import stubs', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'README.md'), '# Readme\n', 'utf8')
  fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'))

  // Symlink CLAUDE.md -> AGENTS.md deduplicates cleanly and preserves symlink.
  const plan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(plan.applyAllowed, true, JSON.stringify(plan.blockers))
  assert.deepEqual(plan.entries.map((e) => e.canonicalTarget), ['AGENTS.md', 'GEMINI.md'])
  assert.deepEqual(plan.entries.find((e) => e.canonicalTarget === 'AGENTS.md').aliases, ['AGENTS.md', 'CLAUDE.md'])

  const receipt = applyInstructionSync({ workspaceRoot: dir, confirm: plan.planDigest })
  assert.equal(receipt.applied.length, 2)
  assert.equal(fs.lstatSync(path.join(dir, 'CLAUDE.md')).isSymbolicLink(), true)
  assert.equal(parseToolingBlock(fs.readFileSync(path.join(dir, 'GEMINI.md'))).state, 'current')

  // Replace symlink CLAUDE.md with a @AGENTS.md stub (plus a fenced @AGENTS.md example check).
  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n@AGENTS.md\n', 'utf8')
  const stubPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(stubPlan.skippedImports.length, 1)
  assert.equal(stubPlan.skippedImports[0].alias, 'CLAUDE.md')
  assert.equal(stubPlan.entries.some((e) => e.canonicalTarget === 'CLAUDE.md'), false)

  // Explicit --target CLAUDE.md warns about double-load risk on sync.
  const explicitStubPlan = planInstructionSync({ workspaceRoot: dir, targets: ['CLAUDE.md'] })
  assert.equal(explicitStubPlan.warnings.some((w) => w.code === 'double-load-risk'), true)

  // Fenced @AGENTS.md does NOT count as a stub.
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n```md\n@AGENTS.md\n```\n', 'utf8')
  const nonStubPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(nonStubPlan.skippedImports.length, 0)
  assert.equal(nonStubPlan.entries.some((e) => e.canonicalTarget === 'CLAUDE.md'), true)

  // Hard link refused.
  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.linkSync(path.join(dir, 'README.md'), path.join(dir, 'CLAUDE.md'))
  const hardLinkedPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(hardLinkedPlan.applyAllowed, false)
  assert.match(hardLinkedPlan.blockers.join('\n'), /hard-linked/)

  // Symlink to unrelated file README.md refused.
  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.symlinkSync('README.md', path.join(dir, 'CLAUDE.md'))
  const unrelatedPlan = planInstructionSync({ workspaceRoot: dir, targets: ['CLAUDE.md'] })
  assert.equal(unrelatedPlan.applyAllowed, false)
  assert.match(unrelatedPlan.blockers.join('\n'), /AGENTS\.md, CLAUDE\.md, or GEMINI\.md/)

  // Escaping symlink refused.
  const outsideFile = path.join(os.tmpdir(), `atelier-outside-${Date.now()}.md`)
  fs.writeFileSync(outsideFile, '# Outside\n', 'utf8')
  t.after(() => fs.rmSync(outsideFile, { force: true }))
  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.symlinkSync(outsideFile, path.join(dir, 'CLAUDE.md'))
  const escapePlan = planInstructionSync({ workspaceRoot: dir, targets: ['CLAUDE.md'] })
  assert.equal(escapePlan.applyAllowed, false)
  assert.match(escapePlan.blockers.join('\n'), /escapes repository root/)

  // Missing explicit target refused without creating file.
  const missingPlan = planInstructionSync({ workspaceRoot: dir, targets: ['sub/AGENTS.md'] })
  assert.equal(missingPlan.applyAllowed, false)
  assert.equal(fs.existsSync(path.join(dir, 'sub/AGENTS.md')), false)
})

posixTest('missing .atelier-local gitignore permits dry-run plan and refuses apply', (t) => {
  const dir = initRepo(t, { ignoreLocal: false })
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  const plan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(plan.applyAllowed, true)
  assert.throws(
    () => applyInstructionSync({ workspaceRoot: dir, confirm: plan.planDigest }),
    /ignored \.atelier-local/,
  )
  assert.equal(fs.existsSync(path.join(dir, '.atelier-local')), false)
})

posixTest('shares workspace-wide lock and refuses when practice transaction active.json is pending', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  const plan = planInstructionSync({ workspaceRoot: dir })

  const activeDir = path.join(dir, '.atelier-local', 'capabilities', 'instructions')
  fs.mkdirSync(activeDir, { recursive: true })
  const activePayload = '{"pending":true}\n'
  fs.writeFileSync(path.join(activeDir, 'active.json'), activePayload, 'utf8')

  const blockedPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(blockedPlan.applyAllowed, false)
  assert.match(blockedPlan.blockers.join('\n'), /pending practice instruction transaction/)

  assert.throws(
    () => applyInstructionSync({ workspaceRoot: dir, confirm: plan.planDigest }),
    /pending practice instruction transaction/,
  )
  assert.equal(fs.readFileSync(path.join(activeDir, 'active.json'), 'utf8'), activePayload)

  // Clean up simulated active.json before verifying practice's reserved-marker guard.
  fs.rmSync(path.join(activeDir, 'active.json'))
  const store = createLearningStore({ workspaceRoot: dir, workspaceId: 'fixture' })
  const scope = { project: 'p', activity: 'a' }
  const human = { id: 'owner', kind: 'human' }
  const execOp = (operation, input) => store.execute({
    requestId: `op-${store.snapshot().revision}`,
    expectedRevision: store.snapshot().revision,
    operation,
    input,
  }, { actor: human }).record
  execOp('capture', { id: 'obs', signal: 'user-correction', text: 'obs', interpretation: 'explicit', scope, source: { ref: 'manual', digest: null } })
  const lesson = execOp('propose', {
    id: 'bad-lesson',
    title: 'Bad',
    principle: 'P',
    rationale: 'R',
    exceptions: ['None'],
    evidenceIds: ['obs'],
    scope,
    artifact: { kind: 'instruction', name: 'bad', content: 'Inject <!-- atelier:tooling:start --> marker.' },
  })
  const decision = execOp('decide', { lessonId: lesson.id, lessonDigest: lesson.digest, verdict: 'accepted', reason: 'ok' })
  execOp('activate', { id: 'act', lessonId: lesson.id, lessonDigest: lesson.digest, decisionId: decision.id, harnessId: 'h' })
  assert.throws(
    () => planInstructionAdoption({ workspaceRoot: dir, workspaceId: 'fixture', scope, harnessId: 'h', lessonId: lesson.id, target: 'AGENTS.md', slot: 'slot-a' }),
    /reserved instruction marker/,
  )
})

posixTest('CLI instructions status|sync|remove|audit enforces exit codes and stateless audit checks', (t) => {
  const dir = initRepo(t)
  const agents = [
    '# Agent Guide',
    '',
    'Prose mentioning atelier is great should never warn.',
    '',
    'Valid command `atelier doctor` and bad command `atelier nonexistent-cmd` and `atelier skills bogus`.',
    '',
    'Valid link [readme](README.md) and broken link [missing](docs/missing.md) and external [web](https://example.invalid).',
    '',
    'x'.repeat(33000),
    '',
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'README.md'), '# Readme\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), agents, 'utf8')

  // Read-only commands must never create .atelier-local.
  const statusRes = runCli(dir, ['instructions', 'status', '--json'])
  assert.equal(statusRes.status, 0, statusRes.stderr)
  assert.equal(fs.existsSync(path.join(dir, '.atelier-local')), false)

  const auditRes = runCli(dir, ['instructions', 'audit', '--json'])
  assert.equal(auditRes.status, 0, auditRes.stderr) // warnings only -> exit 0
  const auditReport = JSON.parse(auditRes.stdout)
  assert.equal(auditReport.summary.errors, 0)
  const codes = new Set(auditReport.findings.map((f) => f.code))
  assert.equal(codes.has('unknown-atelier-command'), true)
  assert.equal(codes.has('unknown-atelier-subcommand'), true)
  assert.equal(codes.has('broken-relative-link'), true)
  assert.equal(codes.has('size-budget-exceeded'), true)
  assert.equal(auditReport.findings.some((f) => /is great/.test(f.message)), false)
  assert.equal(fs.existsSync(path.join(dir, '.atelier-local')), false)

  // Malformed marker exits 1 on audit.
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '<!-- atelier:tooling:start rev=1 sha256=bad -->\n', 'utf8')
  const malformedAudit = runCli(dir, ['instructions', 'audit', '--json'])
  assert.equal(malformedAudit.status, 1)
  fs.unlinkSync(path.join(dir, 'GEMINI.md'))

  // Usage error exits 2.
  assert.equal(runCli(dir, ['instructions', 'bogus']).status, 2)
  assert.equal(runCli(dir, ['instructions', 'sync', '--apply']).status, 2)

  // Dry-run sync + apply + remove round-trip via CLI.
  const syncDry = runCli(dir, ['instructions', 'sync', '--json'])
  assert.equal(syncDry.status, 0, syncDry.stderr)
  assert.equal(fs.existsSync(path.join(dir, '.atelier-local')), false)
  const syncPlan = JSON.parse(syncDry.stdout)

  const syncApply = runCli(dir, ['instructions', 'sync', '--apply', '--confirm', syncPlan.planDigest, '--json'])
  assert.equal(syncApply.status, 0, syncApply.stderr)

  const removeDry = runCli(dir, ['instructions', 'remove', '--json'])
  assert.equal(removeDry.status, 0, removeDry.stderr)
  const removePlan = JSON.parse(removeDry.stdout)
  assert.equal(removePlan.entries[0].action, 'remove')

  const removeApply = runCli(dir, ['instructions', 'remove', '--apply', '--confirm', removePlan.planDigest, '--json'])
  assert.equal(removeApply.status, 0, removeApply.stderr)
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), agents)
})

posixTest('adopt, doctor, and upgrade emit additive instructions advisory without modifying user files', (t) => {
  // 1. Non-git directory with existing AGENTS.md during adopt --profile shared-project
  const nonGitDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-adopt-nongit-')))
  t.after(() => fs.rmSync(nonGitDir, { recursive: true, force: true }))
  const initialAgents = '# Team Rules\nDo not modify automatically.\n'
  fs.writeFileSync(path.join(nonGitDir, 'AGENTS.md'), initialAgents, 'utf8')

  const adoptRes = runCli(nonGitDir, ['adopt', '--profile', 'shared-project', '--target', nonGitDir, '--actor', 'ada'])
  assert.equal(adoptRes.status, 0, adoptRes.stderr)
  const adoptJson = JSON.parse(adoptRes.stdout)
  assert.equal(adoptJson.ok, true)
  assert.deepEqual(adoptJson.instructions.detected, ['AGENTS.md'])
  assert.equal(adoptJson.instructions.states['AGENTS.md'], 'absent')
  assert.equal(adoptJson.instructions.suggestedCommand, 'atelier instructions sync')
  assert.equal('planDigest' in adoptJson.instructions, false, 'adopt must not emit confirm digest')
  assert.equal(fs.readFileSync(path.join(nonGitDir, 'AGENTS.md'), 'utf8'), initialAgents)

  // 2. Git repo adopt + doctor + upgrade
  const repo = initRepo(t, { prefix: 'atelier-int-' })
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), initialAgents, 'utf8')
  const adopted = runCli(repo, ['adopt', '--profile', 'shared-project', '--target', repo, '--actor', 'ada'])
  assert.equal(adopted.status, 0, adopted.stderr)
  execFileSync('git', ['-C', repo, 'add', '.'])
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'Adopt'])

  // Malformed AGENTS.md should NOT flip doctor's ok/exit code.
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '<!-- atelier:tooling:end -->\n', 'utf8')
  const doctorRes = runCli(repo, ['doctor', '--project', path.join(repo, 'atelier.project.json')])
  assert.equal(doctorRes.status, 0, doctorRes.stderr)
  const doctorJson = JSON.parse(doctorRes.stdout)
  assert.equal(doctorJson.ok, true)
  assert.equal(doctorJson.instructions.malformedCount, 1)
  assert.equal(doctorJson.instructions.auditErrors, 1)

  const doctorFixRes = runCli(repo, ['doctor', '--fix', '--dry-run', '--project', path.join(repo, 'atelier.project.json')])
  assert.equal(doctorFixRes.status, 0, doctorFixRes.stderr)
  const doctorFixJson = JSON.parse(doctorFixRes.stdout)
  assert.equal(doctorFixJson.instructions.malformedCount, 1)
  assert.equal(fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8'), '<!-- atelier:tooling:end -->\n')

  // Upgrade omits instructions when non-enrolled (absent) and reports when stale/drifted without modifying AGENTS.md.
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), initialAgents, 'utf8')

  const absentCheck = runCli(repo, ['upgrade', '--check', '--project', path.join(repo, 'atelier.project.json')])
  assert.equal(absentCheck.status, 0, absentCheck.stderr)
  assert.equal('instructions' in JSON.parse(absentCheck.stdout), false)

  const staleBlock = `${initialAgents}\n${renderToolingBlock({ rev: 1, body: 'Outdated v1 guidance.' })}\n`
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), staleBlock, 'utf8')

  const upgCheck = runCli(repo, ['upgrade', '--check', '--project', path.join(repo, 'atelier.project.json')])
  assert.equal(upgCheck.status, 0, upgCheck.stderr)
  const upgCheckJson = JSON.parse(upgCheck.stdout)
  assert.deepEqual(upgCheckJson.instructions.detected, ['AGENTS.md'])
  assert.equal(upgCheckJson.instructions.staleCount, 1)
  assert.equal(upgCheckJson.instructions.absentCount, 0)
  assert.equal(upgCheckJson.instructions.suggestedCommand, 'atelier instructions sync')

  const upgDry = runCli(repo, ['upgrade', '--dry-run', '--project', path.join(repo, 'atelier.project.json')])
  const upgDryJson = JSON.parse(upgDry.stdout)
  assert.equal(upgDryJson.instructions.staleCount, 1)
  assert.equal(upgDryJson.instructions.suggestedCommand, 'atelier instructions sync')
  assert.equal(fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8'), staleBlock)

  // Clean single-repo upgrade --dry-run and --apply omit instructions on absent and surface on stale.
  const singleRepo = initRepo(t, { prefix: 'atelier-int-single-' })
  execFileSync('git', ['-C', singleRepo, 'config', 'user.email', 'ada@example.invalid'])
  fs.writeFileSync(path.join(singleRepo, 'AGENTS.md'), initialAgents, 'utf8')
  assert.equal(runCli(singleRepo, ['adopt', '--profile', 'single-repo', '--target', singleRepo, '--actor', 'ada']).status, 0)
  execFileSync('git', ['-C', singleRepo, 'add', '.'])
  execFileSync('git', ['-C', singleRepo, 'commit', '-q', '-m', 'Adopt single repo'])

  const cleanDryAbsent = runCli(singleRepo, ['upgrade', '--dry-run', '--project', path.join(singleRepo, 'atelier.project.json')])
  assert.equal(cleanDryAbsent.status, 0, cleanDryAbsent.stdout + cleanDryAbsent.stderr)
  assert.equal('instructions' in JSON.parse(cleanDryAbsent.stdout), false)

  const cleanApplyAbsent = runCli(singleRepo, ['upgrade', '--apply', '--branch', 'codex/test-upgrade', '--project', path.join(singleRepo, 'atelier.project.json')])
  assert.equal(cleanApplyAbsent.status, 0, cleanApplyAbsent.stdout + cleanApplyAbsent.stderr)
  assert.equal('instructions' in JSON.parse(cleanApplyAbsent.stdout), false)
  assert.equal(fs.readFileSync(path.join(singleRepo, 'AGENTS.md'), 'utf8'), initialAgents)
})

posixTest('multi-target mid-apply failure returns structured partialResult and remaining targets re-plan cleanly', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n', 'utf8')

  const plan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(plan.applyAllowed, true)
  assert.deepEqual(plan.entries.map((e) => e.canonicalTarget), ['AGENTS.md', 'GEMINI.md'])

  // Inject concurrent edit on the 2nd target (GEMINI.md) right before exchange.
  let thrown = null
  try {
    applyInstructionSync({
      workspaceRoot: dir,
      confirm: plan.planDigest,
      beforeExchangeHook: ({ canonicalTarget, targetAbs }) => {
        if (canonicalTarget === 'GEMINI.md') {
          fs.writeFileSync(targetAbs, '# Gemini concurrent edit\n', 'utf8')
        }
      },
    })
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown)
  assert.equal(thrown.partialResult.ok, false)
  assert.deepEqual(thrown.partialResult.applied.map((a) => a.canonicalTarget), ['AGENTS.md'])
  assert.equal(thrown.partialResult.failed.canonicalTarget, 'GEMINI.md')
  assert.deepEqual(thrown.partialResult.remaining, [])
  assert.equal(fs.readFileSync(path.join(dir, 'GEMINI.md'), 'utf8'), '# Gemini concurrent edit\n')

  // Re-planning cleanly keeps AGENTS.md as noop and proposes insert for GEMINI.md.
  const nextPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(nextPlan.entries.find((e) => e.canonicalTarget === 'AGENTS.md').action, 'noop')
  assert.equal(nextPlan.entries.find((e) => e.canonicalTarget === 'GEMINI.md').action, 'insert')
  const receipt = applyInstructionSync({ workspaceRoot: dir, confirm: nextPlan.planDigest })
  assert.deepEqual(receipt.applied.map((a) => a.canonicalTarget), ['GEMINI.md'])
})

posixTest('plan digest invalidation, symlink cycle, dangling symlink, and import-stub audit warnings', (t) => {
  const dir = initRepo(t)
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8')
  const stalePlan = planInstructionSync({ workspaceRoot: dir })
  fs.appendFileSync(path.join(dir, 'AGENTS.md'), 'Edited outside block after plan.\n')
  assert.throws(
    () => applyInstructionSync({ workspaceRoot: dir, confirm: stalePlan.planDigest }),
    /exact current plan digest/,
  )

  // Dangling symlink and symlink cycle
  fs.symlinkSync('DOES_NOT_EXIST.md', path.join(dir, 'CLAUDE.md'))
  const danglingPlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(danglingPlan.applyAllowed, false)
  assert.match(danglingPlan.blockers.join('\n'), /dangling symlink/)

  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.unlinkSync(path.join(dir, 'AGENTS.md'))
  fs.symlinkSync('CLAUDE.md', path.join(dir, 'AGENTS.md'))
  fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'))
  const cyclePlan = planInstructionSync({ workspaceRoot: dir })
  assert.equal(cyclePlan.applyAllowed, false)
  assert.match(cyclePlan.blockers.join('\n'), /symlink cycle/)

  // Audit circular-import-stub & broken-import-target
  fs.unlinkSync(path.join(dir, 'AGENTS.md'))
  fs.unlinkSync(path.join(dir, 'CLAUDE.md'))
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n@AGENTS.md\n', 'utf8')
  const brokenImportAudit = auditInstructions({ workspaceRoot: dir })
  assert.equal(brokenImportAudit.findings.some((f) => f.code === 'broken-import-target'), true)

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n\n@CLAUDE.md\n', 'utf8')
  const circularAudit = auditInstructions({ workspaceRoot: dir })
  assert.equal(circularAudit.findings.some((f) => f.code === 'circular-import-stub'), true)
})

posixTest('second concurrent save during rollback is retained in quarantine and staging', (t) => {
  const dir = initRepo(t)
  const file = path.join(dir, 'AGENTS.md')
  fs.writeFileSync(file, '# Initial\n', 'utf8')
  const plan = planInstructionSync({ workspaceRoot: dir })

  const firstConcurrent = '# First concurrent edit\n'
  const secondConcurrent = '# Second concurrent edit during rollback\n'

  assert.throws(
    () => applyInstructionSync({
      workspaceRoot: dir,
      confirm: plan.planDigest,
      beforeExchangeHook: ({ targetAbs }) => {
        fs.writeFileSync(targetAbs, firstConcurrent, 'utf8')
      },
      beforeRollbackExchangeHook: ({ targetAbs }) => {
        fs.writeFileSync(targetAbs, secondConcurrent, 'utf8')
      },
    }),
    /concurrent instruction writer/,
  )

  // Live file ends with the restored first concurrent save, while second concurrent save is quarantined.
  assert.equal(fs.readFileSync(file, 'utf8'), firstConcurrent)
  const quarantineDir = path.join(dir, '.atelier-local', 'instruction-steward', 'quarantine')
  const quarantinedContents = fs.readdirSync(quarantineDir).map((name) => fs.readFileSync(path.join(quarantineDir, name), 'utf8'))
  assert.equal(quarantinedContents.includes(firstConcurrent), true)
  assert.equal(quarantinedContents.includes(secondConcurrent), true)
})

posixTest('directory symlink followed by .. resolves in POSIX filesystem order matching OS target', (t) => {
  const dir = initRepo(t)
  fs.mkdirSync(path.join(dir, 'sub', 'nested'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Root agents\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'sub', 'AGENTS.md'), '# Sub agents\n', 'utf8')
  fs.symlinkSync('sub/nested', path.join(dir, 'dirlink'))
  fs.symlinkSync('dirlink/../AGENTS.md', path.join(dir, 'CLAUDE.md'))

  const plan = planInstructionSync({ workspaceRoot: dir, targets: ['CLAUDE.md'] })
  assert.equal(plan.applyAllowed, true, JSON.stringify(plan.blockers))
  assert.equal(plan.entries[0].canonicalTarget, 'sub/AGENTS.md')

  const receipt = applyInstructionSync({ workspaceRoot: dir, targets: ['CLAUDE.md'], confirm: plan.planDigest })
  assert.equal(receipt.applied[0].canonicalTarget, 'sub/AGENTS.md')
  assert.match(fs.readFileSync(path.join(dir, 'sub', 'AGENTS.md'), 'utf8'), /<!-- atelier:tooling:start/)
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), '# Root agents\n')
})

test('indented or mid-line tooling markers classify as malformed while inline code spans stay ignored', () => {
  const indented = `- list item\n  ${renderToolingBlock().split('\n').join('\n  ')}\n`
  assert.equal(parseToolingBlock(Buffer.from(indented, 'utf8')).state, 'malformed')

  const midline = 'Intro <!-- atelier:tooling:start rev=1 sha256=' + CURRENT_TOOLING_SHA256 + ' -->\nbody\n<!-- atelier:tooling:end -->\n'
  assert.equal(parseToolingBlock(Buffer.from(midline, 'utf8')).state, 'malformed')

  const inlineCodeExample = 'Mention `<!-- atelier:tooling:start -->` and `<!-- atelier:tooling:end -->` in prose.\n'
  assert.equal(parseToolingBlock(Buffer.from(inlineCodeExample, 'utf8')).state, 'absent')
})

posixTest('quarantine preserves full displaced block markers and attributes verbatim', (t) => {
  const dir = initRepo(t)
  const futureBlock = `<!-- atelier:tooling:start rev=99 sha256=${'a'.repeat(64)} extra=v2 -->\nFuture guidance.\n<!-- atelier:tooling:end -->\n`
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), `# Top\n\n${futureBlock}`, 'utf8')

  const plan = planInstructionRemove({ workspaceRoot: dir, replaceDrifted: true })
  assert.equal(plan.applyAllowed, true)
  const receipt = applyInstructionRemove({ workspaceRoot: dir, confirm: plan.planDigest, replaceDrifted: true })
  const saved = fs.readFileSync(path.join(dir, receipt.quarantined[0].path), 'utf8')
  assert.equal(saved, futureBlock)
})

posixTest('audit checks symlink referents, URI-encoded paths, repo-root links, and fenced circular imports', (t) => {
  const dir = initRepo(t)
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'docs', 'guide.md'), '# Guide\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'my file.md'), '# Spaced\n', 'utf8')
  fs.symlinkSync('missing.md', path.join(dir, 'dangling-link.md'))

  const outside = path.join(os.tmpdir(), `atelier-audit-outside-${Date.now()}.md`)
  fs.writeFileSync(outside, '# Outside\n', 'utf8')
  t.after(() => fs.rmSync(outside, { force: true }))
  fs.symlinkSync(outside, path.join(dir, 'escape-link.md'))

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
    '# Agents',
    '',
    'Valid [spaced](my%20file.md), repo-root [guide](/docs/guide.md), [dangling](dangling-link.md), and [escape](escape-link.md).',
    '',
    '```markdown',
    '@CLAUDE.md',
    '```',
    '',
  ].join('\n'), 'utf8')
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n@AGENTS.md\n', 'utf8')

  const audit = auditInstructions({ workspaceRoot: dir })
  const byFile = new Map()
  for (const f of audit.findings) {
    byFile.set(`${f.file}:${f.code}:${f.message}`, f)
  }
  const codes = audit.findings.map((f) => f.code)
  assert.equal(codes.includes('circular-import-stub'), false, 'fenced @CLAUDE.md must not trigger circular warning')
  assert.equal(audit.findings.some((f) => f.code === 'broken-relative-link' && f.message.includes('my%20file.md')), false)
  assert.equal(audit.findings.some((f) => f.code === 'link-escapes-repo' && f.message.includes('/docs/guide.md')), false)
  assert.equal(audit.findings.some((f) => f.code === 'broken-relative-link' && f.message.includes('dangling-link.md')), true)
  assert.equal(audit.findings.some((f) => f.code === 'link-escapes-repo' && f.message.includes('escape-link.md')), true)
})

posixTest('error sanitization prevents host path leakage and usability/exit codes match spec', (t) => {
  const dir = initRepo(t)
  const file = path.join(dir, 'AGENTS.md')
  fs.writeFileSync(file, '# Agents\n', 'utf8')

  // --target ./AGENTS.md works cleanly
  const dotSlashRes = runCli(dir, ['instructions', 'status', '--target', './AGENTS.md', '--json'])
  assert.equal(dotSlashRes.status, 0, dotSlashRes.stderr)
  assert.equal(JSON.parse(dotSlashRes.stdout).files[0].canonicalTarget, 'AGENTS.md')

  // Missing explicit target on status exits 1
  const missingStatus = runCli(dir, ['instructions', 'status', '--target', 'NOPE.md', '--json'])
  assert.equal(missingStatus.status, 1)
  assert.equal(JSON.parse(missingStatus.stdout).ok, false)

  // Malformed --confirm digest exits 2
  const badConfirm = runCli(dir, ['instructions', 'sync', '--apply', '--confirm', 'not-a-digest'])
  assert.equal(badConfirm.status, 2)

  // Unreadable target never leaks host absolute paths in advisory or partialResult
  if (typeof process.getuid === 'function' && process.getuid() !== 0) {
    fs.chmodSync(file, 0o000)
    t.after(() => { try { fs.chmodSync(file, 0o644) } catch {} })
    const adv = summarizeInstructionsAdvisory(dir)
    const serialized = JSON.stringify(adv)
    assert.equal(serialized.includes(dir), false, `advisory leaked host path: ${serialized}`)
    assert.equal(serialized.includes('/var/'), false)

    fs.chmodSync(file, 0o644)
  }

  // Native error with host path inside partialResult is sanitized in JSON and text outputs
  const plan = planInstructionSync({ workspaceRoot: dir })
  let thrown = null
  try {
    applyInstructionSync({
      workspaceRoot: dir,
      confirm: plan.planDigest,
      beforeExchangeHook: () => {
        throw Object.assign(new Error(`EACCES: permission denied, open '${path.join(dir, 'AGENTS.md')}'`), {
          code: 'EACCES',
          errno: -13,
          syscall: 'open',
          path: path.join(dir, 'AGENTS.md'),
        })
      },
    })
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown?.partialResult)
  assert.equal(thrown.partialResult.failed.code, 'EACCES')
  assert.equal(thrown.partialResult.failed.error.includes(dir), false)
  assert.equal(thrown.message.includes(dir), false)
})
