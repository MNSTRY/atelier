import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../bin/atelier.mjs', import.meta.url))
const repository = 'https://github.com/MNSTRY/atelier'
const experience = { attempt: 'Compare lists', expected: 'See removals', observed: 'Only additions', recovery: 'Read both', request: 'Show both' }
const discovery = { problem: 'Two lists', approach: 'Compare IDs', result: 'Found overlap', limits: 'IDs can change' }

function sandbox(context) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-contribute-'))
  context.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const run = (args, input) => spawnSync(process.execPath, [bin, ...args], {
    cwd, input, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, MNSTRY_ATELIER_PROJECT_CONFIG: path.join(cwd, 'not-a-project.json') },
  })
  const read = (args, input) => {
    const result = run(['contribute', ...args], input)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    return result.stdout
  }
  return { cwd, run, read }
}

test('menu and specific requests work without a project or account and leave no state', context => {
  const { read, cwd } = sandbox(context)
  assert.match(read(['--help']), /contribute feedback\|discovery --stdin/)
  assert.match(read([]), /Participation is optional/)
  const menu = JSON.parse(read(['--json']))
  assert.equal(menu.topic, null)
  assert.deepEqual(menu.options.map(option => option.id), ['star', 'share', 'feedback', 'discovery', 'improve'])
  assert.match(menu.alternative, /without telling us/)
  for (const { id } of menu.options) {
    const output = read([id, '--json'], 'not-an-example')
    const report = JSON.parse(output)
    assert.equal(report.topic, id)
    assert.equal(report.saved, false)
    assert.equal(report.sent, false)
    assert.doesNotMatch(output, /not-an-example|not-a-project|preview"\s*:/)
    if (id !== 'star') assert.doesNotMatch(output, /\bstar\b/i)
    if (id === 'star') {
      assert.equal(report.url, repository)
      assert.match(report.detail, /publicly associated/)
    }
    if (id === 'share') assert.ok(report.draft.endsWith(repository))
    if (id === 'improve') assert.match(report.detail, /Outside pull requests are not open/)
  }
  assert.deepEqual(fs.readdirSync(cwd), [])
})

test('previews contain only supplied example fields and tell the person what is public', context => {
  const { read, cwd } = sandbox(context)
  for (const [topic, example] of [['feedback', experience], ['discovery', discovery]]) {
    const input = JSON.stringify(example)
    const report = JSON.parse(read([topic, '--stdin', '--json'], input))
    assert.equal(report.sent, false)
    assert.equal(report.saved, false)
    assert.equal(report.url, `${repository}/issues/new?template=workspace_feedback.yml`)
    assert.match(report.notice, /public and permanent, not anonymous/)
    assert.match(report.next, /not clearance/)
    assert.deepEqual(Object.keys(report.preview).sort(), ['createdAt', 'message', 'schema'])
    assert.equal(report.preview.message, Object.entries(example).map(([key, value]) => `${key}: ${value}`).join('\n'))
    assert.ok(read([topic, '--stdin'], input).includes(report.preview.message))
  }
  assert.deepEqual(fs.readdirSync(cwd), [])
})

test('rejects unsupported actions, malformed or sensitive examples without echoing their contents', context => {
  const { run, cwd } = sandbox(context)
  const invalid = ['hidden-marker', Buffer.from([255]), ' '.repeat(131073), ...[
    { ...experience, extra: 'hidden-marker' }, { ...experience, request: 'hidden-marker\u001b[2J' },
    { ...experience, request: '{"privateKeyJwk":{}}' }, { ...experience, request: 'x'.repeat(1001) },
    discovery, { ...experience, observed: '' },
  ].map(value => JSON.stringify(value))]
  for (const [args, input] of [
    ...invalid.map(value => [['feedback', '--stdin'], value]),
    [['discovery', '--stdin'], JSON.stringify({ ...discovery, problem: '{"privateKeyJwk":{}}' })],
    [['__proto__']], [['star', '--send']], [['star', '--stdin']], [['--stdin']], [['share', '--open']],
    [['improve', 'star']], [['feedback', '--json', '--json']], [['--hidden-marker']],
  ]) {
    const result = run(['contribute', ...args], input)
    assert.equal(result.status, 1, args.join(' '))
    assert.equal(result.stdout, '')
    assert.equal(JSON.parse(result.stderr).ok, false)
    assert.doesNotMatch(result.stderr, /hidden-marker|privateKeyJwk|Compare lists|Found overlap/)
  }
  assert.deepEqual(fs.readdirSync(cwd), [])
})

test('routine work and recovery do not ask for participation', context => {
  const { run, cwd } = sandbox(context)
  for (const args of [['init', '--template', 'knowledge-workspace', '--target', path.join(cwd, 'demo')], ['workspace', 'status'], ['workspace', 'recover']]) {
    const result = run(args)
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout + result.stderr, /\bstar\b|atelier contribute|#reciprocity/i)
  }
})

test('the two agent instructions agree on explicit interest and prohibit action by proxy', () => {
  const skill = host => fs.readFileSync(new URL(`../skills/${host}/atelier-contribute/SKILL.md`, import.meta.url), 'utf8')
  const guidance = skill('codex')
  assert.equal(skill('claude'), guidance)
  assert.match(guidance, /explicitly asks/)
  assert.match(guidance, /Never open links, act through an account/)
})
