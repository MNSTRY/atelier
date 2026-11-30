import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildGraph } from '../graph/graph.mjs'
import { commandProject, firstString, parseArgs, readJson, resolvePathValue, writeJson } from '../project/config.mjs'
import { matchesPathPattern } from '../project/path-match.mjs'
import { sanitizedGitEnvironment } from '../runtime/git-adapter.mjs'
import {
  CHECK_AGGREGATE_MAX_BYTES,
  DEFAULT_CONTENT_RULES,
  createArtifactScanContext,
  artifactGitOutput,
  validateArtifactScan,
  canonicalDiffArgs,
  gitOutputResult,
  parseDiffSections,
  parsePushRefInput,
  resolveContentRules,
  scanPushUpdate,
  scanStagedRepository,
  scanTree,
  validateContentRuleExceptions,
  validateContentRules,
  registerIndexEnvironment,
} from './content-rules.mjs'
import { delegationsPathFor, loadDelegationsFile, ownerKeysForCommand, resolveDelegation, validateDelegationsDocument } from './delegation.mjs'

export { DEFAULT_CONTENT_RULES }
export const BOUNDARY_POLICY_SCHEMA = 'mnstry.atelier-boundary-policy@v1'
export const BOUNDARY_POLICY_SCHEMA_V2 = 'mnstry.atelier-boundary-policy@v2'
export const BOUNDARY_POLICY_SCHEMA_V3 = 'mnstry.atelier-boundary-policy@v3'
const artifactPolicySchema = policy => [BOUNDARY_POLICY_SCHEMA_V2, BOUNDARY_POLICY_SCHEMA_V3].includes(policy?.schema)
const artifactExceptionOptions = policy => policy?.schema === BOUNDARY_POLICY_SCHEMA_V3 ? { exceptions: asArray(policy.contentRuleExceptions) } : {}
export const PROMOTE_EVENT_SCHEMA = 'git-promote-event@v1'
// Promote events append to a durable governance ledger; lines written before the
// contract-stability epoch carry the legacy schema id and must stay readable.
export const LEGACY_PROMOTE_EVENT_SCHEMAS = new Set(['mnstry.git-promote-event@v1'])
export const VALID_BOUNDARY_MODES = new Set(['strict', 'legacy-warning'])
export const VALID_REPO_KINDS = new Set(['private_domain', 'shared', 'generated', 'archive'])
export const VALID_AUDIENCES = new Set(['private', 'team', 'operator', 'staff', 'public', 'sensitive'])
export const VALID_AUTOCOMMIT = new Set(['allowed', 'blocked', 'guarded'])
export const PRIVATE_AUDIENCES = new Set(['private', 'sensitive'])

export const DEFAULT_FORBIDDEN_PATHS = [
  '.atelier-local',
  '.atelier-local/**',
  'atelier.local.json',
  'atelier.workspace.local.json',
  '.mnstry-local',
  '.mnstry-local/**',
  '.atelier-proposals',
  '.atelier-proposals/**',
  '.atelier-current',
  '.atelier-current.json',
  '.atelier-presence.json',
  '.atelier-nonce',
  '.atelier-capability-grants.json',
  '.atelier-events.jsonl',
  '.atelier-audit.jsonl',
  '.atelier-session.json',
  '.atelier-session.jsonl',
  '.atelier-sessions/**',
  '.atelier-support',
  '.atelier-support/**',
  'support-bundle',
  'support-bundle/**',
  'support-bundles/**',
  'support-bundle.*',
  '*support-bundle*',
  'transcripts/**',
  '**/transcripts/**',
  'prompts/**',
  '**/prompts/**',
]

const SEMANTIC_FIELD_RE = /(^|["'\s.-])(kg[.]audience|audience|handling|sensitivity|data_boundary)(["'\s:.-]|$)/i
const SEMANTIC_ASSIGNMENT_RE = /(?:^|[^\w.])["']?(kg\.audience|audience|handling|sensitivity|data_boundary)["']?\s*:\s*(.*)$/i
const REVIEW_MARKER_RE = /(Atelier-Boundary-Review|boundary-review)\s*:\s*(approved|reviewed)/i

// Initializing a boundary field to a value that discloses nothing is not a disclosure
// decision, so the gate lets it through unreviewed. Widening, narrowing, or removing an
// existing value still needs a human. Keeping this in sync with the fail-closed default
// written by generatedFrontmatter() is what stops the kit's own apply tooling from
// producing changes the kit's own gate refuses.
export const SEMANTIC_INITIALIZATION_DEFAULTS = Object.freeze({
  audience: Object.freeze([...PRIVATE_AUDIENCES].sort()),
})

const managedRepos = (project) => (project?.repos ?? []).filter((repo) => !repo.external)

const normalize = (value) => String(value ?? '').replaceAll('\\', '/').replace(/^\.\/+/, '')
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value)
const asArray = (value) => (Array.isArray(value) ? value : [])
const unique = (values) => [...new Set(values.filter(Boolean))]

export function projectBoundaryPolicyPath(project) {
  const boundaries = project.config?.boundaries && typeof project.config.boundaries === 'object' ? project.config.boundaries : {}
  return (
    resolvePathValue(firstString(boundaries.policyPath), project.configDir) ||
    resolvePathValue(firstString(project.config?.boundaryPolicyPath), project.configDir) ||
    path.join(project.configDir, 'boundary-policy.v1.json')
  )
}

export function projectGovernanceLedgerPath(project, policy = null) {
  const boundaries = project.config?.boundaries && typeof project.config.boundaries === 'object' ? project.config.boundaries : {}
  return (
    resolvePathValue(firstString(boundaries.governanceLedgerPath), project.configDir) ||
    resolvePathValue(firstString(policy?.governanceLedgerPath), project.configDir) ||
    null
  )
}

export function loadBoundaryPolicy(project, policyPath = projectBoundaryPolicyPath(project)) {
  if (!fs.existsSync(policyPath)) {
    return { ok: false, policy: null, policyPath, errors: [`boundary policy not found: ${policyPath}`] }
  }
  try {
    return { ok: true, policy: readJson(policyPath), policyPath, errors: [] }
  } catch (error) {
    return { ok: false, policy: null, policyPath, errors: [error.message] }
  }
}

function unknownKeys(value, label, allowed) {
  if (!isObject(value)) return []
  return Object.keys(value)
    .filter((key) => !allowed.has(key))
    .map((key) => `${label} must not include additional property ${key}`)
}

// The schema declares `ext` as a reserved extension container that consumers
// must ignore. It is accepted, never read, and never carries authority.
function extErrors(value, label) {
  return value?.ext != null && !isObject(value.ext) ? [`${label}.ext must be an object`] : []
}

function validAudienceList(value, label, required = false) {
  if (value == null && !required) return []
  if (!Array.isArray(value)) return [`${label} must be a list`]
  const errors = []
  for (const item of value) {
    if (!VALID_AUDIENCES.has(item)) errors.push(`${label} contains invalid audience ${item}`)
  }
  return errors
}

export function validateBoundaryPolicy(policy, project = null) {
  const errors = []
  if (!isObject(policy)) return ['boundary policy must be a JSON object']
  const artifact = artifactPolicySchema(policy), v3 = policy.schema === BOUNDARY_POLICY_SCHEMA_V3
  errors.push(...unknownKeys(policy, '/', new Set(['schema', 'contractVersion', 'mode', 'actors', 'repos', 'promotion', 'forbiddenPaths', 'contentRules', 'contentRuleExceptions', 'governanceLedgerPath', 'ext', ...(artifact ? ['artifactScan'] : [])])))
  if (![BOUNDARY_POLICY_SCHEMA, BOUNDARY_POLICY_SCHEMA_V2, BOUNDARY_POLICY_SCHEMA_V3].includes(policy.schema)) errors.push('boundary policy schema is unsupported')
  if (artifact) errors.push(...validateArtifactScan(policy.artifactScan, resolveContentRules(policy)))
  if (policy.contractVersion != null && !(typeof policy.contractVersion === 'string' && (v3 ? /^3\.[0-9]+\.[0-9]+$/ : artifact ? /^2\.[0-9]+\.[0-9]+$/ : /^1\.[0-9]+\.[0-9]+$/).test(policy.contractVersion))) {
    errors.push(`contractVersion must be a ${v3 ? 3 : artifact ? 2 : 1}.x.y version`)
  }
  errors.push(...extErrors(policy, '/'))
  if (!VALID_BOUNDARY_MODES.has(policy.mode)) errors.push('mode must be strict or legacy-warning')

  const actors = policy.actors
  const repos = policy.repos
  const promotion = isObject(policy.promotion) ? policy.promotion : {}
  if (!isObject(actors)) errors.push('actors must be an object')
  if (!isObject(repos)) errors.push('repos must be an object')
  if (policy.promotion != null && !isObject(policy.promotion)) errors.push('promotion must be an object')
  errors.push(...unknownKeys(promotion, 'promotion', new Set(['requiresGitPromote', 'recordsPath', 'ext'])))
  errors.push(...extErrors(promotion, 'promotion'))
  if (policy.forbiddenPaths != null && !Array.isArray(policy.forbiddenPaths)) errors.push('forbiddenPaths must be a list')
  if (policy.contentRules != null) errors.push(...validateContentRules(policy.contentRules))
  if (policy.contentRuleExceptions != null || (v3 && Object.hasOwn(policy, 'contentRuleExceptions'))) {
    errors.push(...validateContentRuleExceptions(policy.contentRuleExceptions, resolveContentRules(policy), { allowArtifactEntries: v3, artifactScan: policy.artifactScan }))
    const declaredRepos = isObject(repos) ? repos : {}
    for (const [index, exception] of asArray(policy.contentRuleExceptions).entries()) {
      const name = firstString(exception?.repo)
      if (name && Object.keys(declaredRepos).length && !Object.hasOwn(declaredRepos, name)) {
        errors.push(`contentRuleExceptions[${index}].repo ${name} is not declared in repos`)
      }
    }
  }

  if (artifact && Array.isArray(policy.artifactScan?.artifacts)) {
    for (const item of policy.artifactScan.artifacts) if (!isObject(item) || !Object.hasOwn(isObject(repos) ? repos : {}, item.repo)) errors.push('artifact binding repository is not declared')
  }

  for (const [actorId, actor] of Object.entries(isObject(actors) ? actors : {})) {
    errors.push(...unknownKeys(actor, `actors.${actorId}`, new Set(['githubLogin', 'gitEmails', 'privateDomainRepo', 'ext'])))
    errors.push(...extErrors(actor, `actors.${actorId}`))
    if (!isObject(actor)) {
      errors.push(`actors.${actorId} must be an object`)
      continue
    }
    // The schema types these fields; a non-string login would still match through String().
    if (actor.githubLogin != null && typeof actor.githubLogin !== 'string') errors.push(`actors.${actorId}.githubLogin must be a string`)
    if (actor.gitEmails != null && !Array.isArray(actor.gitEmails)) errors.push(`actors.${actorId}.gitEmails must be a list`)
    if (!firstString(actor.githubLogin) && !asArray(actor.gitEmails).length) {
      errors.push(`actors.${actorId} must declare githubLogin or gitEmails`)
    }
    if (!firstString(actor.privateDomainRepo)) errors.push(`actors.${actorId}.privateDomainRepo is required`)
    if (firstString(actor.privateDomainRepo) && isObject(repos)) {
      const privateRepo = Object.hasOwn(repos, actor.privateDomainRepo) ? repos[actor.privateDomainRepo] : null
      if (!privateRepo) {
        errors.push(`actors.${actorId}.privateDomainRepo ${actor.privateDomainRepo} is not declared in repos`)
      } else if (privateRepo.kind !== 'private_domain') {
        errors.push(`actors.${actorId}.privateDomainRepo ${actor.privateDomainRepo} must reference a private_domain repo`)
      }
    }
    for (const email of asArray(actor.gitEmails)) {
      if (typeof email !== 'string' || !email.includes('@')) errors.push(`actors.${actorId}.gitEmails must contain email strings`)
    }
  }

  for (const [repoName, repo] of Object.entries(isObject(repos) ? repos : {})) {
    errors.push(...unknownKeys(repo, `repos.${repoName}`, new Set(['kind', 'ownerActor', 'readBoundary', 'allowedAudiences', 'forbiddenAudiences', 'autoCommit', 'ext'])))
    errors.push(...extErrors(repo, `repos.${repoName}`))
    if (!isObject(repo)) {
      errors.push(`repos.${repoName} must be an object`)
      continue
    }
    if (!VALID_REPO_KINDS.has(repo.kind)) errors.push(`repos.${repoName}.kind is invalid`)
    if (!VALID_AUDIENCES.has(repo.readBoundary)) errors.push(`repos.${repoName}.readBoundary is invalid`)
    if (!VALID_AUTOCOMMIT.has(repo.autoCommit)) errors.push(`repos.${repoName}.autoCommit is invalid`)
    errors.push(...validAudienceList(repo.allowedAudiences, `repos.${repoName}.allowedAudiences`, true))
    errors.push(...validAudienceList(repo.forbiddenAudiences, `repos.${repoName}.forbiddenAudiences`))
    if (repo.kind === 'private_domain') {
      if (!firstString(repo.ownerActor)) errors.push(`repos.${repoName}.ownerActor is required for private_domain repos`)
      if (repo.ownerActor && isObject(actors) && !Object.hasOwn(actors, repo.ownerActor)) errors.push(`repos.${repoName}.ownerActor ${repo.ownerActor} is not declared`)
    }
  }

  if (project?.repos?.length && isObject(repos)) {
    for (const repo of project.repos) {
      if (repo.external) {
        // Declaring a boundary for a repo nobody manages is the confusion the
        // external kind exists to remove.
        if (Object.hasOwn(repos, repo.name)) errors.push(`policy repos.${repo.name} must not be declared; it is an external (unmanaged) repo`)
        continue
      }
      if (!Object.hasOwn(repos, repo.name)) errors.push(`policy repos.${repo.name} must be declared`)
    }
  }

  return errors
}

function resolveExplicitActor({ policy, actor, env }) {
  const actors = policy?.actors ?? {}
  const explicit = actor || env.MNSTRY_ATELIER_ACTOR
  const unverified = (reason) => ({ actorId: null, source: 'unverified', reason })
  if (actor && env.MNSTRY_ATELIER_ACTOR && actor !== env.MNSTRY_ATELIER_ACTOR) {
    return unverified('conflicting-explicit-actors')
  }
  if (explicit && !Object.hasOwn(actors, explicit)) return unverified('unknown-explicit-actor')
  return explicit ? { actorId: explicit, source: 'explicit' } : null
}

export function resolveCurrentActor({ policy, project, actor = null, env = process.env, gitExecutable = 'git', allowNetworkActorResolution = true, allowHistoryActorResolution = false } = {}) {
  const actors = policy?.actors ?? {}
  const explicit = resolveExplicitActor({ policy, actor, env })
  if (explicit) return explicit
  const unverified = (reason) => ({ actorId: null, source: 'unverified', reason })
  // Without an explicit local selector, a platform login precedes Git metadata.
  // It is platform attribution only; this function cannot authenticate its env.
  const platformLogin = env.GITHUB_ACTOR
  if (platformLogin) {
    const matches = Object.entries(actors).filter(([, info]) =>
      !String(info.githubLogin || '').endsWith('_GITHUB_LOGIN_PLACEHOLDER') &&
      String(info.githubLogin || '').toLowerCase() === String(platformLogin).toLowerCase())
    if (matches.length !== 1) return unverified(matches.length ? 'ambiguous-platform-actor' : 'unknown-platform-actor')
    return { actorId: matches[0][0], source: 'github-login', githubLogin: platformLogin }
  }
  // Keep the legacy option accepted by the API, but history is never evidence
  // of the person currently operating a checkout.
  const gitEmails = gitEmailsForProject(project, { gitExecutable, env, allowHistoryActorResolution: false })
  const matches = Object.entries(actors).filter(([, info]) => {
    const actorEmails = new Set(asArray(info.gitEmails).map((email) => email.toLowerCase()))
    return gitEmails.some((email) => actorEmails.has(email.toLowerCase()))
  })
  if (matches.length > 1) return unverified('ambiguous-git-actor')
  if (matches.length === 1) return { actorId: matches[0][0], source: 'git-email', gitEmails }
  const login = allowNetworkActorResolution ? ghLogin() : null
  if (login) {
    const matches = Object.entries(actors).filter(([, info]) => !String(info.githubLogin || '').endsWith('_GITHUB_LOGIN_PLACEHOLDER') && String(info.githubLogin || '').toLowerCase() === String(login).toLowerCase())
    if (matches.length !== 1) return unverified(matches.length ? 'ambiguous-platform-actor' : 'unknown-platform-actor')
    return { actorId: matches[0][0], source: 'github-login', githubLogin: login }
  }
  return { actorId: null, source: 'unverified', gitEmails, githubLogin: null }
}

function gitEmailsForProject(project, { gitExecutable = 'git', env = process.env, allowHistoryActorResolution = false } = {}) {
  const roots = unique([project?.repoOpsRoot, project?.workspaceRoot, ...managedRepos(project).map((repo) => repo.path)])
  const emails = []
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue
    const probes = [['config', 'user.email']]
    if (allowHistoryActorResolution) probes.push(['log', '-1', '--format=%ae'])
    for (const args of probes) {
      const result = spawnSync(gitExecutable, ['-C', root, ...args], { encoding: 'utf8', env: sanitizedGitEnvironment(env) })
      if (result.status === 0 && result.stdout.trim()) emails.push(result.stdout.trim())
    }
  }
  return unique(emails)
}

function ghLogin() {
  try {
    return execFileSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function repoPolicy(policy, repoName) {
  return policy?.repos && Object.hasOwn(policy.repos, repoName) ? policy.repos[repoName] : null
}

function finding({ severity = 'error', code, message, repo = null, path: itemPath = null, node = null, details = {} }) {
  return { severity, code, message, repo, path: itemPath, node, details }
}

// Text output lists blocking errors before warnings, with incomplete or unresolved evidence first within each
// severity group. The report and --json keep every finding in their original order.
const PRINTED_FINDINGS_MAX = 50
const INCOMPLETE_SCAN_CODES = new Set(['content-scan-incomplete', 'semantic-field-scan-incomplete', 'repo-unscannable', 'pre-commit-repo-unresolved', 'push-check-repo-unresolved'])

function printedFindings(findings) {
  const ordered = [true, false].flatMap((blocking) => {
    const group = findings.filter((item) => (item.severity === 'error') === blocking)
    return [...group.filter((item) => INCOMPLETE_SCAN_CODES.has(item.code)), ...group.filter((item) => !INCOMPLETE_SCAN_CODES.has(item.code))]
  })
  return { shown: ordered.slice(0, PRINTED_FINDINGS_MAX), hidden: Math.max(0, ordered.length - PRINTED_FINDINGS_MAX) }
}

function severityFor(policy) {
  return policy?.mode === 'legacy-warning' ? 'warning' : 'error'
}

function nodePlacementFindings({ node, policy }) {
  const findings = []
  const repo = repoPolicy(policy, node.repo)
  const severity = severityFor(policy)
  if (!repo) {
    findings.push(finding({ severity, code: 'repo-policy-missing', repo: node.repo, path: node.path, node: node.id, message: `${node.repo} is missing boundary policy coverage` }))
    return findings
  }
  if (!repo.allowedAudiences?.includes(node.audience)) {
    findings.push(finding({ severity, code: 'audience-not-allowed-in-repo', repo: node.repo, path: node.path, node: node.id, message: `${node.repo}/${node.path}: audience ${node.audience} is not allowed in ${repo.kind} repo ${node.repo}` }))
  }
  if (repo.forbiddenAudiences?.includes(node.audience)) {
    findings.push(finding({ severity, code: 'audience-forbidden-in-repo', repo: node.repo, path: node.path, node: node.id, message: `${node.repo}/${node.path}: audience ${node.audience} is forbidden in ${repo.kind} repo ${node.repo}` }))
  }
  if (PRIVATE_AUDIENCES.has(node.audience) && repo.kind !== 'private_domain') {
    findings.push(finding({ severity, code: 'private-audience-in-shared-repo', repo: node.repo, path: node.path, node: node.id, message: `${node.repo}/${node.path}: ${node.audience} material must live in a private domain repo, not ${repo.kind}` }))
  }
  return findings
}

function actorFindings({ policy, project, actor, gitExecutable, allowNetworkActorResolution, allowHistoryActorResolution, forceActorErrors, operation, delegations, ownerKeys, now }) {
  const findings = []
  const operatedRepos = new Set(managedRepos(project).map((repo) => repo.name))
  const ownedRepos = Object.entries(policy.repos ?? {}).filter(([name, repo]) =>
    operatedRepos.has(name) && repo?.kind === 'private_domain' && repo.ownerActor)
  const explicit = resolveExplicitActor({ policy, actor, env: process.env })
  if (explicit?.reason) return [finding({ severity: 'error', code: 'actor-resolution-refused', message: explicit.reason })]
  // Shared-only work needs no derived identity and must not invoke Git or gh.
  if (!ownedRepos.length) return findings
  const current = explicit || resolveCurrentActor({ policy, project, actor, gitExecutable, allowNetworkActorResolution, allowHistoryActorResolution })
  const severity = forceActorErrors ? 'error' : severityFor(policy)
  for (const [repoName, repo] of ownedRepos) {
    if (!current.actorId) {
      findings.push(finding({ severity, code: 'private-domain-actor-unverified', repo: repoName,
        message: `${repoName}: could not verify local actor for private domain repo owned by ${repo.ownerActor}${current.reason ? ` (${current.reason})` : ''}` }))
    } else if (current.actorId !== repo.ownerActor) {
      // Only an owner-signed delegation, verified against a host-supplied key,
      // changes this outcome, and only for its operator, repos and operation.
      const delegated = resolveDelegation({ policy, project, delegations, repoName, repo, actorId: current.actorId, operation, ownerKeys, now })
      if (delegated.applies) {
        const { id, owner, expiresAt } = delegated.delegation
        findings.push(finding({ severity: 'info', code: 'private-domain-delegated-operator', repo: repoName,
          message: `${repoName}: ${current.actorId} operates under delegation ${id} from owner ${owner} until ${expiresAt}`,
          details: { actorId: current.actorId, owner, delegationId: id, expiresAt, operation } }))
      } else {
        const note = delegated.reason === 'delegation-missing' ? '' : ` (${delegated.reason})`
        findings.push(finding({ severity, code: 'private-domain-actor-mismatch', repo: repoName,
          message: `${repoName}: private domain repo is owned by ${repo.ownerActor}, but current actor is ${current.actorId}${note}`,
          details: { delegationReason: delegated.reason } }))
      }
    }
  }
  return findings
}

/**
 * The index a pre-commit hook is judging. Git names it in GIT_INDEX_FILE (a
 * temporary index under `git commit -a` or `git commit <paths>`, a linked
 * worktree's own index, or `.git/index` relative to the work tree's top) and
 * runs the hook at that top, though a chained hook may have moved. The work
 * tree is found by Git's own discovery from where the hook runs; the hook's
 * GIT_DIR is not used, because in a linked worktree Git exports it without a
 * work tree, which would make any subdirectory look like the top. A work tree
 * discovery cannot find is unresolved, and blocks. Returns null when no index
 * is named.
 */
export function hookIndexFromEnvironment({ env = process.env, cwd = process.cwd(), gitExecutable = 'git' } = {}) {
  const named = typeof env.GIT_INDEX_FILE === 'string' ? env.GIT_INDEX_FILE : ''
  if (!named) return null
  const workTree = gitPathOutput(cwd, ['rev-parse', '--show-toplevel'], sanitizedGitEnvironment(), gitExecutable)
  const commonDir = gitPathOutput(cwd, ['rev-parse', '--git-common-dir'], sanitizedGitEnvironment(), gitExecutable)
  return { workTree, indexFile: path.resolve(workTree ?? cwd, named), commonDir }
}

function gitPathOutput(cwd, args, env, gitExecutable = 'git') {
  const result = spawnSync(gitExecutable, ['-C', cwd, ...args], { encoding: 'utf8', env })
  const output = result.status === 0 ? String(result.stdout ?? '').replace(/\r?\n$/, '') : ''
  return output ? nativeRealPath(path.resolve(cwd, output)) : null
}

// The file system's own spelling of a path, so a configured path that differs
// only in case (macOS, Windows) still names the same repo.
function nativeRealPath(value) {
  try {
    return fs.realpathSync.native(path.resolve(value))
  } catch {
    return path.resolve(value)
  }
}

/**
 * Where each managed repo's staged state is read. The repo the hook is
 * committing is read from the hook's work tree and index: the managed repo
 * configured at that work tree, or the one managed repo sharing its Git
 * directory (a linked worktree of it). Every other repo is read as configured.
 * When an index is named but no single managed repo is being committed, the
 * guard cannot tell what it is judging, and says so.
 */
function stagedTargets(project, hookIndex, gitExecutable = 'git') {
  const repos = managedRepos(project)
  const targets = new Map(repos.map((repo) => [repo, { root: repo.path, indexFile: null }]))
  if (!hookIndex) return { targets, unresolved: null }
  let committing = hookIndex.workTree ? repos.filter((repo) => repo.path && nativeRealPath(repo.path) === hookIndex.workTree) : []
  if (committing.length === 0 && hookIndex.commonDir) {
    committing = repos.filter((repo) => repo.path && fs.existsSync(repo.path)
      && gitPathOutput(repo.path, ['rev-parse', '--git-common-dir'], sanitizedGitEnvironment(), gitExecutable) === hookIndex.commonDir)
  }
  if (committing.length !== 1) return { targets, unresolved: hookIndex.workTree ?? '(an unresolved work tree)' }
  targets.set(committing[0], { root: hookIndex.workTree, indexFile: hookIndex.indexFile })
  return { targets, unresolved: null }
}

const WORKING_TREE_PREFIX = 'atelier-working-tree-index-'
const WORKING_TREE_OWNER = 'owner.pid'
const WORKING_TREE_NAME = /^atelier-working-tree-index-[A-Za-z0-9]{6}$/
// A directory is only treated as abandoned once its owner file is this old, so
// a run in another PID namespace sharing this temporary folder (a container
// with /tmp mounted in) is never removed mid-check.
const WORKING_TREE_ABANDON_MS = 60 * 60 * 1000

// A run killed by a signal cannot clean up after itself. The next run removes
// what such runs left: only directories with this prefix that this user owns,
// that have the exact mkdtemp name shape, carry a well-formed owner file at
// least an hour old, and whose owner process no longer exists. Nothing else in
// the temporary folder is touched. A run killed before writing its owner file,
// or left by an older version, is never removed.
function removeAbandonedWorkingTreeIndexes() {
  const temporary = os.tmpdir()
  let names
  try {
    names = fs.readdirSync(temporary)
  } catch {
    return
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null
  for (const name of names) {
    if (!WORKING_TREE_NAME.test(name)) continue
    const dir = path.join(temporary, name)
    try {
      const stat = fs.lstatSync(dir)
      if (!stat.isDirectory() || (uid !== null && stat.uid !== uid)) continue
      const owner = fs.lstatSync(path.join(dir, WORKING_TREE_OWNER))
      if (!owner.isFile() || Date.now() - owner.mtimeMs < WORKING_TREE_ABANDON_MS) continue
      const text = fs.readFileSync(path.join(dir, WORKING_TREE_OWNER), 'utf8')
      if (!/^[1-9][0-9]{0,9}\n$/.test(text)) continue
      const pid = Number(text)
      if (pid === process.pid) continue
      try {
        process.kill(pid, 0)
        continue // still running
      } catch (error) {
        if (error?.code !== 'ESRCH') continue
      }
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Unreadable or already gone: leave it.
    }
  }
}

/**
 * Working-tree targets (RFC-0001 phase 3): each managed repo is judged through
 * a temporary copy of its index with every tracked, changed and untracked
 * non-ignored file added, so the staged checks see the working tree. Blobs go
 * to a temporary object directory that reads the repository's store as an
 * alternate, Git takes no optional locks and never fetches lazily, so the real
 * index, object store and network are untouched. Everything temporary is
 * removed by cleanup(), on a throw here, or when the process exits normally;
 * what a run killed by a signal leaves is removed by the next run.
 */
function workingTreeTargets(project, gitExecutable = 'git') {
  const repos = managedRepos(project)
  const targets = new Map()
  const failures = []
  const dirs = []
  const releases = []
  const cleanup = () => {
    process.removeListener('exit', cleanup)
    for (const release of releases.splice(0)) release()
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  }
  process.on('exit', cleanup)
  removeAbandonedWorkingTreeIndexes()
  const quiet = { ...sanitizedGitEnvironment(), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' }
  try {
    for (const repo of repos) {
      if (!repo.path || !fs.existsSync(path.join(repo.path, '.git'))) {
        targets.set(repo, { root: repo.path, indexFile: null })
        continue
      }
      const realIndex = gitPathOutput(repo.path, ['rev-parse', '--git-path', 'index'], quiet, gitExecutable)
      const realObjects = gitPathOutput(repo.path, ['rev-parse', '--git-path', 'objects'], quiet, gitExecutable)
      if (!realObjects) {
        failures.push({ repo, reason: 'working-tree-index-failed' })
        targets.set(repo, { root: repo.path, indexFile: null, skip: true })
        continue
      }
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), WORKING_TREE_PREFIX))
      dirs.push(dir)
      fs.writeFileSync(path.join(dir, WORKING_TREE_OWNER), `${process.pid}\n`, { flag: 'wx', mode: 0o600 })
      const indexFile = path.join(dir, 'index')
      const objectDir = path.join(dir, 'objects')
      fs.mkdirSync(objectDir)
      if (realIndex && fs.existsSync(realIndex)) fs.copyFileSync(realIndex, indexFile)
      const alternate = /["\\:;]/.test(realObjects) ? `"${realObjects.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : realObjects
      const extra = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_OBJECT_DIRECTORY: objectDir, GIT_ALTERNATE_OBJECT_DIRECTORIES: alternate }
      releases.push(registerIndexEnvironment(indexFile, extra))
      // Write the temporary index whole: a split index would add a shared index
      // file to the real .git, and fsmonitor or the untracked cache could update it.
      const added = spawnSync(gitExecutable, ['-C', repo.path, '-c', 'core.splitIndex=false', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', 'add', '--all', '--', '.'], { encoding: 'utf8', env: { ...sanitizedGitEnvironment(), GIT_INDEX_FILE: indexFile, ...extra } })
      if (added.status !== 0) {
        failures.push({ repo, reason: 'working-tree-index-failed' })
        targets.set(repo, { root: repo.path, indexFile: null, skip: true })
        continue
      }
      targets.set(repo, { root: repo.path, indexFile })
    }
  } catch (error) {
    cleanup()
    throw error
  }
  return { targets, failures, cleanup }
}

function stagedPathsResult(targets, { gitExecutable = 'git', artifactContext = null } = {}) {
  const paths = []
  const failures = []
  for (const [repo, target] of targets) {
    if (!target.root || !fs.existsSync(path.join(target.root, '.git'))) {
      failures.push({ repo, reason: 'configured-path-absent-or-not-git' })
      continue
    }
    // NUL-separated names are exact: a quoted name could never match a forbidden-path glob.
    const result = artifactGitOutput(target.root, ['diff', '--cached', '--name-only', '-z', '--no-relative', '--no-renames', '--diff-filter=ACMRT'], { gitExecutable, indexFile: target.indexFile, maxBuffer: CHECK_AGGREGATE_MAX_BYTES, artifactContext })
    if (!result.ok || (result.stdout && !result.stdout.endsWith('\0'))) {
      failures.push({ repo, reason: result.code ?? 'unterminated-staged-path-evidence' })
      continue
    }
    for (const rel of result.stdout.split('\0').filter(Boolean)) {
      paths.push({ repo: repo.name, repoRoot: target.root, path: normalize(rel) })
    }
  }
  return { paths, failures }
}

export function stagedPathsForProject(project, { gitExecutable = 'git', hookIndex = null } = {}) {
  const { targets, unresolved } = stagedTargets(project, hookIndex, gitExecutable)
  const result = stagedPathsResult(targets, { gitExecutable })
  if (unresolved) throw new Error('the committing repository could not be resolved; staged paths are incomplete')
  if (result.failures.length) throw new Error('staged paths could not be listed completely')
  return result.paths
}

function forbiddenPathFindings({ policy, stagedPaths }) {
  const patterns = [...DEFAULT_FORBIDDEN_PATHS, ...asArray(policy.forbiddenPaths)]
  const findings = []
  const severity = 'error'
  for (const item of stagedPaths) {
    const matched = patterns.find((pattern) => matchesPathPattern(pattern, item.path))
    if (matched) {
      findings.push(finding({ severity, code: 'forbidden-path-staged', repo: item.repo, path: item.path, message: `${item.repo}/${item.path}: staged path is protected by boundary policy pattern ${matched}` }))
    }
  }
  return findings
}

function unquoteValue(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/,$/, '')
    .trim()
  const quoted = text.match(/^(["'])(.*)\1$/)
  return quoted ? quoted[2] : text
}

export function semanticFieldOnLine(line) {
  if (!SEMANTIC_FIELD_RE.test(line)) return null
  const assignment = line.match(SEMANTIC_ASSIGNMENT_RE)
  if (assignment) {
    return { field: assignment[1].toLowerCase().replace(/^kg\./, ''), value: unquoteValue(assignment[2]), raw: line.trim() }
  }
  // A boundary field is always declared as `field: value` in front matter and in sidecar
  // JSON. A bare mention with no colon is prose, not a declaration.
  if (!line.includes(':')) return null
  return { field: null, value: null, raw: line.trim() }
}

// A hunk cannot establish the quote/comment state at its first line. Every literal boundary assignment therefore
// remains a review signal, including examples inside quoted text. A plain mention is not an assignment. Keep the
// whole suffix: trimming a partial collection or comment could misread it as the private initialization default.
function semanticFieldsOnLine(line) {
  const raw = String(line).trim()
  const values = []
  const match = raw.match(/(?:^|[^\w.])["']?(kg\.audience|audience|handling|sensitivity|data_boundary)["']?\s*:/i)
  if (match) values.push({ field: match[1].toLowerCase().replace(/^kg\./, ''), value: unquoteValue(raw.slice(match.index + match[0].length)), raw })
  // Complete escaped JSON keys add signals without guessing the document context or changing the legacy helper.
  for (const escaped of raw.matchAll(/("(?:\\.|[^"\\])*")\s*:/g)) {
    if (!escaped[1].includes('\\')) continue
    try {
      const field = JSON.parse(escaped[1]).toLowerCase().replace(/^kg\./, '')
      if (['audience', 'handling', 'sensitivity', 'data_boundary'].includes(field)) {
        values.push({ field, value: unquoteValue(raw.slice(escaped.index + escaped[0].length)), raw })
        break
      }
    } catch { /* Invalid quoted key text has no decoded field identity. */ }
  }
  return values
}

function isInitializationDefault(field, value) {
  const defaults = SEMANTIC_INITIALIZATION_DEFAULTS[field]
  return Array.isArray(defaults) && defaults.includes(value)
}

/** Diff sections with their hunks, read by the same parser as the content scan. */
export function diffFileSections(diff) {
  return parseDiffSections(diff, { detail: true }).map((section) => ({
    path: section.path,
    hunks: section.hunks,
    lines: section.lines,
    incomplete: section.incomplete,
  }))
}

export function semanticChangesInFile(file) {
  const changes = []
  for (const hunk of file.hunks ?? []) {
    const pending = hunk.removed.flatMap(semanticFieldsOnLine)
    for (const entry of hunk.added.flatMap(semanticFieldsOnLine)) {
      const index = pending.findIndex((item) => item.field === entry.field)
      const prior = index === -1 ? null : pending.splice(index, 1)[0]
      if (prior) {
        changes.push(entry.field ? `${entry.field} changed from "${prior.value}" to "${entry.value}"` : `boundary line changed to "${entry.raw}"`)
      } else if (!entry.field || !isInitializationDefault(entry.field, entry.value)) {
        changes.push(entry.field ? `${entry.field} introduced as "${entry.value}"` : `boundary line introduced: "${entry.raw}"`)
      }
    }
    for (const entry of pending) {
      changes.push(entry.field ? `${entry.field} removed (was "${entry.value}")` : `boundary line removed: "${entry.raw}"`)
    }
  }
  return changes
}

function semanticDiffFindings({ targets, gitExecutable = 'git', artifactContext = null }) {
  const findings = []
  const severity = 'error'
  for (const [repo, target] of targets) {
    if (!target.root || !fs.existsSync(path.join(target.root, '.git'))) {
      findings.push(unscannableRepoFinding(repo, 'configured path is absent or is not a Git checkout'))
      continue
    }
    // --text: a document declared binary, or holding a NUL byte, still has its fields read.
    const result = artifactGitOutput(target.root, [...canonicalDiffArgs(['--cached'], ['--text', '--no-renames']), '--', '*.md', '*.kg.json'], { gitExecutable, indexFile: target.indexFile, maxBuffer: CHECK_AGGREGATE_MAX_BYTES, artifactContext })
    if (!result.ok) {
      findings.push(unscannableRepoFinding(repo, 'git diff --cached failed'))
      continue
    }
    if (!result.stdout.trim()) continue
    for (const file of diffFileSections(result.stdout)) {
      if (file.incomplete) {
        findings.push(finding({
          severity,
          code: 'semantic-field-scan-incomplete',
          repo: repo.name,
          path: file.path,
          message: `${repo.name}/${file.path ?? '(unknown path)'}: the staged diff could not be read, so its semantic fields were not checked`,
          details: { reason: file.incomplete },
        }))
        continue
      }
      const changes = semanticChangesInFile(file)
      if (!changes.length) continue
      // The marker has to be added in the same file's diff as the change it approves:
      // a marker elsewhere in the commit, a removed one, or one in a file name approves nothing.
      const artifact = artifactContext?.profile.artifacts.some(item => item.repo === repo.name && item.path === file.path)
      if (!artifact && file.hunks.some((hunk) => hunk.added.some((line) => REVIEW_MARKER_RE.test(line)))) continue
      const reportedChanges = artifact ? ['declared artifact contains semantic field changes; values redacted'] : changes
      const label = `${repo.name}/${file.path ?? '(unknown path)'}`
      findings.push(
        finding({
          severity,
          code: 'semantic-field-change-needs-review',
          repo: repo.name,
          path: file.path,
          message: artifact ? `${label}: declared artifact semantic changes require source-owner review; values redacted` : `${label}: ${reportedChanges.join('; ')} — add an Atelier-Boundary-Review: approved marker to this file's diff`,
          details: { changes: reportedChanges },
        }),
      )
    }
  }
  return findings
}

function stagedContentFindings({ policy, targets, gitExecutable = 'git', artifactCoverage = [], artifactContext = null }) {
  const rules = resolveContentRules(policy)
  const exceptions = asArray(policy?.contentRuleExceptions)
  const findings = []
  let totalBytes = 0
  for (const [repo, target] of targets) {
    if (!target.root || !fs.existsSync(path.join(target.root, '.git'))) {
      findings.push(unscannableRepoFinding(repo, 'configured path is absent or is not a Git checkout'))
      continue
    }
    const result = scanStagedRepository({ repoRoot: target.root, rules, exceptions, repo: repo.name, gitExecutable, indexFile: target.indexFile, artifactContext })
    findings.push(...result.findings, ...result.diagnostics)
    totalBytes += result.bytes
    if (!artifactContext && totalBytes > CHECK_AGGREGATE_MAX_BYTES) {
      findings.push(finding({
        severity: 'error',
        code: 'content-scan-incomplete',
        repo: repo.name,
        message: `staged evidence exceeds the ${CHECK_AGGREGATE_MAX_BYTES}-byte aggregate limit`,
      }))
      break
    }
  }
  if (artifactContext && !artifactContext.failed) artifactCoverage.push(...artifactContext.coverage)
  return findings
}

function realPath(value) {
  try {
    return fs.realpathSync(path.resolve(value))
  } catch {
    return path.resolve(value)
  }
}

// Matched through realpath: a workspace reached via a symlink (a macOS temp dir, a
// linked checkout) otherwise fails to match its own configured path, and the guard
// silently judges nothing.
function repoForCwd(project, cwd) {
  const resolved = realPath(cwd)
  return (
    managedRepos(project).find((repo) => {
      if (!repo.path) return false
      const repoPath = realPath(repo.path)
      return resolved === repoPath || resolved.startsWith(`${repoPath}${path.sep}`)
    }) ?? null
  )
}

/**
 * Judge only what is being pushed. The whole-tree view lives in `boundary audit`,
 * which reports without blocking, so an accepted usage elsewhere in the repo can
 * never strand unrelated work on the machine.
 */
export function checkPushContent({ project, policy, repo, updates, remote = null, cwd = process.cwd(), gitRunner = spawnSync } = {}) {
  const target = repo ?? repoForCwd(project, cwd)
  if (!target) {
    // Fail closed. This hook is only installed into managed repos, so failing to
    // identify one means the guard would judge nothing — a silent no-op is the
    // failure mode this whole guard exists to avoid.
    const unresolved = finding({
      code: 'push-check-repo-unresolved',
      repo: null,
      message: `${cwd} is not a repo declared in ${project?.configPath ?? 'the project config'}; the push guard cannot tell what it is judging`,
    })
    return { ok: false, repo: null, findings: [unresolved], errors: [unresolved], warnings: [] }
  }
  const rules = resolveContentRules(policy)
  const exceptions = asArray(policy?.contentRuleExceptions)
  if (policy?.schema !== BOUNDARY_POLICY_SCHEMA && validateBoundaryPolicy(policy, project).length) {
    const errors = [{ severity: 'error', code: 'boundary-policy-invalid', message: 'boundary artifact policy or schema is unsupported' }]
    return { ok: false, findings: errors, errors, warnings: [] }
  }
  const artifactContext = artifactPolicySchema(policy) ? createArtifactScanContext(policy.artifactScan, rules, artifactExceptionOptions(policy)) : null
  const findings = []
  let totalBytes = 0
  for (const update of updates) {
    if (artifactContext?.failed) break
    const result = scanPushUpdate({ repoRoot: target.path, update, rules, exceptions, repo: target.name, remote, gitRunner, maxBytes: CHECK_AGGREGATE_MAX_BYTES - totalBytes, aggregateLimitBytes: CHECK_AGGREGATE_MAX_BYTES, artifactContext })
    findings.push(...result.findings, ...result.diagnostics)
    totalBytes += result.bytes
    // The per-commit scan reports its own budget refusal; say it once.
    if (result.diagnostics.some((item) => item.details?.reason === 'push-evidence-too-large')) break
    if (!artifactContext && totalBytes > CHECK_AGGREGATE_MAX_BYTES) {
      findings.push(finding({
        severity: 'error',
        code: 'content-scan-incomplete',
        repo: target.name,
        message: `push evidence exceeds the ${CHECK_AGGREGATE_MAX_BYTES}-byte aggregate limit; push it in smaller parts`,
        details: { reason: 'push-evidence-too-large', limitBytes: CHECK_AGGREGATE_MAX_BYTES },
      }))
      break
    }
  }
  if (artifactContext?.failed) findings.push(finding({ severity: 'error', code: 'content-scan-incomplete', repo: target.name, message: 'shared artifact context failed; push coverage is incomplete', details: { reason: 'artifact-context-failed' } }))
  const errors = findings.filter((item) => item.severity === 'error')
  return { ok: errors.length === 0, repo: target.name, updates, findings, errors, warnings: findings.filter((item) => item.severity !== 'error'), ...(artifactContext ? { artifactCoverage: artifactContext.coverage, artifactWorkBytes: artifactContext.workBytes } : {}) }
}

export function auditContentRules({ project, policy, source = 'working-tree' } = {}) {
  const rules = resolveContentRules(policy)
  const exceptions = asArray(policy?.contentRuleExceptions)
  const findings = []
  const diagnostics = []
  for (const repo of managedRepos(project)) {
    if (!repo.path || !fs.existsSync(path.join(repo.path, '.git'))) {
      diagnostics.push(unscannableRepoFinding(repo, 'configured path is absent or is not a Git checkout'))
      continue
    }
    const result = scanTree(repo.path, { rules, exceptions, repo: repo.name, source })
    findings.push(...result.findings)
    diagnostics.push(...result.diagnostics)
  }
  const accepted = []
  for (const repo of managedRepos(project)) {
    for (const exception of exceptions) {
      if (firstString(exception?.repo) !== repo.name) continue
      accepted.push({ repo: repo.name, rule: exception.rule, paths: exception.paths, reason: exception.reason })
    }
  }
  return { schema: BOUNDARY_POLICY_SCHEMA, source, findings, diagnostics, accepted }
}

function unscannableRepoFinding(repo, reason) {
  return finding({
    severity: 'error',
    code: 'repo-unscannable',
    repo: repo?.name ?? null,
    message: `${repo?.name ?? '(unnamed repo)'} cannot be scanned: ${reason}`,
  })
}

function promotionRecords(project, policy) {
  const recordsPath = firstString(policy?.promotion?.recordsPath)
  if (!recordsPath) return []
  const abs = resolvePathValue(recordsPath, project.configDir)
  if (!abs || !fs.existsSync(abs)) return []
  return fs
    .readFileSync(abs, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return { invalid: true, line }
      }
    })
}

function promotionFindings({ policy, project, graph }) {
  if (!policy?.promotion?.requiresGitPromote) return []
  const records = promotionRecords(project, policy)
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]))
  const recordKeys = new Set(records.filter((record) => !record.invalid).map((record) => `${record.source?.repo}:${record.source?.kgId}->${record.target?.repo}:${record.target?.kgId}`))
  const findings = []
  const severity = severityFor(policy)
  for (const node of graph.nodes) {
    const targetRepo = repoPolicy(policy, node.repo)
    if (!targetRepo || targetRepo.kind === 'private_domain') continue
    for (const sourceId of asArray(node.relations?.supersedes)) {
      const sourceNode = nodeById.get(sourceId)
      if (!sourceNode) continue
      const sourceRepo = repoPolicy(policy, sourceNode.repo)
      if (sourceRepo?.kind !== 'private_domain') continue
      const key = `${sourceNode.repo}:${sourceNode.id}->${node.repo}:${node.id}`
      if (!recordKeys.has(key)) {
        findings.push(finding({ severity, code: 'git-promote-required', repo: node.repo, path: node.path, node: node.id, message: `${node.repo}/${node.path}: promotion from private ${sourceNode.id} requires git.promote record` }))
      }
    }
  }
  for (const [index, record] of records.entries()) {
    if (record.invalid) {
      findings.push(finding({ severity, code: 'git-promote-record-invalid-json', message: `git.promote record ${index + 1} is invalid JSON` }))
    } else if (record.schema && record.schema !== PROMOTE_EVENT_SCHEMA && !LEGACY_PROMOTE_EVENT_SCHEMAS.has(record.schema)) {
      findings.push(finding({ severity, code: 'git-promote-record-invalid-schema', message: `git.promote record ${index + 1} has invalid schema ${record.schema}` }))
    } else if (record.event?.type !== 'git.promote' || record.event?.revocable !== false) {
      findings.push(finding({ severity, code: 'git-promote-record-invalid', message: `git.promote record ${index + 1} must be durable and non-revocable` }))
    }
  }
  return findings
}

export function checkBoundaryPolicy({ project, policy, staged = false, stagedOnly = false, workingTree = false, actor = null, gitExecutable = 'git', allowNetworkActorResolution = true, allowHistoryActorResolution = false, forceActorErrors = false, delegations = null, ownerKeys = null, now = Date.now(), hookIndex = null } = {}) {
  const validationErrors = validateBoundaryPolicy(policy, project)
  // Invalid successor configuration cannot disable redaction and then inspect
  // member-derived semantic values through the legacy document scanner.
  if (validationErrors.length && policy?.schema !== BOUNDARY_POLICY_SCHEMA) {
    const errors = [finding({ severity: 'error', code: 'boundary-policy-invalid', message: 'boundary artifact policy or schema is unsupported' })]
    return { ok: false, schema: artifactPolicySchema(policy) ? policy.schema : BOUNDARY_POLICY_SCHEMA, mode: null, graphCounts: null, artifactCoverage: [], findings: errors, errors, warnings: [] }
  }
  let graph = null
  const artifactCoverage = []
  const artifactContext = !validationErrors.length && artifactPolicySchema(policy) ? createArtifactScanContext(policy.artifactScan, resolveContentRules(policy), artifactExceptionOptions(policy)) : null
  const findings = validationErrors.map((message) => finding({ severity: 'error', code: 'boundary-policy-invalid', message }))
  if (!stagedOnly) {
    graph = buildGraph(project)
    findings.push(...graph.errors.map((message) => finding({ severity: 'error', code: 'knowledge-graph-invalid', message })))
    for (const node of graph.nodes ?? []) findings.push(...nodePlacementFindings({ node, policy }))
    findings.push(...promotionFindings({ policy, project, graph }))
  }
  // Delegations come from their own document, never from the policy. An invalid
  // document is an error and grants nothing.
  const delegationErrors = delegations == null ? [] : validateDelegationsDocument(delegations, policy)
  findings.push(...delegationErrors.map((message) => finding({ severity: 'error', code: 'boundary-delegations-invalid', message })))
  const delegationList = delegations != null && !delegationErrors.length ? delegations.delegations : []
  // A staged check is the commit path (the installed pre-commit hook runs it).
  const operation = staged ? 'pre-commit' : 'boundary-check'
  findings.push(...actorFindings({ policy, project, actor, gitExecutable, allowNetworkActorResolution, allowHistoryActorResolution, forceActorErrors, operation, delegations: delegationList, ownerKeys, now }))
  if (workingTree && !staged) {
    const { targets: allTargets, failures, cleanup } = workingTreeTargets(project, gitExecutable)
    try {
      findings.push(...failures.map(({ repo, reason }) => unscannableRepoFinding(repo, `working tree could not be read (${reason})`)))
      const targets = new Map([...allTargets].filter(([, target]) => !target.skip))
      const listed = stagedPathsResult(targets, { gitExecutable, artifactContext })
      findings.push(...listed.failures.map(({ repo, reason }) => unscannableRepoFinding(repo, `working-tree paths could not be listed (${reason})`)))
      findings.push(...forbiddenPathFindings({ policy, stagedPaths: listed.paths }))
      findings.push(...semanticDiffFindings({ targets, gitExecutable, artifactContext }))
      if (!validationErrors.length || !artifactPolicySchema(policy)) findings.push(...stagedContentFindings({ policy, targets, gitExecutable, artifactCoverage, artifactContext }))
    } finally {
      cleanup()
    }
  }
  if (staged) {
    const { targets, unresolved } = stagedTargets(project, hookIndex, gitExecutable)
    if (unresolved) {
      findings.push(finding({
        code: 'pre-commit-repo-unresolved',
        message: `${unresolved} is not a repo declared in ${project?.configPath ?? 'the project config'}, or several declared repos share its Git directory; the pre-commit guard cannot tell what is being committed`,
      }))
    }
    const listed = stagedPathsResult(targets, { gitExecutable, artifactContext })
    findings.push(...listed.failures.map(({ repo, reason }) => unscannableRepoFinding(repo, `staged paths could not be listed (${reason})`)))
    findings.push(...forbiddenPathFindings({ policy, stagedPaths: listed.paths }))
    findings.push(...semanticDiffFindings({ targets, gitExecutable, artifactContext }))
    if (!validationErrors.length || !artifactPolicySchema(policy)) findings.push(...stagedContentFindings({ policy, targets, gitExecutable, artifactCoverage, artifactContext }))
  }
  if (artifactContext?.failed) findings.push(finding({ severity: 'error', code: 'content-scan-incomplete', message: 'shared artifact context failed; staged coverage is incomplete', details: { reason: 'artifact-context-failed' } }))
  const errors = findings.filter((item) => item.severity === 'error')
  const warnings = findings.filter((item) => item.severity !== 'error')
  return {
    ok: errors.length === 0,
    mode: policy?.mode ?? null,
    schema: policy?.schema ?? BOUNDARY_POLICY_SCHEMA,
    ...(artifactPolicySchema(policy) ? { artifactCoverage } : {}),
    graphCounts: graph?.counts ?? null,
    findings,
    errors,
    warnings,
  }
}

// extraFindings lets a command layer add findings from areas this core module
// may not import (for example opt-in knowledge constraints). Each is a finding
// object; an error-severity one fails the check.
export function runBoundaryCheckCommand(argv = process.argv.slice(2), { extraFindings = [] } = {}) {
  const args = parseArgs(argv)
  const staged = Boolean(args.staged)
  const stagedOnly = Boolean(args['staged-only'])
  const workingTree = Boolean(args['working-tree'])
  const offline = Boolean(args.offline)
  const json = Boolean(args.json)
  if (workingTree && (staged || stagedOnly)) {
    console.error('boundary check: --working-tree cannot be combined with --staged or --staged-only')
    process.exitCode = 2
    return
  }
  const project = commandProject({ argv })
  const loaded = loadBoundaryPolicy(project)
  const missingFindings = loaded.errors?.map((message) => finding({ code: 'boundary-policy-missing', message })) ?? []
  const sidecar = loaded.ok ? loadDelegationsFile(delegationsPathFor(loaded.policyPath)) : { present: false, document: null, errors: [] }
  const sidecarFindings = sidecar.errors.map((message) => finding({ code: 'boundary-delegations-invalid', message }))
  // Owner keys are read only when a delegations document exists.
  const ownerKeys = sidecar.present && sidecar.document ? ownerKeysForCommand() : null
  let report = loaded.ok
    ? checkBoundaryPolicy({ project, policy: loaded.policy, staged, stagedOnly, workingTree, actor: firstString(args.actor), delegations: sidecar.document, ownerKeys, hookIndex: staged ? hookIndexFromEnvironment() : null, ...(offline ? { allowNetworkActorResolution: false } : {}) })
    : { ok: false, mode: null, schema: BOUNDARY_POLICY_SCHEMA, graphCounts: null, findings: missingFindings, errors: missingFindings, warnings: [] }
  if (sidecarFindings.length) report = { ...report, ok: false, findings: [...sidecarFindings, ...report.findings], errors: [...sidecarFindings, ...report.errors] }
  const extra = (Array.isArray(extraFindings) ? extraFindings : []).map((item) => finding(item))
  if (extra.length) {
    const extraErrors = extra.filter((item) => item.severity === 'error')
    const extraWarnings = extra.filter((item) => item.severity !== 'error')
    report = {
      ...report,
      ok: report.ok && extraErrors.length === 0,
      findings: [...report.findings, ...extra],
      errors: [...(report.errors ?? []), ...extraErrors],
      warnings: [...(report.warnings ?? []), ...extraWarnings],
    }
  }

  if (json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    const label = report.ok ? 'passed' : 'failed'
    console.log(`[boundary:check] ${label} · ${report.errors.length ?? report.findings.filter((item) => item.severity === 'error').length} errors · ${report.warnings.length ?? report.findings.filter((item) => item.severity !== 'error').length} warnings`)
    const { shown, hidden } = printedFindings(report.findings)
    for (const item of shown) console.log(`${item.severity ?? 'error'} ${item.code}: ${item.message}`)
    if (hidden) console.log(`${hidden} more not shown; --json lists every finding`)
  }
  // Let queued stdout drain before the command process exits, including a complete JSON report through a pipe.
  process.exitCode = report.ok ? 0 : 1
}

export function installBoundaryHooks({ project, force = false } = {}) {
  const installed = []
  const skipped = []
  for (const repo of managedRepos(project)) {
    if (!repo.path || !fs.existsSync(path.join(repo.path, '.git'))) continue
    const hooksDir = gitHooksDir(repo.path)
    fs.mkdirSync(hooksDir, { recursive: true })
    for (const hookName of ['pre-commit', 'pre-push']) {
      const hookPath = path.join(hooksDir, hookName)
      const existing = fs.existsSync(hookPath) ? fs.readFileSync(hookPath, 'utf8') : ''
      const script = boundaryHookScript(project.configPath, hookName, repo.path)
      if (existing && !existing.includes('MNSTRY_ATELIER_BOUNDARY_GUARD') && !force) {
        const sidecar = `${hookPath}.mnstry-atelier-boundary`
        fs.writeFileSync(sidecar, script)
        fs.chmodSync(sidecar, 0o755)
        skipped.push({ repo: repo.name, hook: hookName, path: hookPath, sidecar })
        continue
      }
      fs.writeFileSync(hookPath, script)
      fs.chmodSync(hookPath, 0o755)
      installed.push({ repo: repo.name, hook: hookName, path: hookPath })
    }
  }
  return { installed, skipped }
}

function gitHooksDir(repoPath) {
  const result = spawnSync('git', ['-C', repoPath, 'rev-parse', '--git-path', 'hooks'], { encoding: 'utf8' })
  if (result.status !== 0 || !result.stdout.trim()) throw new Error(`cannot resolve Git hooks directory for ${repoPath}`)
  const value = result.stdout.trim()
  return path.isAbsolute(value) ? value : path.resolve(repoPath, value)
}

function shellSingleQuote(value) {
  const text = String(value ?? '')
  if (!text || /[\0\r\n]/.test(text)) throw new Error('project config path contains unsupported control characters')
  return `'${text.replaceAll("'", `'"'"'`)}'`
}

export function boundaryHookScript(projectConfigPath, hookName, repoPath) {
  const relativeConfigPath = projectConfigPath && repoPath ? path.relative(repoPath, projectConfigPath) : null
  const configLivesInRepo = relativeConfigPath && relativeConfigPath !== '..' && !relativeConfigPath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeConfigPath)
  const portableRelativeConfig = configLivesInRepo ? relativeConfigPath.replaceAll(path.sep, '/') : null
  const configSetup = configLivesInRepo
    ? `ATELIER_HOOK_REPO_ROOT="$(git rev-parse --show-toplevel)"
ATELIER_HOOK_PROJECT_CONFIG="$ATELIER_HOOK_REPO_ROOT"/${shellSingleQuote(portableRelativeConfig)}`
    : ''
  const config = configLivesInRepo
    ? '--project-config="$ATELIER_HOOK_PROJECT_CONFIG"'
    : projectConfigPath
      ? `--project-config=${shellSingleQuote(projectConfigPath)}`
      : ''
  // pre-push reads the ref updates git writes to stdin and judges only that range;
  // pre-commit judges the staged diff. Neither scans the whole tree — that view is
  // `atelier boundary audit`, which reports without blocking.
  const invocation = hookName === 'pre-push' ? `boundary push-check ${config} --remote="\${1:-}"` : `boundary check --staged ${config}`
  return `#!/usr/bin/env bash
# MNSTRY_ATELIER_BOUNDARY_GUARD ${hookName}
set -euo pipefail
${configSetup}
if command -v atelier >/dev/null 2>&1; then
  exec atelier ${invocation}
elif [ -x "./node_modules/.bin/atelier" ]; then
  exec ./node_modules/.bin/atelier ${invocation}
elif command -v mnstry-atelier >/dev/null 2>&1; then
  exec mnstry-atelier ${invocation}
elif [ -x "./node_modules/.bin/mnstry-atelier" ]; then
  exec ./node_modules/.bin/mnstry-atelier ${invocation}
elif [ -n "\${MNSTRY_ATELIER_PACKAGE_ROOT:-}" ]; then
  exec node "$MNSTRY_ATELIER_PACKAGE_ROOT/bin/mnstry-atelier.mjs" ${invocation}
else
  echo "Atelier boundary guard is not installed on PATH" >&2
  exit 1
fi
`
}

export function runBoundaryPushCheckCommand(argv = process.argv.slice(2), { stdin = readBoundaryPushInput() } = {}) {
  const args = parseArgs(argv)
  const project = commandProject({ argv })
  const loaded = loadBoundaryPolicy(project)
  if (!loaded.ok) {
    console.error(loaded.errors.join('\n'))
    process.exit(1)
  }
  const input = stdin && typeof stdin === 'object' && Object.hasOwn(stdin, 'ok')
    ? stdin
    : { ok: true, text: String(stdin ?? '') }
  if (!input.ok) {
    console.error('[boundary:push-check] could not read pre-push ref updates')
    process.exit(1)
  }
  const parsed = parsePushRefInput(input.text)
  if (!parsed.ok) {
    console.error(`[boundary:push-check] invalid pre-push input: ${parsed.issues.join('; ')}`)
    process.exit(1)
  }
  if (parsed.kind === 'empty') {
    console.log('[boundary:push-check] no ref updates on stdin · nothing to judge')
    process.exit(0)
  }
  // The installed hook passes the remote Git names as its first argument.
  const report = checkPushContent({ project, policy: loaded.policy, updates: parsed.updates, remote: firstString(args.remote), cwd: process.cwd() })
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`[boundary:push-check] ${report.ok ? 'passed' : 'blocked'} · ${report.repo ?? 'unknown repo'} · ${report.errors.length} errors · ${report.warnings.length} warnings`)
    const { shown, hidden } = printedFindings(report.findings)
    for (const item of shown) {
      const also = item.commits?.length ? ` (also in commits ${item.commits.map((commit) => commit.slice(0, 12)).join(', ')})` : ''
      console.log(`${item.severity} ${item.rule ?? item.code}: ${item.message}${also}`)
    }
    if (hidden) console.log(`${hidden} more not shown; --json lists every finding`)
    if (!report.ok && report.repo && report.errors.some((item) => item.code === 'content-rule-violation')) {
      console.log('')
      console.log('If this usage is intentional, declare it in the boundary policy:')
      console.log('  contentRuleExceptions: [{ rule, repo, paths: [...], reason: "why this is accepted" }]')
    }
  }
  process.exit(report.ok ? 0 : 1)
}

export function resolveBoundaryAuditSource(args = {}) {
  return args.head ? 'head' : firstString(args.source) || 'working-tree'
}

export function runBoundaryAuditCommand(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const project = commandProject({ argv })
  const loaded = loadBoundaryPolicy(project)
  if (!loaded.ok) {
    console.error(loaded.errors.join('\n'))
    process.exit(1)
  }
  const source = resolveBoundaryAuditSource(args)
  if (!['working-tree', 'head'].includes(source)) {
    console.error('boundary audit --source must be working-tree or head')
    process.exit(1)
  }
  const report = auditContentRules({ project, policy: loaded.policy, source })
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`[boundary:audit] ${report.findings.length} content-rule matches · ${report.diagnostics.length} incomplete reads · ${report.accepted.length} declared exceptions · source ${report.source}`)
    for (const item of report.findings.slice(0, 100)) console.log(`${item.severity} ${item.rule}: ${item.message}`)
    for (const item of report.diagnostics.slice(0, 100)) console.log(`${item.severity} ${item.code}: ${item.message}`)
    for (const item of report.accepted) console.log(`accepted ${item.rule} in ${item.repo} (${item.paths.join(', ')}): ${item.reason}`)
  }
  // Reporting only. A pre-existing accepted usage must never block unrelated work.
  process.exit(0)
}

export function readBoundaryPushInput(reader = () => fs.readFileSync(0, 'utf8')) {
  try {
    return { ok: true, text: reader() }
  } catch {
    return { ok: false, text: '', error: 'stdin-read-failed' }
  }
}

export function runBoundaryInstallHooksCommand(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const project = commandProject({ argv })
  const result = installBoundaryHooks({ project, force: Boolean(args.force) })
  console.log(JSON.stringify({ ok: result.skipped.length === 0, ...result }, null, 2))
  process.exit(result.skipped.length === 0 ? 0 : 1)
}

function parsePromoteArgs(argv) {
  const args = parseArgs(argv)
  const sourceRepo = firstString(args['source-repo'], args.sourceRepo)
  const targetRepo = firstString(args['target-repo'], args.targetRepo)
  const kgId = firstString(args['kg-id'], args.kgId)
  const targetKgId = firstString(args['target-kg-id'], args.targetKgId) || kgId
  const actor = firstString(args.actor, process.env.MNSTRY_ATELIER_ACTOR, process.env.GITHUB_ACTOR, process.env.USER) || 'unknown'
  return { args, sourceRepo, targetRepo, kgId, targetKgId, actor }
}

export function createPromoteEvent({ project, policy, sourceRepo, targetRepo, kgId, targetKgId = kgId, actor }) {
  if (!sourceRepo || !targetRepo || !kgId) throw new Error('promote requires --source-repo, --target-repo, and --kg-id')
  const source = project.repos.find((repo) => repo.name === sourceRepo)
  const target = project.repos.find((repo) => repo.name === targetRepo)
  if (!source) throw new Error(`source repo not configured: ${sourceRepo}`)
  if (!target) throw new Error(`target repo not configured: ${targetRepo}`)
  const sourcePolicy = repoPolicy(policy, sourceRepo)
  const targetPolicy = repoPolicy(policy, targetRepo)
  const sourceCommit = gitHead(source.path)
  const targetCommit = gitHead(target.path)
  return {
    schema: PROMOTE_EVENT_SCHEMA,
    source: {
      repo: sourceRepo,
      repoAccess: sourcePolicy?.readBoundary ?? source.readBoundary ?? 'private',
      kgId,
      audience: 'private',
      commit: sourceCommit,
    },
    target: {
      repo: targetRepo,
      repoAccess: targetPolicy?.readBoundary ?? target.readBoundary ?? 'team',
      kgId: targetKgId,
      audience: 'team',
      commit: targetCommit,
    },
    event: {
      type: 'git.promote',
      actor,
      disclosureClass: 'durable',
      revocable: false,
      recordedAt: new Date().toISOString(),
    },
  }
}

function gitHead(repoPath) {
  try {
    return execFileSync('git', ['-C', repoPath, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return 'unknown'
  }
}

export function runPromoteCommand(argv = process.argv.slice(2)) {
  const parsed = parsePromoteArgs(argv)
  const project = commandProject({ argv })
  const loaded = loadBoundaryPolicy(project)
  if (!loaded.ok) {
    console.error(loaded.errors.join('\n'))
    process.exit(1)
  }
  const event = createPromoteEvent({ project, policy: loaded.policy, ...parsed })
  const recordsPath = firstString(loaded.policy.promotion?.recordsPath)
  if (!recordsPath) {
    console.error('boundary policy promotion.recordsPath is required')
    process.exit(1)
  }
  const abs = resolvePathValue(recordsPath, project.configDir)
  if (parsed.args['dry-run']) {
    console.log(JSON.stringify({ ok: true, dryRun: true, path: abs, event }, null, 2))
    process.exit(0)
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.appendFileSync(abs, `${JSON.stringify(event)}\n`)
  console.log(JSON.stringify({ ok: true, path: abs, event }, null, 2))
}
