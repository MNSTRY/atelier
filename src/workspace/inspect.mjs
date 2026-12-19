import fs from 'node:fs'
import path from 'node:path'
import { commandProject, PROJECT_CONFIG_ENV } from '../project/config.mjs'
import { REPO_ACCESS_SCHEMA, validateRepoAccessConfig } from '../graph/knowledge-graph.mjs'
import { checkAtelierLock } from '../upgrade/upgrade.mjs'
import { inspectInstructionStatus, ROOT_INSTRUCTION_NAMES } from '../instructions/index.mjs'
import { planSkillSync } from '../skills/steward.mjs'
import { buildCanonicalGraph, createGraphFileCache } from '../graph/graph.mjs'
import { contextEligible, digest, inspectKnowledgePlan } from '../knowledge/plan.mjs'
import { readKnowledgePlan } from '../knowledge/workspace.mjs'
import { inspectKnowledgeConstraints, readKnowledgeConstraints } from '../knowledge/constraints.mjs'
import { evaluateKnowledgeQuestions } from '../knowledge/context.mjs'
import { resolveSupersessionChains } from '../knowledge/supersession.mjs'

const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const hash = value => digest(JSON.stringify(value))
const remedies = {
  'project-missing': ['No project selected. Use existing indexes and decisions; do not initialize over existing work.', 'Confirm the intended root or pass --project explicitly.'],
  'project-invalid': ['The selected project could not be validated. Do not substitute another workspace.', 'Check the selected file with atelier config check.'],
  'bindings-missing': ['An enrolled repository is unavailable. Coverage cannot be established.', 'Confirm permitted local bindings with atelier doctor; do not search siblings.'],
  'access-invalid': ['The declared access document is missing or unreadable. Do not retrieve evidence.', 'Review the access file and approved roots with the owner.'],
  'local-state': ['Local state is not ignored by Git. Avoid saving private drafts.', 'Review ignore rules with the owner, then run atelier doctor.'],
  'lock-missing': ['No project lock was found. This executable does not establish project adoption.', 'Confirm the intended package and review atelier lock check.'],
  'lock-drift': ['The installed package or a locked dependency differs from the project.', 'Compare atelier lock check with the intended version. Do not silently rewrite pins.'],
  'profile-incomplete': ['The selected managed instructions or skills are incomplete. Custom host routes remain unverified.', 'Review the active instruction route and preview the selected host’s skill sync. Keep owner edits.'],
  'instructions-missing': ['No supported root instruction file found. An existing dispatcher may still work.', 'Check the actual host entry point. Do not create a second router.'],
  'instructions-invalid': ['Root instructions need review. Do not replace local edits.', 'Inspect atelier instructions status --json and resolve conflicts before syncing.'],
  'instructions-pending': ['An instruction adoption was interrupted. Do not start a second write.', 'Inspect atelier practice status with {} on stdin and review the pending recovery.'],
  'instructions-stale': ['A managed block needs review.', 'Preview atelier workspace integrate for the specific target. Preserve surrounding guidance.'],
  'plan-missing': ['No knowledge plan. Use native search and governing sources; graph indexing alone is not retrieval.', 'If retrieval is wanted, review purpose, scope, decisions, exceptions and unanswered questions with the owner.'],
  'plan-invalid': ['The knowledge plan is invalid or unreadable. Do not replace it with a starter.', 'Check the original file and run atelier knowledge check.'],
  'graph-invalid': ['The current sources could not form a valid graph. Do not use a saved projection as current evidence.', 'Run atelier graph --validate and reconcile the source diagnostics.'],
  'coverage-gaps': ['Some classifications or declared relationships lack coverage.', 'Inspect atelier knowledge check and review gaps, not just counts.'],
  'constraints-invalid': ['Knowledge constraints are invalid, stale or violated.', 'Review atelier knowledge check with the model owner before relying on affected claims.'],
  'supersession-cycle': ['Source succession is ambiguous.', 'Resolve circular supersession with the source owner before relying on those records.'],
  'evidence-stale': ['Expected evidence changed or disappeared.', 'Compare current sources with the reviewed decision. Never repin just to pass.'],
  'retrieval-gap': ['An expected answer or abstention is not supported by retrieval.', 'Inspect omissions, direction and exceptions with atelier knowledge evaluate. Use native sources where permitted.'],
}

export function issue(code, blocking = true) {
  const [effect, next] = remedies[code]
  return { code, blocking, effect, next }
}

function entry(file) {
  try {
    const stat = fs.lstatSync(file)
    return stat.isFile() ? 'present' : stat.isDirectory() ? 'directory' : 'invalid'
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'invalid'
  }
}

export function skillProjection(profile) {
  return {
    sourceRoot: path.resolve(import.meta.dirname, '../../skills', profile),
    target: profile === 'codex' ? '.agents/skills' : '.claude/skills',
  }
}

function managedProfile(root, profile, status) {
  const alias = profile === 'codex' ? 'AGENTS.md' : 'CLAUDE.md'
  const target = status.skippedImports.find(item => item.alias === alias)?.imports ?? alias
  const file = status.files.find(item => item.aliases.includes(target))
  const warning = status.warnings.some(item => ['broken-import-target', 'double-load-risk'].includes(item.code))
  const instructions = warning || !status.ok || status.practiceTransactionPending ? 'blocked' : file?.state ?? 'missing'
  let skills = 'blocked'
  try {
    const plan = planSkillSync({ workspaceRoot: root, ...skillProjection(profile) })
    if (plan.applyAllowed && plan.actions.some(action => action.name === 'atelier-workspace') &&
        plan.actions.every(action => ['add', 'update', 'unchanged'].includes(action.type))) {
      skills = plan.actions.every(action => action.type === 'unchanged') ? 'current' : 'needs-sync'
    }
  } catch {
    // Preserve unreadable or redirected local projections and withhold host details.
  }
  return { managed: { profile, instructions, skills }, instructionTarget: file ? target : null }
}

function instructions(root, issues, profile) {
  try {
    const status = inspectInstructionStatus({ workspaceRoot: root })
    const files = status.files.map(({ alias, state, digest }) => ({ alias, state, digest }))
    if (status.practiceTransactionPending) issues.push(issue('instructions-pending'))
    if (!status.ok || files.some(file => ['drifted', 'older-cli'].includes(file.state))) {
      issues.push(issue('instructions-invalid'))
    } else if (!files.length) issues.push(issue('instructions-missing', false))
    else if (files.some(file => ['stale', 'marker-repair'].includes(file.state))) issues.push(issue('instructions-stale', false))
    const result = { files, guidanceRev: status.guidanceRev, warnings: status.warnings.map(item => item.code) }
    if (profile) {
      Object.assign(result, managedProfile(root, profile, status))
      if (result.managed.instructions !== 'current' || result.managed.skills !== 'current') issues.push(issue('profile-incomplete'))
    }
    return result
  } catch {
    issues.push(issue('instructions-invalid'))
    return { files: [], guidanceRev: null, warnings: [] }
  }
}

export function inspectRoot({ cwd = process.cwd(), project: requested, expected, profile }) {
  const selected = requested ?? process.env[PROJECT_CONFIG_ENV]
  let file = path.resolve(cwd, selected || 'atelier.project.json')
  if (selected && entry(file) === 'directory') file = path.join(file, 'atelier.project.json')
  let root
  try {
    root = fs.realpathSync(path.dirname(file))
  } catch {
    throw new Error('Workspace directory unavailable; confirm the intended project location')
  }
  file = path.join(root, path.basename(file))
  const binding = hash([root, file])
  if (expected && expected !== binding) throw new Error('Workspace location changed; confirm the intended project before proceeding')
  const issues = []
  const summary = {
    version, binding, name: null, project: entry(file), lock: 'not-checked', plan: 'not-checked',
    managed: 0, external: 0, graph: 'not-checked', constraints: 'not-checked',
    native: ['README.md', 'CONTRIBUTING.md', 'DECISIONS.md', 'HANDOFF.md', ...ROOT_INSTRUCTION_NAMES]
      .filter(name => entry(path.join(root, name)) === 'present'),
    instructions: instructions(root, issues, profile),
  }
  const state = { root, summary, issues, parts: { installation: hash(version), instructions: hash(summary.instructions) } }
  if (summary.project === 'missing' && !selected) {
    issues.unshift(issue('project-missing'))
    return state
  }
  try {
    if (summary.project !== 'present') throw new Error('Invalid project file')
    state.project = commandProject({ cwd: root, argv: ['--project', file], writeLocalState: false })
  } catch {
    summary.project = 'invalid'
    issues.unshift(issue('project-invalid'))
    return state
  }
  const { project, parts } = state
  summary.project = 'configured'
  summary.name = project.config.name ?? null
  const managed = project.repos.filter(repo => !repo.external)
  summary.managed = managed.length
  summary.external = project.repos.length - managed.length
  parts.project = hash([project.config, project.repos, project.workspaceRoot, project.repoOpsRoot])
  if (!project.localState.ignored) issues.push(issue('local-state'))
  if (managed.some(repo => !repo.path || entry(repo.path) !== 'directory')) {
    issues.push(issue('bindings-missing'))
  }
  try {
    const access = entry(project.repoAccessPath)
    if (access !== 'present' && (access !== 'missing' || project.config.graph?.repoAccessPath || project.config.graph?.repoAccessConfig)) {
      throw new Error('Access document unavailable')
    }
    const policy = access === 'present' ? JSON.parse(fs.readFileSync(project.repoAccessPath, 'utf8')) : null
    if (access === 'present' && (![REPO_ACCESS_SCHEMA, 'mnstry.atelier-repo-access@v1'].includes(policy?.schema) ||
        validateRepoAccessConfig({ ...policy, schema: REPO_ACCESS_SCHEMA }, managed.map(repo => repo.name), {
          externalRepos: project.repos.filter(repo => repo.external).map(repo => repo.name),
        }).length)) throw new Error('Invalid access policy')
    parts.access = hash([access, policy])
  } catch {
    issues.push(issue('access-invalid'))
  }
  try {
    const result = checkAtelierLock(project)
    summary.lock = result.ok ? 'current' : result.lock ? 'drift' : 'missing'
    parts.lock = hash([summary.lock, result.lock])
  } catch {
    summary.lock = 'drift'
  }
  if (summary.lock !== 'current') issues.push(issue(summary.lock === 'missing' ? 'lock-missing' : 'lock-drift'))
  summary.plan = entry(path.join(root, 'knowledge-plan.json'))
  if (summary.plan !== 'missing') {
    try {
      state.planSource = readKnowledgePlan(project)
      summary.plan = 'valid'
      parts.plan = state.planSource.sha256
    } catch {
      summary.plan = 'invalid'
    }
  }
  if (!state.planSource) issues.push(issue(summary.plan === 'missing' ? 'plan-missing' : 'plan-invalid'))
  return state
}

export function inspectEvidence(state, { evaluate = true } = {}) {
  const { project, planSource, summary, parts, issues } = state
  if (!project || issues.some(item => ['bindings-missing', 'access-invalid'].includes(item.code))) return
  const cache = createGraphFileCache()
  let graph
  try {
    graph = buildCanonicalGraph(project, { fileCache: cache })
  } catch {
    summary.graph = 'unavailable'
  }
  if (!graph?.ok) {
    if (graph) summary.graph = 'invalid'
    issues.push(issue('graph-invalid'))
    return
  }
  summary.graph = 'valid'
  const eligible = new Set(graph.nodes.filter(contextEligible).map(node => node.id))
  const succession = resolveSupersessionChains(graph, { eligibleIds: eligible })
  if (succession.cycles.length) issues.push(issue('supersession-cycle'))
  for (const id of succession.supersededIds) eligible.delete(id)
  summary.records = { total: graph.nodes.length, eligible: eligible.size, superseded: succession.supersededIds.length,
    unclassified: graph.nodes.filter(node => node.classification === 'unclassified').length }
  const inventory = [...cache.files].map(([name, value]) => [name, value.digest]).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
  parts.sources = hash([inventory, graph.nodes])
  parts.relations = hash(graph.edges)
  state.eligible = eligible
  state.graph = graph
  if (!planSource) return
  const { plan, bindingSha256 } = planSource
  state.workspace = { project, ...planSource, graph, cache }
  state.inspection = inspectKnowledgePlan(plan, graph)
  if (state.inspection.warnings.length) issues.push(issue('coverage-gaps', false))
  try {
    const bound = readKnowledgeConstraints(project)
    const assessment = bound && inspectKnowledgeConstraints({ plan, planSha256: bindingSha256, constraints: bound.constraints, graph })
    summary.constraints = assessment?.status ?? 'not-declared'
    parts.constraints = hash(bound?.sha256 ?? null)
    if (assessment && !assessment.ok) issues.push(issue('constraints-invalid'))
  } catch {
    summary.constraints = 'invalid'
    issues.push(issue('constraints-invalid'))
  }
  if (!evaluate) {
    const revisions = new Map(graph.nodes.map(node => [node.id, cache.files.get(`${node.repo}\u0000${node.path}`)?.digest]))
    if (plan.questions.some(item => item.expectedEvidence.some(pin => revisions.get(pin.id) !== pin.sha256))) {
      issues.push(issue('evidence-stale'))
    }
    return
  }
  const { cases } = evaluateKnowledgeQuestions(state.workspace)
  state.cases = cases.map(({ id, expect, runs }) => ({
    id, expect, graph: runs.graph.status, lexical: runs.lexical.status,
    stale: runs.graph.stale, missing: runs.graph.missing, missingRelations: runs.graph.missingRelations,
    omitted: runs.graph.omitted,
  }))
  if (state.cases.some(item => item.stale.length)) issues.push(issue('evidence-stale'))
  if (state.cases.some(item => !['expected-abstention', 'expected-evidence-present'].includes(item.graph))) issues.push(issue('retrieval-gap'))
}
