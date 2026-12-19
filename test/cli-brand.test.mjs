import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeSampleProject } from './helpers/sample-project.mjs'

import {
  DEFAULT_BRAND,
  commandMap,
  buildHelpText,
  buildCommandHelpText,
  buildVersionText,
  runCli,
} from '../src/cli/run.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version

const DEFAULT_HELP_TEXT = `MNSTRY Atelier

Usage:
  atelier <command> [args]
  mnstry-atelier <command> [args]   # supported npm alias
  mnstry atelier <command> [args]   # compatibility

Core commands:
  init                            Create a blank-slate project from a template.
  adopt                           Add Atelier to an existing repo/workspace.
  workspace status|discover|orient Inspect working context, possibilities and gaps.
  workspace verify|recover|review Check evidence, recovery and reported use.
  workspace retrospective         Review change and practice privately.
  setup --yes                     Repair ignored local machine state.
  graph [--check]                 Build or check the knowledge graph.
  graphmark check [--json]        Verify GraphMark records: contract, edition and audience.
  knowledge check|context|evaluate Check an ontology plan and select bounded evidence.
  knowledge dashboard|session     Inspect guided work and retain private drafts.
  knowledge semantic OPERATION    Record a host-run semantic extraction for review.
  enroll documents                Write private sidecars for documents missing one.
  project [--check]               Build or check the workspace projection.
  build [--check]                 Build or check a realm portal.
  dev                             Run the local Atelier sidecar.
  readiness [--check]             Build or check readiness.
  readiness protocols             List bundled MNSTRY readiness protocols.
  readiness journey               Show the MNSTRY tenant-readiness journey.
  readiness run PROTOCOL_ID       Run a claim-first readiness protocol.
  readiness packet                Generate an ignored tenant-readiness draft.
  readiness export --dry-run      Preview readiness export blockers.
  generated check                 Run terminal generated-artifact freshness.
  context flow ...                Resolve session-bound harness context.
  export --dry-run FILE           Validate atelier-export@v1 dry-run artifact.
  support bundle --dry-run        Preview a no-send support bundle.
  feedback --message TEXT         Write a local, never-sent feedback report.
  contribute                      Explore voluntary ways to help, offline.
  announcements list              List and verify MNSTRY announcements.
  sync enroll                     Explicitly enroll one repository for supervision.
  sync status                     Fully observe the enrolled repository.
  sync reconcile                  Fetch and perform only proven fast-forwards.
  sync plan                       Prepare one bounded, reviewable commit plan.
  sync commit                     Execute an exactly confirmed commit plan.
  sync run --once                 Run one full-state supervisor cycle.
  obsidian status|open|apply      Maintain and open Obsidian views of the corpus; apply edits made in them.
  egress check                    Check extracted Atelier paths for forbidden egress.
  check --changed                 Edit-time feedback for changed files; writes nothing, offline.
  boundary check                  Enforce private/shared repo placement rules.
  boundary audit                  Report content-rule matches tree-wide without blocking.
  boundary install-hooks          Install staged/private-domain Git guards.
  promote                         Record a git.promote disclosure event.
  upgrade plan --save             Save an exact local candidate plan.
  upgrade explain --plan          Explain saved changes and consent without writes.
  upgrade apply --plan --confirm   Apply the selected plan through commit hooks.
  upgrade status|recover          Inspect receipts or preview recovery.
  upgrade closure --npm-root      Plan a consumer dependency-closure check; reads only, proves nothing.
  upgrade --dry-run               Plan a legacy package/template upgrade.
  upgrade --apply                 Apply a branch-based reviewable upgrade.
  lock check|write                Verify or create atelier.lock.json.
  lock provenance                Inspect actual installed package identity.
  review run|history|handoff       Evidence-bound local human review.
  review export|inspect|packs      Preview inspection bundles and pack lifecycle.
  coauthor start|read|event|recover Save and resume private authoring drafts.
  architecture catalog|entry|resolve Inspect responsibility names and consumer bindings.
  trackable preview|execute|view     Follow adopted definitions and occurrence evidence.
  practice plan|apply|status|context Adopt scoped instruction guidance and inspect use.
  instructions status|sync|remove|audit|observe|candidates|baseline Manage tooling block & governed instructions.
  skills audit|observe|candidates|sync Audit and manage local skill projections.
  capability seal|plan|apply|status Publish local capability bundles and govern adoption.
  harness                         Govern knowledge and build workflows.
  inquiry append|handoff|status|graph Run the local Discovery and Research Harness workflow.
  learn capture|propose|decide|activate|withdraw Manage scoped lessons and their evidence.
  ingest plan|run|status|query     Preserve selected sources and search bounded evidence.
  config check                    Validate project config.
  extension init                 Scaffold a custom database extension.
  extension validate             Check extension source and release digests.
  extension seal                 Seal reviewed extension edits.
  extension bundle               Export a sealed host-registration bundle.
  extension-pack validate         Validate declared extension packs.
  extension-pack list             List declared extension packs.
  distribution check              Check a distribution for MNSTRY attribution.
  disclosure check                Scan tracked or staged content for disclosure risks.

Attestation commands:
  attestation hash FILE           Print the canonical payload hash of a payload.
  attestation sign FILE           Sign an unsigned attestation with a signing key file.
  attestation verify FILE         Verify an attestation against a public key file.
  attestation keygen --key-id ID  Generate a signing key pair.

Commands whose usage names --project accept --project=PATH or --project PATH.
The project resolver also accepts --project-config=PATH and
MNSTRY_ATELIER_PROJECT_CONFIG=PATH; each command's own help is authoritative.
Project-aware commands accept repeated --repo-path NAME=PATH or
--repo-path=NAME=PATH. Overrides change location, never declared read authority.
Run config check --explain for path-free resolution sources.
Machine-local repo paths belong in
.atelier-local/, atelier.local.json, or atelier.workspace.local.json.`

const LOOMWORKS = Object.freeze({ command: 'loomworks', displayName: 'Loomworks Studio', version: '1.4.0' })

test('default-brand help text is byte-identical to the pinned banner', () => {
  assert.equal(buildHelpText(DEFAULT_BRAND, VERSION), DEFAULT_HELP_TEXT)
})

test('default-brand version text is the bare package version', () => {
  assert.equal(buildVersionText(DEFAULT_BRAND, VERSION), VERSION)
})

test('command map exposes the dispatch table for introspection', () => {
  assert.equal(commandMap instanceof Map, true)
  assert.deepEqual(commandMap.get('init'), ['src/commands/init.mjs'])
  assert.deepEqual(commandMap.get('sync'), ['src/commands/sync.mjs'])
  assert.deepEqual(commandMap.get('coauthor'), ['src/commands/coauthor.mjs'])
  assert.deepEqual(commandMap.get('capability'), ['src/commands/capability.mjs'])
  assert.deepEqual(commandMap.get('learn'), ['src/commands/learn.mjs'])
  assert.deepEqual(commandMap.get('ingest'), ['src/commands/ingest.mjs'])
  assert.deepEqual(commandMap.get('enroll'), ['src/commands/enroll.mjs'])
  assert.deepEqual(commandMap.get('knowledge'), ['src/commands/knowledge.mjs'])
  assert.deepEqual(commandMap.get('graphmark'), ['src/commands/graphmark.mjs'])
  assert.deepEqual(commandMap.get('check'), ['src/commands/check.mjs'])
  assert.deepEqual(commandMap.get('instructions'), ['src/commands/instructions.mjs'])
  assert.deepEqual(commandMap.get('workspace'), ['src/commands/workspace.mjs'])
  assert.deepEqual(commandMap.get('contribute'), ['src/commands/contribute.mjs'])
  assert.equal(commandMap.size, 77)
  assert.deepEqual(commandMap.get('extension'), ['src/commands/extension.mjs'])
  assert.deepEqual(commandMap.get('extension:init'), ['src/commands/extension.mjs', 'init'])
  assert.deepEqual(commandMap.get('extension:bundle'), ['src/commands/extension.mjs', 'bundle'])
})

test('command map dispatches the white-label commands to their own modules', () => {
  assert.deepEqual(commandMap.get('extension-pack'), ['src/commands/extension-pack.mjs'])
  assert.deepEqual(commandMap.get('extension-pack:validate'), ['src/commands/extension-pack.mjs', 'validate'])
  assert.deepEqual(commandMap.get('extension-pack:list'), ['src/commands/extension-pack.mjs', 'list'])
  assert.deepEqual(commandMap.get('distribution'), ['src/commands/distribution.mjs'])
  assert.deepEqual(commandMap.get('distribution:check'), ['src/commands/distribution.mjs', 'check'])
  assert.deepEqual(commandMap.get('disclosure'), ['src/commands/disclosure.mjs'])
  assert.deepEqual(commandMap.get('disclosure:check'), ['src/commands/disclosure.mjs', 'check'])
  assert.deepEqual(commandMap.get('attestation'), ['src/commands/attestation.mjs'])
  // manifest keeps its historical config.mjs target.
  assert.deepEqual(commandMap.get('manifest'), ['src/commands/config.mjs'])
})

test('branded help leads with the wrapper name then required attribution and drops alias lines', () => {
  const help = buildHelpText(LOOMWORKS, VERSION)
  const lines = help.split('\n')
  assert.equal(lines[0], 'Loomworks Studio')
  assert.equal(lines[1], `powered by MNSTRY Atelier ${VERSION}`)
  assert.match(help, /^ {2}loomworks <command> \[args\]$/m)
  assert.doesNotMatch(help, /mnstry-atelier <command>/)
  assert.doesNotMatch(help, /supported npm alias/)
  assert.doesNotMatch(help, /# compatibility/)
  assert.match(help, /bundled MNSTRY readiness protocols/)
})

test('branded version text carries derived MNSTRY attribution', () => {
  const text = buildVersionText(LOOMWORKS, VERSION)
  assert.match(text, /powered by MNSTRY Atelier/)
  assert.match(text, /^Loomworks Studio 1\.4\.0/)
  assert.match(text, new RegExp(`powered by MNSTRY Atelier ${VERSION.replace(/[.+]/g, '\\$&')}$`))
  const noVersion = buildVersionText({ ...LOOMWORKS, version: null }, VERSION)
  assert.equal(noVersion, `Loomworks Studio ${VERSION} — powered by MNSTRY Atelier ${VERSION}`)
})

test('branded command help substitutes the wrapper command name', () => {
  assert.match(buildCommandHelpText('init', LOOMWORKS), /^Usage: loomworks init/)
  assert.match(buildCommandHelpText('graph', LOOMWORKS), /^Usage: loomworks graph/)
  const fallback = buildCommandHelpText('promote', LOOMWORKS)
  assert.match(fallback, /^Usage: loomworks promote \[args\]/)
  assert.match(fallback, /Run loomworks --help for the command list\./)
  assert.match(buildCommandHelpText('init', DEFAULT_BRAND), /^Usage: atelier init/)
  assert.match(buildCommandHelpText('dev', LOOMWORKS), /^Usage: loomworks dev /)
  assert.match(buildCommandHelpText('dev', LOOMWORKS), /run loomworks graph, then loomworks build/)
})

test('invalid brands are rejected before any dispatch', async () => {
  await assert.rejects(() => runCli({ argv: ['--help'], brand: { command: 'Bad Name', displayName: 'X' } }))
  await assert.rejects(() => runCli({ argv: ['--help'], brand: { command: 'ok', displayName: '' } }))
})

// N9: control characters in displayName enable ANSI/terminal injection
// (forged banners, cursor games), so validateBrand rejects C0, DEL, and ESC
// outright — and the error message never echoes the offending value.
test('brands with control characters in displayName are rejected', async () => {
  const hostile = [
    'Evil\u001b[2J\u001b[HStudio', // ESC: clears the screen, forges a banner
    'Line\nBreak',
    'Null\u0000Byte',
    'Del\u007fete',
    'Bell\u0007',
  ]
  for (const displayName of hostile) {
    await assert.rejects(
      () => runCli({ argv: ['--help'], brand: { command: 'ok', displayName } }),
      (error) => /control characters/.test(error.message) && !error.message.includes(displayName),
      `displayName ${JSON.stringify(displayName)} must be rejected without being echoed`,
    )
  }
  // Ordinary punctuation and non-ASCII display names stay accepted.
  const out = []
  const code = await runCli({
    argv: ['--version'],
    brand: { command: 'ok', displayName: 'Ateliér — Straße & Co.', version: '1.0.0' },
    stdout: (line) => out.push(line),
  })
  assert.equal(code, 0)
  assert.match(out[0], /^Ateliér — Straße & Co\. 1\.0\.0/)
})

test('runCli renders branded help through injected writers without spawning', async () => {
  const out = []
  const err = []
  const code = await runCli({
    argv: ['--help'],
    brand: LOOMWORKS,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  })
  assert.equal(code, 0)
  assert.equal(err.length, 0)
  assert.equal(out.length, 1)
  assert.match(out[0], /^Loomworks Studio\npowered by MNSTRY Atelier /)
})

test('runCli reports unknown commands with the wrapper display name', async () => {
  const out = []
  const err = []
  const code = await runCli({
    argv: ['definitely-not-a-command'],
    brand: LOOMWORKS,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  })
  assert.equal(code, 1)
  assert.deepEqual(err, ['Unknown Loomworks Studio command: definitely-not-a-command'])
  assert.match(out[0], /^Loomworks Studio/)
})

test('runCli returns nonzero when a dispatched subprocess is interrupted by a signal', async () => {
  const sigtermCode = await runCli({
    argv: ['egress', 'check'],
    spawn: () => ({ status: null, signal: 'SIGTERM' }),
  })
  const expectedSigterm = typeof os.constants.signals?.SIGTERM === 'number' ? 128 + os.constants.signals.SIGTERM : 1
  assert.equal(sigtermCode, expectedSigterm)
  assert.notEqual(sigtermCode, 0)

  const unknownSignalCode = await runCli({
    argv: ['egress', 'check'],
    spawn: () => ({ status: null, signal: 'SIG_UNKNOWN_CUSTOM' }),
  })
  assert.equal(unknownSignalCode, 1)

  const nullStatusCode = await runCli({
    argv: ['egress', 'check'],
    spawn: () => ({ status: null, signal: null }),
  })
  assert.equal(nullStatusCode, 1)
})

// The tests below dispatch through bin/atelier.mjs, so they prove the
// commandMap entry, the normalizeArgs splice, and the spawned module agree —
// the unit tests above only exercise the builders.
const BIN = path.join(ROOT, 'bin', 'atelier.mjs')
const PACK_FIXTURES = path.join(ROOT, 'fixtures', 'atelier-extension-pack')

function runBin(args, { cwd = ROOT, env = process.env } = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8' })
}

// Regression: dev straight after init printed Node's raw
// "[ENOENT] ENOENT: no such file or directory, lstat '<absolute path>'" with
// no next step, and after graph alone a redacted internal error.
test('dev before build names graph and build as the next step, with no path or stack', (t) => {
  const sample = makeSampleProject(t)
  const { ATELIER_DEBUG, ...env } = process.env
  const tmp = [os.tmpdir(), fs.realpathSync(os.tmpdir())]
  const expectRefusal = (label, message) => {
    const result = runBin(['dev', '--project', sample.config], { cwd: sample.dir, env })
    assert.equal(result.status, 2, `${label}: ${result.stderr}`)
    assert.equal(result.stderr, [
      `[projection-output-missing] ${message}; this project has not been built yet`,
      'Next: Run atelier graph, then atelier build, with the same --project path, then retry.',
      '',
    ].join('\n'), label)
    assert.doesNotMatch(result.stderr, /ENOENT|internal-error|\n\s+at /, label)
    for (const dir of tmp) assert.equal(result.stderr.includes(dir), false, `${label}: absolute path printed`)
    assert.doesNotMatch(result.stdout, /listening on/, label)
  }

  expectRefusal('fresh', 'projection output folder atelier-output does not exist')
  assert.equal(runBin(['graph', '--project', sample.config], { cwd: sample.dir, env }).status, 0)
  expectRefusal('graph only', 'projection output folder atelier-output has no atelier.manifest.json')
  assert.equal(runBin(['build', '--project', sample.config], { cwd: sample.dir, env }).status, 0)
  const built = runBin(['dev', '--project', sample.config, '--smoke'], { cwd: sample.dir, env })
  assert.equal(built.status, 0, built.stderr)

  // An output folder outside the project config's directory is not named.
  const config = JSON.parse(fs.readFileSync(sample.config, 'utf8'))
  config.projection.outputRoot = `../${path.basename(sample.dir)}-elsewhere`
  fs.writeFileSync(sample.config, `${JSON.stringify(config, null, 2)}\n`)
  expectRefusal('outside', 'the projection output folder does not exist')
})

// Regression: any error with a string code was printed verbatim, so Node's
// own errors reached the terminal with the absolute path in their message.
test('only typed codes print verbatim; Node errors are redacted to code and system call', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-codes-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const executor = path.join(ROOT, 'src', 'cli', 'execute-command.mjs')
  const { ATELIER_DEBUG, ...env } = process.env
  const redacted = (detail) => [
    `[internal-error] command failed without a safe diagnostic${detail}`,
    'Next: rerun with ATELIER_DEBUG=1 to inspect the stack locally.',
    '',
  ].join('\n')
  for (const [name, body, status, stderr] of [
    ['system.mjs', "import fs from 'node:fs'\nfs.lstatSync(new URL('./missing-leaf', import.meta.url))\n", 1, redacted(' (ENOENT from lstat)')],
    ['internal.mjs', 'Buffer.alloc(-1)\n', 1, redacted(' (ERR_OUT_OF_RANGE)')],
    ['dotted.mjs', "throw Object.assign(new Error('detail'), { code: 'signature.invalid' })\n", 1, redacted('')],
    ['typed.mjs', "throw Object.assign(new Error('the widget is missing'), { code: 'widget-missing', hint: 'Add a widget.' })\n", 2,
      '[widget-missing] the widget is missing\nNext: Add a widget.\n'],
  ]) {
    const script = path.join(dir, name)
    fs.writeFileSync(script, body)
    const result = spawnSync(process.execPath, [executor, script], { env, encoding: 'utf8' })
    assert.equal(result.status, status, `${name}: ${result.stderr}`)
    assert.equal(result.stderr, stderr, name)
  }

  const debug = spawnSync(process.execPath, [executor, path.join(dir, 'system.mjs')], {
    env: { ...env, ATELIER_DEBUG: '1' },
    encoding: 'utf8',
  })
  assert.equal(debug.status, 1)
  assert.match(debug.stderr, /ENOENT.*missing-leaf/)
})

test('expected project failures are typed, actionable, and stack-free by default', (t) => {
  const sample = makeSampleProject(t)
  const missingArtifact = runBin(['project', '--project', sample.config], { cwd: sample.dir })
  assert.equal(missingArtifact.status, 2)
  assert.match(missingArtifact.stderr, /^\[artifact-missing\]/m)
  assert.match(missingArtifact.stderr, /Next: Run atelier graph/)
  assert.doesNotMatch(missingArtifact.stderr, /\n\s+at /)

  fs.writeFileSync(sample.config, '{ malformed\n')
  const malformed = runBin(['graph', '--project', sample.config], { cwd: sample.dir })
  assert.equal(malformed.status, 2)
  assert.match(malformed.stderr, /^\[project-config-json-invalid\]/m)
  assert.match(malformed.stderr, /Next: Repair the JSON syntax/)
  assert.doesNotMatch(malformed.stderr, /\n\s+at /)

  const debug = runBin(['graph', '--project', sample.config], {
    cwd: sample.dir,
    env: { ...process.env, ATELIER_DEBUG: '1' },
  })
  assert.equal(debug.status, 2)
  assert.match(debug.stderr, /AtelierDiagnosticError/)
  assert.match(debug.stderr, /\n\s+at /)
})

test('a failure without a typed code stays redacted unless ATELIER_DEBUG is set', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-untyped-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const script = path.join(dir, 'throws.mjs')
  fs.writeFileSync(script, "throw new Error('untyped detail that must not reach the terminal')\n")
  const executor = path.join(ROOT, 'src', 'cli', 'execute-command.mjs')
  const { ATELIER_DEBUG, ...env } = process.env

  const redacted = spawnSync(process.execPath, [executor, script], { env, encoding: 'utf8' })
  assert.equal(redacted.status, 1)
  assert.equal(redacted.stderr, [
    '[internal-error] command failed without a safe diagnostic',
    'Next: rerun with ATELIER_DEBUG=1 to inspect the stack locally.',
    '',
  ].join('\n'))

  const debug = spawnSync(process.execPath, [executor, script], { env: { ...env, ATELIER_DEBUG: '1' }, encoding: 'utf8' })
  assert.equal(debug.status, 1)
  assert.match(debug.stderr, /untyped detail that must not reach the terminal/)
})

test('extension-pack validate dispatches to the extension-pack module', (t) => {
  const sample = makeSampleProject(t)
  fs.mkdirSync(path.join(sample.dir, 'packs', 'protocols'), { recursive: true })
  fs.copyFileSync(
    path.join(PACK_FIXTURES, 'valid', 'sample-pack.v1.json'),
    path.join(sample.dir, 'packs', 'sample.readiness.v1.json'),
  )
  fs.copyFileSync(
    path.join(PACK_FIXTURES, 'valid', 'protocols', 'contract-gate.v1.json'),
    path.join(sample.dir, 'packs', 'protocols', 'contract-gate.v1.json'),
  )
  const config = JSON.parse(fs.readFileSync(sample.config, 'utf8'))
  config.ext = {
    'mnstry.atelier': {
      extensionPacks: [
        { id: 'sample.readiness', version: 'v1', path: 'packs/sample.readiness.v1.json', enabled: true },
      ],
    },
  }
  fs.writeFileSync(sample.config, `${JSON.stringify(config, null, 2)}\n`)

  const result = runBin(['extension-pack', 'validate', '--project', sample.config])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^sample\.readiness ok \(v1, 1 protocol, unlocked\)$/m)
})

test('distribution --help renders the command help without dispatching', () => {
  const result = runBin(['distribution', '--help'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^Usage: atelier distribution check \[--target DIR\] \[--pack DIR\]/)
  assert.match(result.stdout, /TRADEMARKS\.md/)
})

// The attestation module prints its own usage and exits 0 for a bare
// invocation; only an unrecognized subcommand is a usage error (exit 2).
test('attestation with no subcommand prints usage through the CLI', () => {
  const result = runBin(['attestation'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^Usage: atelier attestation <subcommand>/)
  assert.match(result.stdout, /signing key file/)
  assert.doesNotMatch(result.stdout, /secret/i)
  assert.equal(runBin(['attestation', 'frobnicate']).status, 2)
})

test('the default help lists the white-label commands and the attestation stanza', () => {
  const help = runBin(['--help']).stdout
  assert.match(help, /^ {2}extension-pack validate {9}Validate declared extension packs\.$/m)
  assert.match(help, /^ {2}extension-pack list {13}List declared extension packs\.$/m)
  assert.match(help, /^ {2}distribution check {14}Check a distribution for MNSTRY attribution\.$/m)
  assert.match(help, /^ {2}disclosure check {16}Scan tracked or staged content for disclosure risks\.$/m)
  assert.match(help, /^Attestation commands:$/m)
  assert.match(help, /^ {2}attestation keygen --key-id ID {2}Generate a signing key pair\.$/m)
})

test('init command help lists the distribution template and the rejection rule', () => {
  const result = runBin(['init', '--help'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /--template private-domain\|shared-project\|sample-workspace\|distribution/)
  assert.match(result.stdout, /An unrecognized --template exits 1 and writes nothing/)
})

test('dev and server help name the port flag, the PORT variable, --review, and --knowledge', () => {
  for (const command of ['dev', 'server']) {
    const result = runBin([command, '--help'])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, new RegExp(`^Usage: atelier ${command} \\[--project \\./atelier\\.project\\.json\\] \\[--port=PORT\\] \\[--review\\] \\[--knowledge\\]$`, 'm'))
    assert.match(result.stdout, /--port=PORT, else the PORT environment variable, else 8137/)
    assert.match(result.stdout, /--review also serves the local review workspace/)
    assert.match(result.stdout, /--knowledge adds guided knowledge dashboards/)
    assert.match(result.stdout, /run atelier graph, then atelier build/)
  }
})

test('runCli default-brand help and version match the pinned defaults', async () => {
  const out = []
  const helpCode = await runCli({ argv: [], stdout: (line) => out.push(line) })
  assert.equal(helpCode, 0)
  assert.equal(out[0], DEFAULT_HELP_TEXT)
  const versionOut = []
  const versionCode = await runCli({ argv: ['--version'], stdout: (line) => versionOut.push(line) })
  assert.equal(versionCode, 0)
  assert.deepEqual(versionOut, [VERSION])
})

// Regression: the responsibility commands caught their own errors and printed
// Node's messages verbatim, bypassing the typed-code rule above.
test('responsibility commands never print absolute paths, git commands or stdin excerpts', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-leak-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { ATELIER_DEBUG, GIT_EDITOR, ...env } = process.env
  const spellings = [dir, dir.replace(/^\/private/, ''), os.tmpdir()]
  for (const [stdin, args] of [
    ['', ['capability', 'plan', '--adoption', path.join(dir, 'nope', 'secret-name.json')]],
    ['', ['inquiry', 'validate', '--record', path.join(dir, 'secret-name.json')]],
    ['', ['harness', 'validate', '--record', path.join(dir, 'secret-name.json'), '--profile', 'inquiry']],
    ['{}', ['practice', 'status']],
    ['PRIVATE CLIENT NOTE: merger', ['trackable', 'preview']],
    ['PRIVATE-SECRET', ['architecture', 'resolve']],
    ['PRIVATE CLIENT NOTE', ['learn', 'list']],
    ['PRIVATE CLIENT NOTE', ['ingest', 'status']],
  ]) {
    const result = spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, input: stdin, encoding: 'utf8' })
    const output = result.stdout + result.stderr
    assert.notEqual(result.status, 0, args.join(' '))
    for (const spelling of spellings) assert.ok(!output.includes(spelling), `${args.join(' ')} printed a path: ${output}`)
    assert.ok(!/PRIVATE|secret-name|Command failed|git -C/.test(output), `${args.join(' ')} leaked: ${output}`)
  }
})

test('responsibility commands still print their own refusals, including schema paths and held locks', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-refusal-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { ATELIER_DEBUG, GIT_EDITOR, ...env } = process.env
  const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, input, encoding: 'utf8' })
  const invalid = run(['architecture', 'resolve'], JSON.stringify({ binding: { schema: 'not-a-binding' }, consumers: [] }))
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /^\{"ok":false,"error":"[^"]+"\}\n$/)
  assert.doesNotMatch(invalid.stderr, /internal-error/)
  const release = run(['trackable', 'release'], JSON.stringify({ definition: { schema: 'not-a-definition' } }))
  assert.equal(release.status, 1)
  assert.doesNotMatch(release.stderr, /internal-error/)
  assert.match(release.stderr, /"ok":false/)
})

test('the failure classifier keeps refusals, schema paths and lock reasons, and hides quoted host paths from any root', async () => {
  const { safeCommandMessage } = await import('../src/cli/command-failure.mjs')
  for (const message of ['invalid inquiry record: /data/0: must have required property', '/data: must NOT have additional properties'])
    assert.equal(safeCommandMessage(new Error(message)), message)
  const locked = Object.assign(new Error('EEXIST: private state is locked (release without owner: operation.lock); inspectPrivateLock and preserve ownership records before offline recovery'), { code: 'EEXIST' })
  assert.equal(safeCommandMessage(locked), locked.message)
  for (const message of [
    "adoption failed: EACCES: permission denied, rename '/workspaces/client-acme/.atelier-local/a' -> '/workspaces/client-acme/.claude/skills/a'",
    'could not read "/builds/project/notes.md"',
    "open 'D:\\shared\\notes.json'",
    'read /Volumes/shared/notes.json',
  ]) assert.equal(safeCommandMessage(new Error(message)), null, message)
  const system = Object.assign(new Error("ENOENT: no such file, lstat '/x/y'"), { code: 'ENOENT', errno: -2, syscall: 'lstat' })
  assert.equal(safeCommandMessage(system), null)
})

test('stdout commands keep their refusals on stdout', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-cli-stdout-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([{ schema: 'not-an-inquiry-record' }]))
  const { ATELIER_DEBUG, GIT_EDITOR, ...env } = process.env
  const result = spawnSync(process.execPath, [BIN, 'inquiry', 'inspect', '--history', 'history.json'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stdout, /^\{"ok":false,"error":"[^"]+"\}\n$/)
  assert.equal(result.stderr, '')
})
