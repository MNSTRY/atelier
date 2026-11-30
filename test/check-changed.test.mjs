import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import { digest } from '../src/knowledge/plan.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const bin = path.join(root, 'bin/atelier.mjs')
const cli = (cwd, args, options = {}) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', ...options })
const schema = JSON.parse(fs.readFileSync(path.join(root, 'contracts/atelier-check-result.v1.schema.json'), 'utf8'))
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema)
const git = (dir, args) => {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout
}

function workspace(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-check-changed-'))
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }))
  const dir = path.join(temporary, 'workspace')
  const initialized = cli(root, ['init', '--template', 'knowledge-workspace', '--target', dir])
  assert.equal(initialized.status, 0, initialized.stderr)
  for (const args of [['init', '-q'], ['config', 'user.email', 'fixture@example.invalid'], ['config', 'user.name', 'Fixture'], ['add', '-A'], ['commit', '-qm', 'seed']]) git(dir, args)
  return { dir, temporary }
}
const result = (run) => {
  const parsed = JSON.parse(run.stdout)
  assert.equal(validate(parsed), true, JSON.stringify(validate.errors))
  return parsed
}
const fileState = (dir) => {
  const out = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name)
      if (entry.name === '.git') {
        out.push([full, digest(fs.readFileSync(path.join(full, 'index')))])
        continue
      }
      if (entry.isDirectory()) walk(full)
      else out.push([full, digest(fs.readFileSync(full))])
    }
  }
  walk(dir)
  return JSON.stringify(out)
}
const breakTelescope = (dir) => {
  const telescope = path.join(dir, 'records/telescope.md')
  fs.writeFileSync(telescope, fs.readFileSync(telescope, 'utf8').replace('      - "loan:inspection"', '      - "loan:repair-forecast"'))
  return telescope
}
const bindConstraints = (dir) => {
  const sha256 = digest(fs.readFileSync(path.join(dir, 'knowledge-plan.json')))
  fs.writeFileSync(path.join(dir, 'knowledge-constraints.json'), `${JSON.stringify({ schema: 'atelier-knowledge-constraints@v1', plan: { sha256 }, scope: { statuses: ['active'] },
    predicates: [{ predicate: 'depends_on', closure: 'closed', untagged: 'refuse', external: 'unevaluated' }] }, null, 2)}\n`)
}

test('a clean workspace is ok, and the check writes nothing', t => {
  const w = workspace(t)
  // Stale stat data: a status refresh would rewrite the real index.
  const future = new Date(Date.now() + 60_000)
  fs.utimesSync(path.join(w.dir, 'records/forecast.md'), future, future)
  const before = fileState(w.dir)
  const run = cli(w.dir, ['check', '--changed', '--json'])
  assert.equal(run.status, 0, run.stdout + run.stderr)
  const report = result(run)
  assert.equal(report.verdict, 'ok')
  assert.deepEqual(report.changed, { source: 'working-tree', count: 0 })
  assert.equal(report.checks.constraints, 'not-configured')
  assert.equal(fileState(w.dir), before)
})

test('a violation in a changed file is shown; one elsewhere is counted but never shown', t => {
  const w = workspace(t)
  bindConstraints(w.dir)
  git(w.dir, ['add', '-A'])
  git(w.dir, ['commit', '-qm', 'constraints'])
  const telescope = breakTelescope(w.dir)

  const derived = cli(w.dir, ['check', '--changed', '--json'])
  assert.equal(derived.status, 1)
  const shown = result(derived)
  assert.equal(shown.verdict, 'findings')
  assert.equal(shown.changed.count, 1)
  assert.ok(shown.findings.some((f) => f.code === 'knowledge-constraint-unmapped-edge' && f.node === 'loan:blue-telescope'))

  const other = path.join(w.dir, 'records/forecast.md')
  const elsewhere = cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: `${other}\n` })
  assert.equal(elsewhere.status, 1, 'an error anywhere still fails the check')
  const hidden = result(elsewhere)
  assert.deepEqual(hidden.findings, [])
  assert.ok(hidden.omitted.outsideChangedSet >= 1)
  assert.doesNotMatch(elsewhere.stdout, /blue-telescope/)

  const listFile = path.join(w.temporary, 'changed.txt')
  fs.writeFileSync(listFile, `records/telescope.md\n`)
  const fromFile = result(cli(w.dir, ['check', '--changed', '--json', '--paths-from', listFile]))
  assert.equal(fromFile.changed.source, 'input')
  assert.ok(fromFile.findings.some((f) => f.node === 'loan:blue-telescope'))
  assert.ok(fs.existsSync(telescope))
})

test('paths outside the project, NUL bytes, conflicting inputs and unknown options refuse with exit 2', t => {
  const w = workspace(t)
  const cases = [
    [['check', '--changed', '--json', '--stdin'], { input: '/etc/passwd\n' }],
    [['check', '--changed', '--json', '--stdin'], { input: '../../outside.md\n' }],
    [['check', '--changed', '--json', '--stdin'], { input: 'records/a\0b.md\n' }],
    [['check', '--changed', '--json', '--stdin', '--paths-from', 'x.txt'], {}],
    [['check', '--changed', '--json', '--network'], {}],
    [['check', '--json'], {}],
  ]
  for (const [args, options] of cases) {
    const run = cli(w.dir, args, options)
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stdout}`)
    const report = result(run)
    assert.equal(report.verdict, 'refused')
    assert.ok(report.refusal)
  }
})

test('the same invocation works from a plain shell, a git hook and a generic subprocess harness', { skip: process.platform === 'win32' }, t => {
  const w = workspace(t)
  bindConstraints(w.dir)
  git(w.dir, ['add', '-A'])
  git(w.dir, ['commit', '-qm', 'constraints'])
  breakTelescope(w.dir)
  const node = process.execPath

  const shell = spawnSync('/bin/sh', ['-c', `printf 'records/telescope.md\\n' | "${node}" "${bin}" check --changed --stdin --json`], { cwd: w.dir, encoding: 'utf8' })
  const viaShell = result(shell)

  const hook = path.join(w.dir, '.git/hooks/pre-commit')
  const out = path.join(w.temporary, 'hook-out.json')
  fs.writeFileSync(hook, `#!/bin/sh\nprintf 'records/telescope.md\\n' | "${node}" "${bin}" check --changed --stdin --json > "${out}"\nexit 0\n`, { mode: 0o755 })
  git(w.dir, ['add', 'records/telescope.md'])
  spawnSync('git', ['-C', w.dir, 'commit', '-qm', 'probe'], { encoding: 'utf8' })
  const viaHook = JSON.parse(fs.readFileSync(out, 'utf8'))

  const harness = spawnSync(node, ['-e', `
    const { spawnSync } = require('node:child_process')
    const run = spawnSync(process.execPath, [${JSON.stringify(bin)}, 'check', '--changed', '--stdin', '--json'], { input: 'records/telescope.md\\n', encoding: 'utf8' })
    process.stdout.write(run.stdout)
  `], { cwd: w.dir, encoding: 'utf8' })
  const viaHarness = result(harness)

  for (const report of [viaShell, viaHook, viaHarness]) {
    assert.equal(report.verdict, 'findings')
    assert.ok(report.findings.some((f) => f.code === 'knowledge-constraint-unmapped-edge'))
  }
  assert.deepEqual(viaShell.findings, viaHarness.findings)
})

test('graph --validate writes nothing, passes a valid unsynced edit, and fails only on errors', t => {
  const w = workspace(t)
  const built = cli(w.dir, ['graph'])
  assert.equal(built.status, 0, built.stderr)
  const forecast = path.join(w.dir, 'records/forecast.md')
  fs.writeFileSync(forecast, fs.readFileSync(forecast, 'utf8').replace('title: "Replacement cap forecast"', 'title: "Replacement cap forecast, revised"'))
  const before = fileState(w.dir)
  assert.notEqual(cli(w.dir, ['graph', '--check']).status, 0, 'the committed artifact is stale')
  const valid = cli(w.dir, ['graph', '--validate'])
  assert.equal(valid.status, 0, valid.stderr)
  assert.match(valid.stdout, /validated, not written/)
  assert.equal(fileState(w.dir), before)

  fs.writeFileSync(forecast, fs.readFileSync(forecast, 'utf8').replace('status: "active"', 'status: "active"\n  relations:\n    depends_on:\n      - "loan:nowhere"'))
  const broken = cli(w.dir, ['graph', '--validate'])
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /loan:nowhere/)
  assert.equal(cli(w.dir, ['graph', '--validate', '--check']).status, 2)
})

test('a boundary policy that is present but unreadable is an error, never "not configured"', t => {
  const w = workspace(t)
  const policy = path.join(w.dir, 'boundary-policy.v1.json')
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(w.temporary, 'nowhere.json'), policy)
    const dangling = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/forecast.md\n' }))
    assert.equal(dangling.checks.boundary, 'invalid', 'a dangling symlink is present, not absent')
    fs.rmSync(policy)
  }
  fs.writeFileSync(policy, '{ broken')
  const run = cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/forecast.md\n' })
  assert.equal(run.status, 1, run.stdout)
  const report = result(run)
  assert.equal(report.checks.boundary, 'invalid')
  assert.ok(report.findings.some((f) => f.code === 'boundary-policy-invalid' && f.path === 'boundary-policy.v1.json'), 'shown even when the policy is not in the changed set')
})

test('errors caused by the changed file are shown: duplicate ids, a re-bound plan and names with spaces', t => {
  const w = workspace(t)
  bindConstraints(w.dir)
  git(w.dir, ['add', '-A'])
  git(w.dir, ['commit', '-qm', 'constraints'])

  // A new record that duplicates an existing id names both files.
  const copy = path.join(w.dir, 'records/copy.md')
  fs.copyFileSync(path.join(w.dir, 'records/forecast.md'), copy)
  const duplicate = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/copy.md\n' }))
  assert.ok(duplicate.findings.some((f) => f.code === 'graph-invalid' && /duplicate kg\.id/.test(f.message)), JSON.stringify(duplicate))
  assert.doesNotMatch(JSON.stringify(duplicate.findings), /forecast\.md/, 'the unchanged counterpart is never named')
  fs.rmSync(copy)

  // Editing only the plan makes the constraints stale; the plan edit is the cause.
  const plan = path.join(w.dir, 'knowledge-plan.json')
  fs.writeFileSync(plan, `${fs.readFileSync(plan, 'utf8').trimEnd()}\n\n`)
  const stale = cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'knowledge-plan.json\n' })
  assert.equal(stale.status, 1)
  assert.ok(result(stale).findings.some((f) => f.code === 'knowledge-constraints-stale'), stale.stdout)
  git(w.dir, ['checkout', '--', 'knowledge-plan.json'])

  // A file name with a leading space is read exactly, not trimmed.
  const spaced = path.join(w.dir, 'records', ' spaced.md')
  fs.copyFileSync(path.join(w.dir, 'records/forecast.md'), spaced)
  const named = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/ spaced.md\n' }))
  assert.ok(named.findings.some((f) => f.code === 'graph-invalid' && /duplicate kg\.id/.test(f.message)), JSON.stringify(named))
  fs.rmSync(spaced)

  // Counted-only findings still name their codes, never their files.
  breakTelescope(w.dir)
  const hidden = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/forecast.md\n' }))
  assert.ok(hidden.omitted.codes.includes('knowledge-constraint-unmapped-edge'), JSON.stringify(hidden.omitted))

  // A padded line that names no file falls back to the trimmed name.
  const padded = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: '  records/telescope.md  \n' }))
  assert.ok(padded.findings.some((f) => f.code === 'knowledge-constraint-unmapped-edge'), JSON.stringify(padded))
})

test('an error caused by editing a sidecar is shown when the sidecar is the changed file', t => {
  const w = workspace(t)
  fs.writeFileSync(path.join(w.dir, 'records/manual.pdf'), '%PDF-1.4\n%invented fixture\n')
  const enrolled = cli(w.dir, ['enroll', 'documents'])
  assert.equal(enrolled.status, 0, enrolled.stdout + enrolled.stderr)
  git(w.dir, ['add', '-A'])
  git(w.dir, ['commit', '-qm', 'document'])
  const sidecar = path.join(w.dir, 'records/manual.pdf.kg.json')
  fs.writeFileSync(sidecar, JSON.stringify({ ...JSON.parse(fs.readFileSync(sidecar, 'utf8')), unexpected: true }, null, 2))
  const run = cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/manual.pdf.kg.json\n' })
  assert.equal(run.status, 1, run.stdout)
  const report = result(run)
  assert.ok(report.findings.some((f) => f.code === 'graph-invalid' && /unknown property/.test(f.message)), JSON.stringify(report))
  assert.equal(result(cli(w.dir, ['check', '--changed', '--json'])).findings.some((f) => f.code === 'graph-invalid'), true, 'also when the changed set is derived')
})

test('a cycle is one finding however many records it spans, a FIFO input is bounded, and an in-repo symlink is in the project', { skip: process.platform === 'win32' }, t => {
  const w = workspace(t)
  const forecast = path.join(w.dir, 'records/forecast.md')
  const inspection = path.join(w.dir, 'records/inspection.md')
  // forecast depends on inspection, and inspection (which already has relations) on forecast.
  fs.writeFileSync(forecast, fs.readFileSync(forecast, 'utf8').replace('status: "active"', 'status: "active"\n  relations:\n    depends_on:\n      - "loan:inspection"'))
  fs.writeFileSync(inspection, fs.readFileSync(inspection, 'utf8').replace('  relations:\n', '  relations:\n    depends_on:\n      - "loan:repair-forecast"\n'))
  const cycle = result(cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/forecast.md\n' }))
  assert.equal(cycle.findings.filter((f) => f.code === 'relation-cycle').length, 1, JSON.stringify(cycle))
  assert.equal(cycle.omitted.codes.includes('relation-cycle'), false, 'the shown cycle is not also counted as hidden')
  assert.doesNotMatch(JSON.stringify(cycle.findings), /loan:inspection/, 'an unchanged member record is never named')

  const fifo = path.join(w.temporary, 'paths.fifo')
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0)
  const writer = spawnSync('/bin/sh', ['-c', `(head -c 1100000 /dev/zero | tr '\\0' 'a' > "${fifo}") & "${process.execPath}" "${bin}" check --changed --json --paths-from "${fifo}"; wait`], { cwd: w.dir, encoding: 'utf8' })
  const refused = JSON.parse(writer.stdout)
  assert.equal(refused.verdict, 'refused')
  assert.match(refused.refusal, /exceed/)

  fs.symlinkSync('/etc/hostname', path.join(w.dir, 'records/link'))
  const linked = cli(w.dir, ['check', '--changed', '--json', '--stdin'], { input: 'records/link\n' })
  assert.notEqual(linked.status, 2, linked.stdout)
})
