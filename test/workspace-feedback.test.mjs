import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { followUpFeedback } from '../src/workspace/feedback.mjs'

test('a public reference alone prepares the same unsent intake reply in each supported form', () => {
  const report = followUpFeedback({ issue: 81001 })
  for (const issue of ['#81001', 'https://github.com/MNSTRY/atelier/issues/81001']) {
    assert.deepEqual(followUpFeedback({ issue }), report)
  }
  assert.equal(report.kind, 'unclassified')
  assert.equal(report.milestone, 'received')
  assert.match(report.replyDraft, /invented/)
  assert.equal(report.saved, false)
  assert.equal(report.sent, false)
  assert.equal(report.publication, 'unverified')
})

test('setup, product and opportunity require distinct checks; decisions and retries stay manual', () => {
  const reply = (kind, milestone) => followUpFeedback({ issue: 81001, kind, milestone })
  assert.match(reply('setup', 'answered').route, /reversible/)
  assert.match(reply('product', 'reproduced').route, /regression/)
  assert.match(reply('opportunity', 'needs-example').route, /trade-off/)
  assert.match(reply('opportunity', 'accepted').next, /acceptance/)
  assert.match(reply('opportunity', 'deferred').next, /reconsideration/)
  assert.match(reply('opportunity', 'declined').next, /alternative/)
  assert.match(reply('product', 'merged').replyDraft, /not a release/)
  assert.match(reply('product', 'validated').next, /reporter confirmation/)
  assert.match(reply('product', 'reopened').next, /working and failing/)
})

test('refuses unstructured material, non-Atelier references and contradictory milestones without reflecting input', () => {
  const issue = 81001
  const marker = 'invented-material'
  const invalid = [null, [], {}, { issue, body: marker }, { issue, kind: marker }, { issue, milestone: 'constructor' },
    { issue, kind: ['setup'] }, { issue, milestone: 'duplicate' }, { issue, duplicateOf: 81002 },
    { issue, milestone: 'duplicate', duplicateOf: '#81001' }, { issue, milestone: 'released' },
    { issue, version: '1.2' }, { issue, version: '1.2.3\n## 1.2.4' }, { issue, version: null }]
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '#001', ['#81001'], `#81001 ${marker}`,
    'https://github.com/example/atelier/issues/81001', `https://github.com/MNSTRY/atelier/issues/81001?${marker}`]) {
    invalid.push({ issue: value }, { issue, milestone: 'duplicate', duplicateOf: value })
  }
  for (const input of invalid) assert.throws(() => followUpFeedback(input), error => !error.message.includes(marker))
})

test('only exact references under one exact installed-package heading count, never as publication', async context => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-feedback-'))
  context.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const module = path.join(root, 'src', 'workspace', 'feedback.mjs')
  fs.mkdirSync(path.dirname(module), { recursive: true })
  fs.copyFileSync(new URL('../src/workspace/feedback.mjs', import.meta.url), module)
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3-alpha.1' }))
  const { followUpFeedback: follow } = await import(pathToFileURL(module))
  const issue = 81001
  assert.equal(follow({ issue }).changelog.status, 'unavailable')
  const notes = path.join(root, 'CHANGELOG.md')
  fs.writeFileSync(notes, [
    '## 1.2.3-alpha.10', 'See #81001.', '## 1.2.3-alpha.1', '### Changed',
    'See #810010, another/project#81001 or #81001a.', 'See (#81002).',
    '## 1.2.2', 'See [issue](https://github.com/MNSTRY/atelier/issues/81001).',
    '## Unreleased', 'See #81001.',
  ].join('\r\n'))
  assert.equal(follow({ issue }).changelog.status, 'not-referenced')
  assert.equal(follow({ issue, version: '1.2.3' }).changelog.status, 'version-not-found')
  const duplicate = follow({ issue, milestone: 'duplicate', duplicateOf: '#81002' })
  assert.equal(duplicate.changelog.issue, 81002)
  assert.deepEqual(duplicate.changelog.lines, [6])
  assert.match(duplicate.replyDraft, /#81002/)
  const released = follow({ issue, milestone: 'released', version: '1.2.2' })
  assert.deepEqual(released.changelog, { issue, installedVersion: '1.2.3-alpha.1', version: '1.2.2', status: 'referenced', lines: [8] })
  assert.equal(released.publication, 'unverified')
  assert.match(released.replyDraft, /1\.2\.2/)
  fs.appendFileSync(notes, '\n## 1.2.2\nSee #81001.')
  const ambiguous = follow({ issue, version: '1.2.2' })
  assert.equal(ambiguous.changelog.status, 'ambiguous')
  assert.deepEqual(ambiguous.changelog.lines, [])
})
