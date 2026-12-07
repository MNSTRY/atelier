import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createPortableUriResolver } from '../src/runtime/path-labels.mjs'
import {
  createLearningStore,
  learningDigest,
  verifyLearningExportBundle,
} from '../src/learning/store.mjs'

test('createPortableUriResolver round-trips paths across POSIX, Windows drive, and UNC mounts and fails closed on edge cases', () => {
  const mac = createPortableUriResolver({
    vault: '/Volumes/Fixture/Equipment Vault',
    repo: '/Volumes/Fixture/Equipment Vault/Repos',
  })
  const win = createPortableUriResolver({
    vault: 'D:\\Fixture\\Equipment Vault',
    repo: 'D:\\Fixture\\Equipment Vault\\Repos',
    share: '\\\\FileServer\\ToolShare',
  })

  // Longest mount prefix wins
  const repoUri = mac.toPortableUri('/Volumes/Fixture/Equipment Vault/Repos/guide/index.md')
  assert.equal(repoUri, 'repo://guide/index.md')
  assert.equal(win.fromPortableUri(repoUri), 'D:\\Fixture\\Equipment Vault\\Repos\\guide\\index.md')

  // Windows drive path converts cleanly to portable URI and resolves on POSIX
  const vaultUri = win.toPortableUri('D:\\Fixture\\Equipment Vault\\logs\\2026\\inspection.md')
  assert.equal(vaultUri, 'vault://logs/2026/inspection.md')
  assert.equal(mac.fromPortableUri(vaultUri), '/Volumes/Fixture/Equipment Vault/logs/2026/inspection.md')

  // Windows UNC path matches case-insensitively across backslash, forward-slash, and mixed-slash UNC spellings
  const uncUri = win.toPortableUri('\\\\fileserver\\toolshare\\archive\\log.md')
  assert.equal(uncUri, 'share://archive/log.md')
  assert.equal(win.fromPortableUri(uncUri), '\\\\FileServer\\ToolShare\\archive\\log.md')
  assert.equal(win.toPortableUri('//FileServer/ToolShare/archive/log.md'), 'share://archive/log.md')
  assert.equal(win.toPortableUri('//fileserver/toolshare/archive/log.md'), 'share://archive/log.md')
  assert.equal(win.toPortableUri('\\\\FileServer/ToolShare\\archive\\log.md'), 'share://archive/log.md')
  assert.equal(win.toPortableUri('//FileServer\\ToolShare\\archive\\log.md'), 'share://archive/log.md')
  assert.equal(win.toPortableUri('//FileServer/ToolShare\\archive\\log.md'), 'share://archive/log.md')
  assert.throws(() => win.toPortableUri('//FileServer/ToolShare/archive/CON.md'), /Windows-invalid/)
  assert.throws(() => win.toPortableUri('\\\\FileServer/ToolShare\\archive\\AUX.md'), /Windows-invalid/)
  assert.throws(() => win.toPortableUri('//FileServer\\ToolShare\\archive\\NUL.md'), /Windows-invalid/)
  assert.equal(mac.toPortableUri('//FileServer/ToolShare/archive/log.md'), null)

  // Mixed POSIX `//mnt/...` mount + unrelated Windows UNC mount preserves POSIX mapping and filename rules (Sol R18 #7 / Opus R18-6)
  const mixedMounts = createPortableUriResolver({
    books: '//mnt/books',
    share: '\\\\FileServer\\ToolShare',
  })
  assert.equal(mixedMounts.toPortableUri('//mnt/books/a.md'), 'books://a.md')
  assert.equal(mixedMounts.toPortableUri('//mnt/books/AUX.md'), 'books://AUX.md')
  assert.equal(mixedMounts.fromPortableUri('books://AUX.md'), '//mnt/books/AUX.md')
  assert.equal(mixedMounts.toPortableUri('//FileServer/ToolShare/archive/log.md'), 'share://archive/log.md')
  assert.throws(() => mixedMounts.toPortableUri('//FileServer/ToolShare/archive/CON.md'), /Windows-invalid/)
  assert.throws(() => mixedMounts.toPortableUri('//mnt/books/part\\one.md'), /backslashes/)
  const mixedUncRoots = createPortableUriResolver({
    s1: '\\\\FileServer/ToolShare',
    s2: '//OtherServer\\DataShare',
  })
  assert.equal(mixedUncRoots.toPortableUri('\\\\fileserver\\toolshare\\a.md'), 's1://a.md')
  assert.equal(mixedUncRoots.fromPortableUri('s1://a.md'), '\\\\FileServer\\ToolShare\\a.md')
  assert.equal(mixedUncRoots.toPortableUri('//otherserver/datashare/b.md'), 's2://b.md')
  assert.equal(mixedUncRoots.fromPortableUri('s2://b.md'), '\\\\OtherServer\\DataShare\\b.md')

  // Sol R19 #8: refuse overlapping POSIX `//...` and Windows UNC mounts so forward-slash round-trips cannot fail closed
  assert.throws(
    () => createPortableUriResolver({ a: '\\\\host\\share', z: '//host/share' }),
    /ambiguous overlapping POSIX and Windows UNC mounts/,
  )
  assert.throws(
    () => createPortableUriResolver({ z: '//host/share', a: '\\\\HOST\\Share\\sub' }),
    /ambiguous overlapping POSIX and Windows UNC mounts/,
  )
  assert.throws(
    () => createPortableUriResolver({ a: '\\\\host\\share', z: '//host/share/sub' }),
    /ambiguous overlapping POSIX and Windows UNC mounts/,
  )
  // Pure forward-slash `//...` mounts remain POSIX; backslash UNC paths do not match them (Opus R19 Nit #2)
  const posixDoubleSlashOnly = createPortableUriResolver({ share: '//FileServer/ToolShare' })
  assert.equal(posixDoubleSlashOnly.toPortableUri('//FileServer/ToolShare/a.md'), 'share://a.md')
  assert.equal(posixDoubleSlashOnly.toPortableUri('\\\\FileServer\\ToolShare\\a.md'), null)

  // Outside any mount returns null
  assert.equal(mac.toPortableUri('/tmp/unmounted/file.md'), null)

  // Fail-closed on reserved schemes, relative roots, traversal, POSIX backslashes, Windows-illegal/device segments, and alias allowlists
  assert.throws(() => createPortableUriResolver({ https: '/Volumes/Fixture/Web' }), /reserved mount alias/)
  assert.throws(() => createPortableUriResolver({ blob: '/Volumes/Fixture/Blob' }), /reserved mount alias/)
  assert.throws(() => createPortableUriResolver({ smb: '/Volumes/Fixture/Smb' }), /reserved mount alias/)
  assert.throws(() => createPortableUriResolver({ vbscript: '/Volumes/Fixture/Script' }), /reserved mount alias/)
  assert.throws(() => createPortableUriResolver({ rel: 'relative/path' }), /absolute root/)
  assert.throws(() => createPortableUriResolver({ badwin: 'D:\\Fixture\\CON\\Vault' }), /Windows-invalid/)
  assert.throws(() => createPortableUriResolver({ badunc: '\\\\FileServer\\NUL' }), /Windows-invalid/)
  assert.throws(
    () => createPortableUriResolver({ vault: '/Volumes/Fixture/Vault', other: '/Volumes/Fixture/Other' }, { allowedAliases: ['vault'] }),
    /not in allowedAliases/,
  )
  const restricted = createPortableUriResolver({ vault: '/Volumes/Fixture/Vault' }, { allowedAliases: ['vault'] })
  assert.equal(restricted.toPortableUri('/Volumes/Fixture/Vault/a.md'), 'vault://a.md')
  assert.throws(() => mac.fromPortableUri('vault://../secrets.txt'), /traversal/)
  assert.throws(() => mac.toPortableUri('/Volumes/Fixture/Equipment Vault/../secrets.txt'), /traversal/)
  assert.throws(() => mac.toPortableUri('/Volumes/Fixture/Equipment Vault/./note.md'), /traversal/)
  assert.throws(() => mac.toPortableUri('/Volumes/Fixture/Equipment Vault/part\\one.md'), /backslashes/)
  assert.throws(() => win.fromPortableUri('vault://logs/draft.md:hidden'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('vault://logs/CON'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('vault://logs/nul.txt'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/COM1.md'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/COM0.md'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/LPT0'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/COM\u00b9.md'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/LPT\u00b3.log'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/CONIN$.txt'), /Windows-invalid/)
  assert.throws(() => win.fromPortableUri('share://archive/CONOUT$'), /Windows-invalid/)
  assert.throws(() => win.toPortableUri('D:\\Fixture\\Equipment Vault\\LPT9.log'), /Windows-invalid/)
  assert.throws(() => mac.fromPortableUri('unknown://file.md'), /unknown mount alias/)

  // Whole-component Windows case folding handles length-changing Unicode mappings safely
  const unicodeWin = createPortableUriResolver({ studio: 'D:\\\u0130stanbul\\Vault' })
  assert.equal(unicodeWin.toPortableUri('d:\\i\u0307stanbul\\vault\\notes\\day1.md'), 'studio://notes/day1.md')
})

test('verifyLearningExportBundle enforces full replay, authority invariants, byte ceilings, and non-throwing refusal', (t) => {
  const mkWs = (suffix) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `atelier-learn-sync-${suffix}-`)))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    execFileSync('git', ['init', '-q', dir])
    fs.writeFileSync(path.join(dir, '.gitignore'), '.atelier-local/\n')
    return dir
  }
  const dirA = mkWs('a')
  const dirB = mkWs('b')
  const storeA = createLearningStore({ workspaceRoot: dirA, workspaceId: 'garden-ws' })
  const storeB = createLearningStore({ workspaceRoot: dirB, workspaceId: 'garden-ws' })
  const actor = { id: 'local-owner', kind: 'human' }

  storeA.execute(
    {
      requestId: 'req-1',
      expectedRevision: 0,
      operation: 'capture',
      input: {
        id: 'obs-1',
        signal: 'user-correction',
        text: 'Put shortages first in the equipment inventory summary.',
        interpretation: 'explicit',
        scope: { project: 'invented-garden', activity: 'weekly-review' },
        source: { ref: 'logs/review-1.md', digest: null },
      },
    },
    { actor },
  )
  const exportA1 = storeA.export()
  const checkA1 = verifyLearningExportBundle(exportA1)
  assert.equal(checkA1.ok, true)
  assert.equal(checkA1.revision, 1)
  assert.equal(checkA1.eventCount, 1)

  // Tampered export fails closed
  const tampered = structuredClone(exportA1)
  tampered.history[0].record.text = 'Altered text'
  assert.equal(verifyLearningExportBundle(tampered).ok, false)

  // Missing snapshot fails closed
  const noSnap = structuredClone(exportA1)
  delete noSnap.snapshot
  assert.equal(verifyLearningExportBundle(noSnap).ok, false)

  // Rewritten authority block (even with recomputed digest) fails closed
  const badAuth = structuredClone(exportA1)
  delete badAuth.digest
  badAuth.authority.importedActivation = true
  badAuth.digest = learningDigest(badAuth)
  assert.equal(verifyLearningExportBundle(badAuth).ok, false)

  // Extra top-level envelope key fails closed with structured reason
  const extraKey = structuredClone(exportA1)
  extraKey.unexpected = true
  const extraRes = verifyLearningExportBundle(extraKey)
  assert.equal(extraRes.ok, false)
  assert.ok(extraRes.errors.some((e) => e.includes('closed envelope')))

  // Deeply nested snapshot fails closed BEFORE hashing without throwing
  let deep = { leaf: 'x' }
  for (let i = 0; i < 30; i += 1) deep = { nested: deep }
  const deepSnap = structuredClone(exportA1)
  deepSnap.snapshot.observations.push(deep)
  const deepRes = verifyLearningExportBundle(deepSnap)
  assert.equal(deepRes.ok, false)
  assert.ok(deepRes.errors.some((e) => e.includes('depth ceiling')))

  // Cyclic snapshot fails closed without throwing
  const cyclicSnap = structuredClone(exportA1)
  const loop = {}
  loop.self = loop
  cyclicSnap.snapshot.observations.push(loop)
  const cyclicRes = verifyLearningExportBundle(cyclicSnap)
  assert.equal(cyclicRes.ok, false)
  assert.ok(cyclicRes.errors.some((e) => e.includes('acyclic plain JSON')))

  // Oversized snapshot string fails closed BEFORE hashing
  const hugeSnap = structuredClone(exportA1)
  hugeSnap.snapshot.observations.push({ text: 'a'.repeat(300 * 1024) })
  const hugeRes = verifyLearningExportBundle(hugeSnap)
  assert.equal(hugeRes.ok, false)
  assert.ok(hugeRes.errors.some((e) => e.includes('snapshot exceeds learning bounds')))

  // Duplicate requestId fails closed with explicit error
  const dupReq = structuredClone(exportA1)
  const secondEvent = structuredClone(exportA1.history[0])
  secondEvent.id = 'event:2'
  secondEvent.revision = 2
  secondEvent.previousDigest = exportA1.history[0].digest
  delete secondEvent.digest
  secondEvent.digest = learningDigest(secondEvent)
  dupReq.history.push(secondEvent)
  dupReq.revision = 2
  delete dupReq.digest
  dupReq.digest = learningDigest(dupReq)
  const dupRes = verifyLearningExportBundle(dupReq)
  assert.equal(dupRes.ok, false)
  assert.ok(dupRes.errors.some((e) => e.includes('duplicate request identifier')))

  // Revision gap fails closed with explicit error
  const gapBundle = structuredClone(exportA1)
  gapBundle.history[0].revision = 2
  delete gapBundle.history[0].digest
  gapBundle.history[0].digest = learningDigest(gapBundle.history[0])
  delete gapBundle.digest
  gapBundle.digest = learningDigest(gapBundle)
  const gapRes = verifyLearningExportBundle(gapBundle)
  assert.equal(gapRes.ok, false)
  assert.ok(gapRes.errors.some((e) => e.includes('history revision gap')))

  // Forged agent-actor activation without a decision (even with valid digests) fails closed
  const forged = structuredClone(exportA1)
  const forgedActor = { id: 'assistant', kind: 'agent' }
  const forgedReq = {
    requestId: 'req-forged',
    expectedRevision: 1,
    operation: 'activate',
    input: { id: 'act-1', lessonId: 'l-missing', lessonDigest: 'sha256:' + 'a'.repeat(64), decisionId: 'd-missing', harnessId: 'local' },
  }
  const forgedRecord = {
    schema: 'mnstry.atelier-learning-activation@v1',
    id: 'act-1',
    workspaceId: 'garden-ws',
    revision: 2,
    actor: forgedActor,
    createdAt: new Date().toISOString(),
    ...forgedReq.input,
  }
  forgedRecord.digest = learningDigest(forgedRecord)
  const forgedEvent = {
    schema: 'mnstry.atelier-learning-event@v1',
    workspaceId: 'garden-ws',
    id: 'event:2',
    revision: 2,
    previousDigest: exportA1.history[0].digest,
    requestDigest: learningDigest({ request: forgedReq, actor: forgedActor }),
    request: forgedReq,
    actor: forgedActor,
    createdAt: forgedRecord.createdAt,
    record: forgedRecord,
  }
  forgedEvent.digest = learningDigest(forgedEvent)
  forged.history.push(forgedEvent)
  forged.revision = 2
  delete forged.digest
  forged.digest = learningDigest(forged)
  assert.equal(verifyLearningExportBundle(forged).ok, false)

  // Malformed outer envelope with throwing getter or non-string schema returns structured failure (never throws)
  const getterBundle = {
    schema: 'mnstry.atelier-learning-export@v1',
    workspaceId: 'garden-ws',
    revision: 0,
    visibility: 'private',
    authority: { authenticated: false, importedActivation: false, automaticPublication: false },
    history: [],
    snapshot: exportA1.snapshot,
    digest: exportA1.digest,
  }
  Object.defineProperty(getterBundle, 'schema', {
    enumerable: true,
    get() {
      throw new Error('getter trap')
    },
  })
  const getterRes = verifyLearningExportBundle(getterBundle)
  assert.equal(getterRes.ok, false)
  assert.ok(getterRes.errors.length > 0)

  const symbolSchema = structuredClone(exportA1)
  symbolSchema.schema = Symbol('bad')
  const symbolRes = verifyLearningExportBundle(symbolSchema)
  assert.equal(symbolRes.ok, false)
  assert.ok(symbolRes.errors.some((e) => e.includes('unexpected export schema')))

  // High-escape control characters expanding 6x in JSON trigger per-event ceiling before serialization
  const escapedEventBundle = structuredClone(exportA1)
  escapedEventBundle.history[0].record.text = '\u0001'.repeat(60000) // 60k chars -> 360k JSON bytes > 256 KiB
  const escapedEventRes = verifyLearningExportBundle(escapedEventBundle)
  assert.equal(escapedEventRes.ok, false)
  assert.ok(escapedEventRes.errors.some((e) => e.includes('byte ceiling')))

  // Aggregate snapshot byte ceiling fails closed before hashing
  const hugeAggSnap = structuredClone(exportA1)
  const chunkText = 'x'.repeat(200 * 1024)
  for (let i = 0; i < 180; i += 1) {
    hugeAggSnap.snapshot.observations.push({ id: `obs-${i}`, text: chunkText })
  }
  const hugeAggSnapRes = verifyLearningExportBundle(hugeAggSnap)
  assert.equal(hugeAggSnapRes.ok, false)
  assert.ok(hugeAggSnapRes.errors.some((e) => e.includes('aggregate byte ceiling')))

  // Aggregate history byte ceiling fails closed before hashing
  const hugeAggHist = structuredClone(exportA1)
  const bigEvent = structuredClone(exportA1.history[0])
  bigEvent.record.text = 'y'.repeat(220 * 1024)
  hugeAggHist.history = Array.from({ length: 160 }, () => bigEvent)
  const hugeAggHistRes = verifyLearningExportBundle(hugeAggHist)
  assert.equal(hugeAggHistRes.ok, false)
  assert.ok(hugeAggHistRes.errors.some((e) => e.includes('aggregate learning journal byte ceiling')))
})
