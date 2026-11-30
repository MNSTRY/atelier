import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  BOUNDARY_POLICY_SCHEMA,
  checkBoundaryPolicy,
  createPromoteEvent,
  diffFileSections,
  installBoundaryHooks,
  resolveCurrentActor,
  runBoundaryCheckCommand,
  semanticFieldOnLine,
  semanticChangesInFile,
  stagedPathsForProject,
  validateBoundaryPolicy,
} from '../src/boundary/policy.mjs'
import { generatedFrontmatter } from '../src/graph/knowledge-graph.mjs'
import { commandProject, writeJson } from '../src/project/config.mjs'

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-boundary-'))
  const privateRepo = path.join(root, 'mnstry-private-author')
  const sharedRepo = path.join(root, 'mystery-example')
  fs.mkdirSync(privateRepo, { recursive: true })
  fs.mkdirSync(sharedRepo, { recursive: true })
  for (const repo of [privateRepo, sharedRepo]) {
    git(repo, ['init'])
    git(repo, ['config', 'user.email', 'author@example.invalid'])
    git(repo, ['config', 'user.name', 'Author'])
  }
  writeJson(path.join(root, 'atelier.project.json'), {
    schema: 'mnstry.atelier-project-config@v1',
    name: 'boundary-fixture',
    roots: { workspace: '.', repoOps: '.' },
    graph: {
      repoAccessPath: 'repo-access.v1.json',
      outputPath: 'atelier-output/knowledge.graph.json',
    },
    projection: {
      outputRoot: 'atelier-output',
      readinessPath: 'atelier-output/atelier-readiness.json',
    },
    boundaries: {
      policyPath: 'boundary-policy.v1.json',
      governanceLedgerPath: 'governance/repo-boundary-ledger.md',
      strictNewRepos: true,
    },
    repos: [
      { name: 'mnstry-private-author', path: 'mnstry-private-author', readBoundary: 'private' },
      { name: 'mystery-example', path: 'mystery-example', readBoundary: 'team' },
    ],
  })
  writeJson(path.join(root, 'repo-access.v1.json'), {
    schema: 'mnstry.atelier-repo-access@v1',
    defaultReadBoundary: 'team',
    repos: {
      'mnstry-private-author': { readBoundary: 'private' },
      'mystery-example': { readBoundary: 'team' },
    },
  })
  const policy = boundaryPolicy()
  writeJson(path.join(root, 'boundary-policy.v1.json'), policy)
  return { root, privateRepo, sharedRepo, policy, project: project(root) }
}

function project(root) {
  return commandProject({ argv: ['--project', path.join(root, 'atelier.project.json')], cwd: root, env: {} })
}

function boundaryPolicy(overrides = {}) {
  return {
    schema: BOUNDARY_POLICY_SCHEMA,
    mode: 'strict',
    actors: {
      author: {
        githubLogin: 'AUTHOR_GITHUB_LOGIN_PLACEHOLDER',
        gitEmails: ['author@example.invalid'],
        privateDomainRepo: 'mnstry-private-author',
      },
    },
    repos: {
      'mnstry-private-author': {
        kind: 'private_domain',
        ownerActor: 'author',
        readBoundary: 'private',
        allowedAudiences: ['private', 'sensitive', 'team', 'operator', 'staff', 'public'],
        forbiddenAudiences: [],
        autoCommit: 'guarded',
      },
      'mystery-example': {
        kind: 'shared',
        readBoundary: 'team',
        allowedAudiences: ['team', 'operator', 'staff', 'public'],
        forbiddenAudiences: ['private', 'sensitive'],
        autoCommit: 'guarded',
      },
    },
    promotion: {
      requiresGitPromote: true,
      recordsPath: 'governance/git-promote-events.jsonl',
    },
    forbiddenPaths: ['.mnstry-local/**', '.atelier-proposals/**', 'support-bundles/**', 'prompts/**', 'transcripts/**'],
    governanceLedgerPath: 'governance/repo-boundary-ledger.md',
    ...overrides,
  }
}

function writeDoc(repo, rel, id, audience, relations = '') {
  const abs = path.join(repo, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, `---
title: "${id}"
kg:
  id: "${id}"
  type: "document"
  status: "active"
  audience: "${audience}"
${relations}
---

# ${id}
`)
  return abs
}

test('boundary policy semantic validation catches missing project repo coverage', () => {
  const { project: cfg } = makeWorkspace()
  const policy = boundaryPolicy({ repos: { 'mnstry-private-author': boundaryPolicy().repos['mnstry-private-author'] } })
  assert.match(validateBoundaryPolicy(policy, cfg).join('\n'), /policy repos\.mystery-example must be declared/)
})

test('strict boundary blocks private and sensitive material in shared repos', () => {
  const { project: cfg, policy, sharedRepo } = makeWorkspace()
  writeDoc(sharedRepo, 'private.md', 'mystery-example:private', 'private')
  writeDoc(sharedRepo, 'sensitive.md', 'mystery-example:sensitive', 'sensitive')
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'private-audience-in-shared-repo' && item.path === 'private.md'))
  assert.ok(report.errors.some((item) => item.code === 'private-audience-in-shared-repo' && item.path === 'sensitive.md'))
})

test('strict boundary permits private material in the owner private domain repo', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'private.md', 'mnstry-private-author:private', 'private')
  writeDoc(privateRepo, 'sensitive.md', 'mnstry-private-author:sensitive', 'sensitive')
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.equal(report.ok, true, report.errors.map((item) => item.message).join('\n'))
})

test('legacy-warning mode reports placement problems without failing', () => {
  const { project: cfg, policy, sharedRepo } = makeWorkspace()
  policy.mode = 'legacy-warning'
  writeDoc(sharedRepo, 'private.md', 'mystery-example:private', 'private')
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.equal(report.ok, true)
  assert.ok(report.warnings.some((item) => item.code === 'private-audience-in-shared-repo'))
})

test('invalid policy remains blocking in legacy mode and does not suppress staged judging', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  policy.mode = 'legacy-warning'
  policy.contentRules = []
  fs.mkdirSync(path.join(privateRepo, '.atelier-local'), { recursive: true })
  fs.writeFileSync(path.join(privateRepo, '.atelier-local/session.json'), '{}\n')
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'boundary-policy-invalid'))
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged'))
})

test('staged guard blocks forbidden paths and semantic field changes without review marker', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', 'doc.md'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.mkdirSync(path.join(privateRepo, '.mnstry-local'), { recursive: true })
  fs.writeFileSync(path.join(privateRepo, '.mnstry-local/session.json'), '{}\n')
  fs.mkdirSync(path.join(privateRepo, '.atelier-local'), { recursive: true })
  fs.writeFileSync(path.join(privateRepo, '.atelier-local/workspace.json'), '{}\n')
  fs.writeFileSync(path.join(privateRepo, 'atelier.local.json'), '{}\n')
  let text = fs.readFileSync(path.join(privateRepo, 'doc.md'), 'utf8')
  text = text.replace('audience: "private"', 'audience: "team"')
  fs.writeFileSync(path.join(privateRepo, 'doc.md'), text)
  git(privateRepo, ['add', '.'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged' && item.path === '.atelier-local/workspace.json'))
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged' && item.path === 'atelier.local.json'))
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review'))
})

test('private domain actor mismatch fails closed in strict mode', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  policy.actors.other = {
    githubLogin: 'other',
    gitEmails: ['other@example.invalid'],
    privateDomainRepo: 'mnstry-private-author',
  }
  writeDoc(privateRepo, 'private.md', 'mnstry-private-author:private', 'private')
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'other' })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'private-domain-actor-mismatch'))
})

test('immutable clone history does not identify the current actor', () => {
  const { project: cfg, policy, privateRepo, sharedRepo } = makeWorkspace()
  for (const repo of [privateRepo, sharedRepo]) {
    fs.writeFileSync(path.join(repo, 'README.md'), '# Boundary fixture\n')
    git(repo, ['add', 'README.md'])
    git(repo, ['commit', '-m', 'seed actor identity'])
    git(repo, ['config', '--unset', 'user.email'])
    git(repo, ['config', '--unset', 'user.name'])
  }

  const resolved = resolveCurrentActor({ policy, project: cfg, env: {}, allowNetworkActorResolution: false })
  assert.equal(resolved.actorId, null)
  assert.equal(resolved.source, 'unverified')
})

test('private-to-shared supersession requires a git.promote record and passes after one exists', () => {
  const { root, project: cfg, policy, privateRepo, sharedRepo } = makeWorkspace()
  writeDoc(privateRepo, 'private.md', 'mnstry-private-author:source', 'private')
  writeDoc(
    sharedRepo,
    'summary.md',
    'mystery-example:summary',
    'team',
    `  relations:
    supersedes:
      - "mnstry-private-author:source"`,
  )
  let report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'git-promote-required'))

  const event = createPromoteEvent({
    project: cfg,
    policy,
    sourceRepo: 'mnstry-private-author',
    targetRepo: 'mystery-example',
    kgId: 'mnstry-private-author:source',
    targetKgId: 'mystery-example:summary',
    actor: 'author',
  })
  fs.mkdirSync(path.join(root, 'governance'), { recursive: true })
  fs.writeFileSync(path.join(root, 'governance/git-promote-events.jsonl'), `${JSON.stringify(event)}\n`)
  report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.equal(report.ok, true, report.errors.map((item) => item.message).join('\n'))
})

test('hook installer writes sidecar hook when user hook already exists', () => {
  const { project: cfg, privateRepo } = makeWorkspace()
  const hook = path.join(privateRepo, '.git/hooks/pre-commit')
  fs.writeFileSync(hook, '#!/usr/bin/env bash\necho custom\n')
  fs.chmodSync(hook, 0o755)
  const result = installBoundaryHooks({ project: cfg })
  assert.ok(result.skipped.some((item) => item.repo === 'mnstry-private-author' && item.hook === 'pre-commit'))
  assert.ok(fs.existsSync(`${hook}.mnstry-atelier-boundary`))
  assert.ok(result.installed.some((item) => item.repo === 'mystery-example'))
  const sharedHook = fs.readFileSync(path.join(path.dirname(privateRepo), 'mystery-example', '.git/hooks/pre-commit'), 'utf8')
  assert.match(sharedHook, /command -v atelier/)
  assert.match(sharedHook, /node_modules\/\.bin\/atelier/)
})

test('repo-local project config follows the active worktree instead of the installer checkout', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-hook-worktree-'))
  git(repo, ['init'])
  writeJson(path.join(repo, 'atelier.project.json'), {
    schema: 'mnstry.atelier-project-config@v1',
    roots: { workspace: '.', repoOps: '.' },
    boundaries: { policyPath: 'boundary-policy.v1.json' },
    repos: [{ name: 'site', path: '.', readBoundary: 'team' }],
  })
  const cfg = commandProject({ argv: ['--project', path.join(repo, 'atelier.project.json')], cwd: repo, env: {} })

  installBoundaryHooks({ project: cfg })
  const hook = fs.readFileSync(path.join(repo, '.git/hooks/pre-commit'), 'utf8')
  assert.match(hook, /git rev-parse --show-toplevel/)
  assert.match(hook, /\$ATELIER_HOOK_REPO_ROOT"\/'atelier\.project\.json'/)
  assert.doesNotMatch(hook, new RegExp(repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('hook installation resolves the real Git hook path from a linked worktree', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-linked-hook-'))
  const main = path.join(root, 'main')
  const linked = path.join(root, 'linked')
  fs.mkdirSync(main)
  git(main, ['init'])
  git(main, ['config', 'user.email', 'author@example.invalid'])
  git(main, ['config', 'user.name', 'Author'])
  writeJson(path.join(main, 'atelier.project.json'), {
    schema: 'mnstry.atelier-project-config@v1',
    roots: { workspace: '.', repoOps: '.' },
    boundaries: { policyPath: 'boundary-policy.v1.json' },
    repos: [{ name: 'site', path: '.', readBoundary: 'team' }],
  })
  git(main, ['add', '.'])
  git(main, ['commit', '-m', 'seed'])
  execFileSync('git', ['-C', main, 'worktree', 'add', '--quiet', '-b', 'linked-hook-test', linked])
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const cfg = commandProject({ argv: ['--project', path.join(linked, 'atelier.project.json')], cwd: linked, env: {} })
  installBoundaryHooks({ project: cfg })
  const gitPath = git(linked, ['rev-parse', '--git-path', 'hooks'])
  const hooksDir = path.isAbsolute(gitPath) ? gitPath : path.resolve(linked, gitPath)
  const hook = fs.readFileSync(path.join(hooksDir, 'pre-push'), 'utf8')
  assert.match(hook, /ATELIER_HOOK_REPO_ROOT="\$\(git rev-parse --show-toplevel\)"/)
  assert.doesNotMatch(hook, new RegExp(main.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('applying the kit fail-closed front-matter default does not need a review marker', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  const rel = 'notes/unlabelled.md'
  const abs = path.join(privateRepo, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, '# Unlabelled\n\nBody text.\n')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])

  const frontmatter = generatedFrontmatter({
    id: 'mnstry-private-author:notes-unlabelled',
    repoName: 'mnstry-private-author',
    rel,
    title: 'Unlabelled',
    summary: '',
    domain: 'notes',
    lifecycle: 'active',
    status: 'active',
    audience: '',
    surfaced: false,
    tags: ['notes'],
  })
  fs.writeFileSync(abs, `---\n${frontmatter}\n---\n\n# Unlabelled\n\nBody text.\n`)
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.deepEqual(
    report.findings.filter((item) => item.code === 'semantic-field-change-needs-review'),
    [],
  )
  assert.equal(report.ok, true, report.errors.map((item) => item.message).join('\n'))
})

test('a brand new file initialized to the fail-closed audience needs no marker', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'seed.md', 'mnstry-private-author:seed', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  writeDoc(privateRepo, 'fresh.md', 'mnstry-private-author:fresh', 'private')
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, true, report.errors.map((item) => item.message).join('\n'))
})

test('a brand new file introduced at a disclosing audience still needs a marker', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'seed.md', 'mnstry-private-author:seed', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  writeDoc(privateRepo, 'fresh.md', 'mnstry-private-author:fresh', 'public')
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, false)
  const found = report.errors.find((item) => item.code === 'semantic-field-change-needs-review')
  assert.equal(found.path, 'fresh.md')
  assert.match(found.message, /audience introduced as "public"/)
})

test('widening an existing audience without a marker still fails', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const abs = path.join(privateRepo, 'doc.md')
  fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace('audience: "private"', 'audience: "team"'))
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, false)
  const found = report.errors.find((item) => item.code === 'semantic-field-change-needs-review')
  assert.equal(found.path, 'doc.md')
  assert.match(found.message, /audience changed from "private" to "team"/)
})

test('removing an existing audience declaration still fails', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const abs = path.join(privateRepo, 'doc.md')
  fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace('  audience: "private"\n', ''))
  git(privateRepo, ['add', '.'])

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, false)
  assert.match(
    report.errors.find((item) => item.code === 'semantic-field-change-needs-review').message,
    /audience removed \(was "private"\)/,
  )
})

test('a review marker in the same file approves the change, in another file it does not', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  writeDoc(privateRepo, 'other.md', 'mnstry-private-author:other', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])

  const other = path.join(privateRepo, 'other.md')
  fs.appendFileSync(other, '\n<!-- Atelier-Boundary-Review: approved — reviewed by author -->\n')
  const doc = path.join(privateRepo, 'doc.md')
  fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8').replace('audience: "private"', 'audience: "team"'))
  git(privateRepo, ['add', '.'])

  let report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, false, 'a marker in a sibling file must not approve doc.md')
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'doc.md'))

  fs.appendFileSync(doc, '\n<!-- Atelier-Boundary-Review: approved — widened for the team handbook -->\n')
  git(privateRepo, ['add', '.'])
  report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.equal(report.ok, true, report.errors.map((item) => item.message).join('\n'))
})

test('semantic diff parsing reads sidecar JSON and ignores prose mentions', () => {
  const diff = [
    'diff --git a/asset.pdf.kg.json b/asset.pdf.kg.json',
    '--- a/asset.pdf.kg.json',
    '+++ b/asset.pdf.kg.json',
    '@@ -6 +6 @@',
    '-    "audience": "team",',
    '+    "audience": "public",',
    'diff --git a/notes.md b/notes.md',
    '--- a/notes.md',
    '+++ b/notes.md',
    '@@ -0,0 +1 @@',
    '+Our audience loved the launch',
  ].join('\n')
  const [sidecar, prose] = diffFileSections(diff)
  assert.equal(sidecar.path, 'asset.pdf.kg.json')
  assert.deepEqual(semanticChangesInFile(sidecar), ['audience changed from "team" to "public"'])
  assert.deepEqual(semanticChangesInFile(prose), [])
})


test('shared-only work does not require ownership of every declared private domain', () => {
  const { project: cfg, policy } = makeWorkspace()
  policy.actors.other = { githubLogin: 'other-login', gitEmails: ['other@example.invalid'], privateDomainRepo: 'other-private' }
  policy.repos['other-private'] = { ...policy.repos['mnstry-private-author'], ownerActor: 'other' }
  const shared = { ...cfg, repos: cfg.repos.filter((repo) => repo.name === 'mystery-example') }
  for (const actor of ['author', 'other']) {
    const report = checkBoundaryPolicy({ project: shared, policy, actor, allowNetworkActorResolution: false })
    assert.equal(report.ok, true, JSON.stringify(report.errors))
  }
  const privateReport = checkBoundaryPolicy({ project: cfg, policy, actor: 'other', allowNetworkActorResolution: false })
  assert.ok(privateReport.errors.some((item) => item.code === 'private-domain-actor-mismatch'))
})

test('platform attribution wins over previous commit metadata and refuses conflicting declarations', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  policy.actors.other = { githubLogin: 'other-login', gitEmails: ['other@example.invalid'], privateDomainRepo: 'mnstry-private-author' }
  git(privateRepo, ['commit', '--allow-empty', '-m', 'previous author'])
  const resolve = (env, actor = null) => resolveCurrentActor({ policy, project: cfg, env, actor, allowNetworkActorResolution: false })
  assert.equal(resolve({ GITHUB_ACTOR: 'other-login' }).actorId, 'other')
  assert.equal(resolve({}, 'unknown').actorId, null)
  assert.equal(resolve({ MNSTRY_ATELIER_ACTOR: 'other' }, 'author').reason, 'conflicting-explicit-actors')
  assert.equal(resolve({ GITHUB_ACTOR: 'other-login' }, 'author').actorId, 'author')
  assert.equal(resolve({ GITHUB_ACTOR: 'unknown-login' }).actorId, null)
  policy.actors.author.githubLogin = 'author-login'
  policy.actors.other.githubLogin = policy.actors.author.githubLogin
  assert.equal(resolve({ GITHUB_ACTOR: policy.actors.author.githubLogin }).reason, 'ambiguous-platform-actor')
  policy.actors.other.gitEmails = policy.actors.author.gitEmails
  assert.equal(resolve({}).reason, 'ambiguous-git-actor')
})

test('shared-only checks ignore ambient identities but still reject invalid explicit selectors', (t) => {
  const { project: cfg, policy } = makeWorkspace()
  const shared = { ...cfg, repos: cfg.repos.filter((repo) => repo.name === 'mystery-example') }
  const previous = process.env.GITHUB_ACTOR
  process.env.GITHUB_ACTOR = 'undeclared-contributor'
  t.after(() => { if (previous === undefined) delete process.env.GITHUB_ACTOR; else process.env.GITHUB_ACTOR = previous })
  for (const stagedOnly of [false, true]) {
    const result = checkBoundaryPolicy({ project: shared, policy, stagedOnly, forceActorErrors: true })
    assert.equal(result.ok, true, JSON.stringify(result.errors))
  }
  assert.equal(checkBoundaryPolicy({ project: shared, policy, actor: 'unknown' }).ok, false)
  policy.mode = 'legacy-warning'
  const privateReport = checkBoundaryPolicy({ project: cfg, policy, allowNetworkActorResolution: false })
  assert.equal(privateReport.ok, true)
  assert.ok(privateReport.warnings.some((item) => item.code === 'private-domain-actor-unverified' && item.message.includes('unknown-platform-actor')))
  assert.equal(checkBoundaryPolicy({ project: cfg, policy, forceActorErrors: true }).ok, false)
})

test('a declared GitHub login cannot be replaced by a matching local actor key', () => {
  const { project: cfg, policy } = makeWorkspace()
  policy.actors.author.githubLogin = 'actual-platform-login'
  const result = resolveCurrentActor({ project: cfg, policy, env: { GITHUB_ACTOR: 'author' }, allowNetworkActorResolution: false })
  assert.equal(result.actorId, null)
  assert.equal(result.reason, 'unknown-platform-actor')
})

test('prototype properties do not count as declared repositories or owners', () => {
  const { project: cfg, policy } = makeWorkspace()
  for (const name of ['constructor', 'toString', '__proto__']) {
    const project = { ...cfg, repos: [{ name, path: cfg.repos[0].path }] }
    assert.ok(validateBoundaryPolicy(policy, project).some((message) => message.includes('must be declared')))
    const invalidOwner = structuredClone(policy)
    invalidOwner.repos['mnstry-private-author'].ownerActor = name
    assert.ok(validateBoundaryPolicy(invalidOwner).some((message) => message.includes('is not declared')))
  }
})

test('shared-only boundary check never invokes the optional gh fallback', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX executable marker; identity scoping has portable coverage')
  const { root, project: cfg, policy } = makeWorkspace()
  policy.actors.author.gitEmails = ['unmapped@example.invalid']
  const bin = path.join(root, 'fake-bin')
  const marker = path.join(root, 'gh-invoked')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nprintf invoked > "$ATELIER_TEST_GH_MARKER"\nprintf outside-login\n')
  fs.chmodSync(path.join(bin, 'gh'), 0o755)
  const keys = ['PATH', 'GITHUB_ACTOR', 'MNSTRY_ATELIER_ACTOR', 'ATELIER_TEST_GH_MARKER']
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  t.after(() => { for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key] } })
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`
  process.env.ATELIER_TEST_GH_MARKER = marker
  delete process.env.GITHUB_ACTOR
  delete process.env.MNSTRY_ATELIER_ACTOR
  const shared = { ...cfg, repos: cfg.repos.filter((repo) => repo.name === 'mystery-example') }
  assert.equal(checkBoundaryPolicy({ project: shared, policy }).ok, true)
  assert.equal(fs.existsSync(marker), false)
})

test('a hand-set platform actor cannot resolve a placeholder login', () => {
  const { project: cfg, policy } = makeWorkspace()
  policy.actors.author.githubLogin = 'AUTHOR_GITHUB_LOGIN_PLACEHOLDER'
  const result = resolveCurrentActor({ project: cfg, policy,
    env: { GITHUB_ACTOR: 'AUTHOR_GITHUB_LOGIN_PLACEHOLDER' }, allowNetworkActorResolution: false })
  assert.equal(result.actorId, null)
  assert.equal(result.reason, 'unknown-platform-actor')
})

test('a removed review marker, or one in a file name, approves nothing', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  const marker = '\n<!-- Atelier-Boundary-Review: approved — an earlier change -->\n'
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  fs.appendFileSync(path.join(privateRepo, 'doc.md'), marker)
  const named = process.platform !== 'win32' ? 'notes/boundary-review: approved.md' : null
  if (named) writeDoc(privateRepo, named, 'mnstry-private-author:named', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])

  const doc = path.join(privateRepo, 'doc.md')
  fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8').replace('audience: "private"', 'audience: "team"').replace(marker, '\n'))
  if (named) {
    const file = path.join(privateRepo, named)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('audience: "private"', 'audience: "team"'))
  }
  git(privateRepo, ['add', '.'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  const flagged = report.errors.filter((item) => item.code === 'semantic-field-change-needs-review').map((item) => item.path).sort()
  assert.deepEqual(flagged, named ? ['doc.md', named] : ['doc.md'])
})

test('a staged forbidden path with a quoted name is still forbidden', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.mkdirSync(path.join(privateRepo, 'transcripts'))
  // Non-ASCII, so Git quotes the name unless it is listed NUL-separated; legal on every platform.
  fs.writeFileSync(path.join(privateRepo, 'transcripts', 'café notes.txt'), 'a session\n')
  git(privateRepo, ['add', '.'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.path === 'transcripts/café notes.txt'), JSON.stringify(report.errors))
})

test('a semantic field change in a document Git reads as binary is still reviewed', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.writeFileSync(path.join(privateRepo, '.git', 'info', 'attributes'), '*.md -diff\n')
  const doc = path.join(privateRepo, 'doc.md')
  fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8').replace('audience: "private"', 'audience: "team"'))
  git(privateRepo, ['add', '.'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'doc.md'), JSON.stringify(report.errors))
})

test('an unmerged document blocks the semantic review instead of being skipped', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const base = git(privateRepo, ['rev-parse', '--abbrev-ref', 'HEAD'])
  git(privateRepo, ['checkout', '-q', '-b', 'side'])
  const doc = path.join(privateRepo, 'doc.md')
  fs.appendFileSync(doc, '\nSide text.\n')
  git(privateRepo, ['commit', '-qam', 'side'])
  git(privateRepo, ['checkout', '-q', base])
  fs.appendFileSync(doc, '\nMain text.\n')
  git(privateRepo, ['commit', '-qam', 'main'])
  assert.throws(() => git(privateRepo, ['merge', '-q', 'side']))
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-scan-incomplete' && item.path === 'doc.md'), JSON.stringify(report.errors))
})

test('a forbidden path whose name holds a newline is still forbidden', { skip: process.platform === 'win32' && 'names Windows cannot hold' }, () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.mkdirSync(path.join(privateRepo, 'transcripts'))
  fs.writeFileSync(path.join(privateRepo, 'transcripts', 'a\nb.txt'), 'a session\n')
  git(privateRepo, ['add', '.'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged' && item.path === 'transcripts/a\nb.txt'), JSON.stringify(report.errors))
})

test('a repo whose staged paths cannot be listed blocks the commit', { skip: process.platform === 'win32' && 'POSIX wrapper script' }, () => {
  const { root, project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const wrapper = path.join(root, 'git-without-listing')
  fs.writeFileSync(wrapper, '#!/bin/sh\nfor arg in "$@"; do [ "$arg" = "--name-only" ] && exit 128; done\nexec git "$@"\n')
  fs.chmodSync(wrapper, 0o755)
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true, gitExecutable: wrapper })
  assert.ok(report.errors.some((item) => item.code === 'repo-unscannable' && /staged paths could not be listed/.test(item.message)), JSON.stringify(report.errors))
})

test('deleting a document with semantic fields still needs review', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'sensitive')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  git(privateRepo, ['rm', '-q', 'doc.md'])
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'doc.md'), JSON.stringify(report.errors))
})

test('semantic changes distinguish plain mentions from literal compact and escaped assignments without changing the legacy helper', () => {
  const added = (line) => semanticChangesInFile({ hunks: [{ removed: [], added: [line] }] })
  for (const line of ['Audience research: an ordinary title', 'title: "Audience research"', 'Handling advice: an ordinary paragraph', 'ordinary sensitivity prose']) {
    assert.deepEqual(added(line), [], line)
  }
  const declarations = [
    '  audience: team',
    '{"title":"Example","audience":"team"}',
    '{"\\u0061udience":"team"}',
    '{"kg\\u002eaudience":"team"}',
    'kg: { title: "Example, audience: prose", audience: team }',
    'title: "example, audience: team"',
    '], audience: team }',
    '- { sensitivity: high }',
    '!!str handling: restricted',
    '# example audience: team',
    'audience: private#suffix',
    'audience: private, team',
  ]
  for (const line of declarations) {
    assert.ok(added(line).length > 0, `addition: ${line}`)
    assert.ok(semanticChangesInFile({ hunks: [{ removed: [line], added: [] }] }).length > 0, `removal: ${line}`)
  }
  assert.ok(semanticChangesInFile({ hunks: [{ removed: ['{"audience":"private","handling":"internal"}'], added: ['{"audience":"private","handling":"public"}'] }] }).length)
  assert.deepEqual(added('audience: private'), [], 'only the exact fail-closed initial value needs no marker')
  assert.deepEqual(semanticFieldOnLine('Audience research: an ordinary title'), { field: null, value: null, raw: 'Audience research: an ordinary title' })
  assert.equal(semanticFieldOnLine('{"\\u0061udience":"team"}'), null, 'the legacy public helper keeps its historical result')
})

test('staged compact and escaped declarations require review on addition, edit and deletion', (t) => {
  const { root, project: cfg, policy, privateRepo } = makeWorkspace()
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  writeDoc(privateRepo, 'seed.md', 'mnstry-private-author:seed', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-qm', 'synthetic baseline'])
  const file = path.join(privateRepo, 'fragment.kg.json')
  for (const line of ['{"title":"Example","audience":"team"}', '{"\\u0061udience":"team"}', 'kg: { sensitivity: high }']) {
    fs.writeFileSync(file, `${line}\n`)
    git(privateRepo, ['add', '.'])
    const checked = () => checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
    assert.ok(checked().errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'fragment.kg.json'), `addition: ${line}`)
    git(privateRepo, ['commit', '-qm', 'synthetic declaration'])
    fs.writeFileSync(file, `${line.replace(/team|high/g, 'private')}\n`)
    git(privateRepo, ['add', '.'])
    assert.ok(checked().errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'fragment.kg.json'), `edit: ${line}`)
    git(privateRepo, ['reset', '--quiet', 'HEAD', '--', 'fragment.kg.json'])
    fs.rmSync(file)
    git(privateRepo, ['add', '-A'])
    assert.ok(checked().errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'fragment.kg.json'), `deletion: ${line}`)
    git(privateRepo, ['commit', '-qm', 'synthetic removal'])
  }
})

test('staged path acquisition refuses absent repos and an unresolved committing index instead of returning partial paths', (t) => {
  const { root, project: cfg, policy, privateRepo } = makeWorkspace()
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const missing = { ...cfg, repos: [{ ...cfg.repos[0], path: path.join(root, 'absent') }] }
  assert.throws(() => stagedPathsForProject(missing), /could not be listed completely/)
  const report = checkBoundaryPolicy({ project: missing, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'repo-unscannable' && item.message.includes('configured-path-absent-or-not-git')))
  writeDoc(privateRepo, 'seed.md', 'mnstry-private-author:seed', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-qm', 'synthetic baseline'])
  const hookIndex = { workTree: path.join(root, 'undeclared'), commonDir: path.join(root, 'unrelated.git'), indexFile: path.join(privateRepo, '.git', 'index') }
  assert.throws(() => stagedPathsForProject(cfg, { hookIndex }), /committing repository could not be resolved/)
  assert.ok(checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true, hookIndex }).errors.some((item) => item.code === 'pre-commit-repo-unresolved'))
})

test('staged paths require complete NUL evidence and retain the temporary committing index', { skip: process.platform === 'win32' && 'POSIX Git wrapper' }, (t) => {
  const { root, project: cfg, policy, privateRepo } = makeWorkspace()
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  writeDoc(privateRepo, 'seed.md', 'mnstry-private-author:seed', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-qm', 'synthetic baseline'])
  const wrapper = path.join(root, 'git-incomplete-list')
  fs.writeFileSync(wrapper, '#!/bin/sh\nfor arg in "$@"; do if [ "$arg" = "--name-only" ]; then printf incomplete.md; exit 0; fi; done\nexec git "$@"\n')
  fs.chmodSync(wrapper, 0o755)
  assert.throws(() => stagedPathsForProject(cfg, { gitExecutable: wrapper }), /could not be listed completely/)
  assert.ok(checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true, gitExecutable: wrapper }).errors.some((item) => item.code === 'repo-unscannable' && item.message.includes('unterminated-staged-path-evidence')))

  const indexFile = path.join(root, 'temporary-index')
  fs.copyFileSync(path.join(privateRepo, '.git', 'index'), indexFile)
  writeDoc(privateRepo, 'queued.md', 'mnstry-private-author:queued', 'team')
  execFileSync('git', ['-C', privateRepo, 'add', 'queued.md'], { env: { ...process.env, GIT_INDEX_FILE: indexFile } })
  assert.equal(stagedPathsForProject(cfg).some((item) => item.path === 'queued.md'), false, 'the ordinary index is unchanged')
  const hookIndex = { workTree: fs.realpathSync.native(privateRepo), commonDir: fs.realpathSync.native(path.join(privateRepo, '.git')), indexFile }
  assert.ok(stagedPathsForProject(cfg, { hookIndex }).some((item) => item.path === 'queued.md'))
  assert.ok(checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true, hookIndex }).errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'queued.md'))
})

test('rename and type-change acquisition preserve forbidden-path and removed-classification review', { skip: process.platform === 'win32' && 'symbolic links' }, (t) => {
  const { root, project: cfg, policy, privateRepo } = makeWorkspace()
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  writeDoc(privateRepo, 'classified.md', 'mnstry-private-author:classified', 'sensitive')
  fs.mkdirSync(path.join(privateRepo, 'transcripts'))
  fs.writeFileSync(path.join(privateRepo, 'transcripts', 'kept.txt'), 'invented text\n')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-qm', 'synthetic baseline'])
  git(privateRepo, ['mv', 'classified.md', 'renamed.md'])
  git(privateRepo, ['config', 'diff.renames', 'copies'])
  let report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'classified.md'), 'rename still reviews the removed classification')
  git(privateRepo, ['reset', '--hard', '--quiet', 'HEAD'])
  fs.rmSync(path.join(privateRepo, 'classified.md'))
  fs.symlinkSync('target.txt', path.join(privateRepo, 'classified.md'))
  fs.rmSync(path.join(privateRepo, 'transcripts', 'kept.txt'))
  fs.symlinkSync('../target.txt', path.join(privateRepo, 'transcripts', 'kept.txt'))
  git(privateRepo, ['add', '-A'])
  report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', staged: true, stagedOnly: true })
  assert.ok(stagedPathsForProject(cfg).some((item) => item.path === 'transcripts/kept.txt'), 'type changes belong to the staged path evidence')
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged' && item.path === 'transcripts/kept.txt'))
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review' && item.path === 'classified.md'), 'type change still reviews removed classification')
})

// RFC-0001 phase 3: working-tree and offline modes.
const atelierBin = new URL('../bin/atelier.mjs', import.meta.url).pathname
const workingTreeIndexDirs = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('atelier-working-tree-index-')).sort()

test('working-tree mode judges unstaged edits like staged ones and leaves the real index untouched', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', 'doc.md'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const clean = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  assert.equal(clean.ok, true, clean.errors.map((item) => item.message).join('\n'))

  fs.mkdirSync(path.join(privateRepo, '.atelier-local'), { recursive: true })
  fs.writeFileSync(path.join(privateRepo, '.atelier-local/workspace.json'), '{}\n')
  fs.writeFileSync(path.join(privateRepo, 'doc.md'), fs.readFileSync(path.join(privateRepo, 'doc.md'), 'utf8').replace('audience: "private"', 'audience: "team"'))
  const statusBefore = git(privateRepo, ['status', '--porcelain=v1', '-uall'])
  const before = workingTreeIndexDirs()

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((item) => item.code === 'forbidden-path-staged' && item.path === '.atelier-local/workspace.json'))
  assert.ok(report.errors.some((item) => item.code === 'semantic-field-change-needs-review'))

  assert.equal(git(privateRepo, ['diff', '--cached', '--name-only']), '', 'the real index must stay empty')
  assert.equal(git(privateRepo, ['status', '--porcelain=v1', '-uall']), statusBefore)
  assert.deepEqual(workingTreeIndexDirs(), before, 'temporary indexes are removed')

  const plain = checkBoundaryPolicy({ project: cfg, policy, actor: 'author' })
  assert.ok(!plain.findings.some((item) => item.code === 'forbidden-path-staged'), 'without the mode nothing unstaged is judged')
})

test('working-tree mode writes no object and no index bytes, even with stale stat data', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', 'doc.md'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const future = new Date(Date.now() + 60_000)
  fs.utimesSync(path.join(privateRepo, 'doc.md'), future, future)
  writeDoc(privateRepo, 'scratch.md', 'mnstry-private-author:scratch', 'team')
  const objects = () => {
    const out = []
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else out.push(path.relative(privateRepo, full))
      }
    }
    walk(path.join(privateRepo, '.git/objects'))
    return out.sort()
  }
  const objectsBefore = objects()
  const indexBefore = fs.readFileSync(path.join(privateRepo, '.git/index'))
  const before = workingTreeIndexDirs()

  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  assert.ok(!report.findings.some((item) => /could not be (read|listed)/.test(item.message ?? '')), report.findings.map((item) => item.message).join('\n'))
  assert.ok(report.findings.some((item) => item.path === 'scratch.md'), 'an untracked file is still judged, read from the temporary object store')
  assert.deepEqual(objects(), objectsBefore, 'no blob reaches the repository object store')
  assert.ok(fs.readFileSync(path.join(privateRepo, '.git/index')).equals(indexBefore), 'the real index is byte-identical')
  assert.deepEqual(workingTreeIndexDirs(), before, 'temporary indexes and object stores are removed')
})

test('working-tree mode removes temp state a killed run left, and only that', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', 'doc.md'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const finished = spawnSync(process.execPath, ['-e', ''])
  const hoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
  const make = (owner, { old = true } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-working-tree-index-'))
    if (owner !== null) {
      fs.writeFileSync(path.join(dir, 'owner.pid'), `${owner}\n`)
      if (old) fs.utimesSync(path.join(dir, 'owner.pid'), hoursAgo, hoursAgo)
    }
    fs.writeFileSync(path.join(dir, 'index'), 'left behind')
    return dir
  }
  const abandoned = make(finished.pid)
  const recent = make(finished.pid, { old: false })
  const live = make(process.ppid)
  const unowned = make(null)
  try {
    checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
    assert.equal(fs.existsSync(abandoned), false, 'a dead owner\'s old directory is removed')
    assert.equal(fs.existsSync(recent), true, 'a recent directory is kept: its owner may live in another PID namespace')
    assert.equal(fs.existsSync(live), true, 'a running owner\'s directory is kept')
    assert.equal(fs.existsSync(unowned), true, 'a directory without an owner file is never touched')
  } finally {
    for (const dir of [abandoned, recent, live, unowned]) fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('working-tree mode reads new and modified binary files from its temporary object store', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  fs.writeFileSync(path.join(privateRepo, 'tracked.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
  git(privateRepo, ['add', '-A'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.writeFileSync(path.join(privateRepo, 'pic.bin'), Buffer.from([0, 9, 8, 7, 0, 1]))
  fs.writeFileSync(path.join(privateRepo, 'tracked.bin'), Buffer.from([0, 4, 5, 6, 0, 254]))
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  const incomplete = report.findings.filter((item) => item.code === 'content-scan-incomplete' || /could not be read/.test(item.message ?? ''))
  assert.deepEqual(incomplete.map((item) => item.message), [])
})

test('working-tree mode adds and changes no file in .git, even under a split index', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  git(privateRepo, ['config', 'core.splitIndex', 'true'])
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '-A'])
  git(privateRepo, ['commit', '-m', 'seed'])
  writeDoc(privateRepo, 'draft.md', 'mnstry-private-author:draft', 'private')
  const listing = () => {
    const out = []
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        // Names and bytes: Git may refresh the timestamp of a shared index or object it reads.
        else out.push(`${path.relative(privateRepo, full)} ${createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`)
      }
    }
    walk(path.join(privateRepo, '.git'))
    return out.sort()
  }
  const before = listing()
  checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  assert.deepEqual(listing(), before)
})

test('working-tree mode skips git-ignored files', () => {
  const { project: cfg, policy, privateRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  fs.writeFileSync(path.join(privateRepo, '.gitignore'), 'atelier.local.json\n')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  fs.writeFileSync(path.join(privateRepo, 'atelier.local.json'), '{}\n')
  const report = checkBoundaryPolicy({ project: cfg, policy, actor: 'author', workingTree: true })
  assert.ok(!report.findings.some((item) => item.path === 'atelier.local.json'), report.findings.map((item) => item.code).join(','))
})

test('boundary check refuses --working-tree with --staged', () => {
  const { root } = makeWorkspace()
  for (const extra of ['--staged', '--staged-only']) {
    let status = 0
    try {
      execFileSync(process.execPath, [atelierBin, 'boundary', 'check', '--working-tree', extra, '--project', path.join(root, 'atelier.project.json')], { cwd: root, stdio: 'pipe' })
    } catch (error) {
      status = error.status
    }
    assert.equal(status, 2, extra)
  }
})

test('boundary check --offline never calls the network actor lookup', { skip: process.platform === 'win32' }, () => {
  const { root, privateRepo, sharedRepo } = makeWorkspace()
  writeDoc(privateRepo, 'doc.md', 'mnstry-private-author:doc', 'private')
  git(privateRepo, ['add', '.'])
  git(privateRepo, ['commit', '-m', 'seed'])
  const stub = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-gh-stub-'))
  const marker = path.join(stub, 'called')
  fs.writeFileSync(path.join(stub, 'gh'), `#!/bin/sh\necho called > "${marker}"\necho nobody\n`, { mode: 0o755 })
  const env = { ...process.env, PATH: `${stub}${path.delimiter}${process.env.PATH}`, GIT_AUTHOR_EMAIL: 'stranger@example.invalid', GIT_COMMITTER_EMAIL: 'stranger@example.invalid' }
  delete env.GITHUB_ACTOR
  // No configured Git email may match a policy actor, so resolution reaches the network step.
  for (const repo of [root, privateRepo, sharedRepo]) {
    if (!fs.existsSync(path.join(repo, '.git'))) git(repo, ['init', '-q'])
    git(repo, ['config', 'user.email', 'stranger@example.invalid'])
  }
  const run = (flags) => {
    try {
      execFileSync(process.execPath, [atelierBin, 'boundary', 'check', '--json', ...flags, '--project', path.join(root, 'atelier.project.json')], { cwd: root, env, stdio: 'pipe' })
    } catch {}
  }
  try {
    run(['--offline'])
    assert.equal(fs.existsSync(marker), false, 'offline must not run gh')
    run([])
    assert.equal(fs.existsSync(marker), true, 'the stub is reachable, so the default really does call it')
  } finally {
    fs.rmSync(stub, { recursive: true, force: true })
  }
})
