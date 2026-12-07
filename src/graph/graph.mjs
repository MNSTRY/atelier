import fs from 'node:fs'
import path from 'node:path'
import { commandProject, gitRemoteUrl, loadRepoAccess, parseProjectOptions, remoteHost, writeJson } from '../project/config.mjs'
import { VALID_AUDIENCES as PROJECTION_AUDIENCES } from '../projection/policy.mjs'
import {
  REPO_ACCESS_SCHEMA,
  VALID_RELATION_TYPES,
  VALID_SOURCE_ORIGINS,
  buildKnowledgeGraphSteps,
  createGraphFileCache,
  edgeLayer,
  parseYamlSubset,
  resolveNodeOrigin,
  runGraphSteps,
  summarizeDiagnostics,
} from './knowledge-graph.mjs'

export { createGraphFileCache, VALID_SOURCE_ORIGINS, edgeLayer, resolveNodeOrigin, summarizeDiagnostics }

// Compatibility exports. Parsing, census, validation, and diagnostics all live
// in knowledge-graph.mjs; this module only projects its canonical result into
// the long-standing `atelier graph` artifact shape.
export const VALID_AUDIENCES = PROJECTION_AUDIENCES
export const VALID_RELATIONS = VALID_RELATION_TYPES
export const parseFrontmatterYaml = parseYamlSubset

// setup.include and setup.exclude scope the census. Both are path patterns
// relative to the project config's folder, so each repository learns where its
// root sits relative to that folder.
function censusScope(project, repoPath) {
  const setup = project.config?.setup
  const include = typeof setup?.include === 'string' && setup.include.trim() ? setup.include : null
  const exclude = typeof setup?.exclude === 'string' && setup.exclude.trim() ? setup.exclude : null
  if (!include && !exclude) return null
  const base = path.relative(project.configDir, repoPath).split(path.sep).join('/')
  return { base, include, exclude }
}

function canonicalInput(project) {
  const loadedAccess = loadRepoAccess(project)
  const managed = []
  const missing = []
  const accessRepos = {}

  for (const repo of project.repos ?? []) {
    if (repo.external) continue
    if (!repo.name || !repo.path || !fs.existsSync(repo.path)) {
      missing.push(`configured repo is missing or unreadable: ${repo.name ?? '(unnamed)'}`)
      continue
    }
    const scope = censusScope(project, repo.path)
    managed.push({ name: repo.name, path: repo.path, ...(scope ? { censusScope: scope } : {}) })
    accessRepos[repo.name] = {
      readBoundary:
        loadedAccess.repos?.[repo.name]?.readBoundary ?? repo.readBoundary ?? loadedAccess.defaultReadBoundary ?? 'team',
    }
  }

  return {
    missing,
    options: {
      workspaceRoot: project.workspaceRoot,
      repoEntries: managed,
      repoAccessConfig: {
        schema: REPO_ACCESS_SCHEMA,
        defaultReadBoundary: loadedAccess.defaultReadBoundary ?? 'team',
        repos: accessRepos,
      },
      repoAccessConfigPath: project.repoAccessPath,
      externalRelationPrefixes: Array.isArray(project.config.graph?.externalRelationPrefixes)
        ? project.config.graph.externalRelationPrefixes
        : [],
      externalRelationIds: Array.isArray(project.config.graph?.externalRelationIds) ? project.config.graph.externalRelationIds : [],
      extraKgTypes: Array.isArray(project.config.ext?.['mnstry.atelier']?.allowedKgTypes)
        ? project.config.ext['mnstry.atelier'].allowedKgTypes
        : [],
    },
  }
}

function compatibilityError(message) {
  return String(message)
    .replace(': missing non-Markdown sidecar ', ': non-Markdown source requires sidecar ')
    .replace(/: active orphan sidecar has no adjacent source .+$/, ': sidecar has no matching source asset')
}

function compatibilityNode(node) {
  return {
    id: node.id,
    title: node.title,
    summary: node.summary,
    repo: node.repo,
    path: node.path,
    type: node.kgType,
    status: node.status,
    audience: node.audience,
    ...(node.origin !== undefined ? { origin: node.origin } : {}),
    ...(node.classification === 'unclassified'
      ? { classification: 'unclassified', classificationReason: node.classificationReason }
      : {}),
    tags: node.tags,
    relations: node.relations,
    repoAccess: node.repoAccess,
  }
}

function compatibilityDiagnostic(diagnostic) {
  if (diagnostic.code === 'unclassified-content') return diagnostic
  return {
    severity: diagnostic.severity,
    code: 'audience-wider-repo-boundary',
    node: diagnostic.node,
    message: diagnostic.message,
  }
}

function externalRepos(project) {
  return (project.repos ?? [])
    .filter((repo) => repo.external)
    .map((repo) => ({
      name: repo.name,
      path: repo.path ?? null,
      remoteHost: remoteHost(gitRemoteUrl(repo.path)),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
}

function* canonicalBuildSteps(project, overrides = {}) {
  const input = canonicalInput(project)
  const result = yield* buildKnowledgeGraphSteps({ ...input.options, ...overrides })
  return { input, result }
}
const canonicalBuild = (project, overrides = {}) => runGraphSteps(canonicalBuildSteps(project, overrides))

// The supported project-to-options seam: the exact buildKnowledgeGraph options
// every graph consumer derives from a loaded project, plus the configured
// repositories that could not be read.
export function canonicalGraphOptions(project) {
  return canonicalInput(project)
}

const canonicalEdgeId = (edge) => JSON.stringify([edge.source, edge.type, edge.target])

// The canonical graph for a loaded project, for consumers that need derived
// edges and the source offsets behind them. Nothing is resolved here: nodes,
// edges, link occurrences and link findings all come from
// buildKnowledgeGraph. Each edge gains a stable id and an origin; a derived
// edge carries every source occurrence that produced it. Embedded assets are
// reported beside the graph, like link occurrences: `embeds` holds one record
// per embed occurrence and `assets` each embedded file once. Neither adds a
// node or an edge.
// `fileCache` (createGraphFileCache) lets repeated builds of one workspace
// reuse the per-file census and link scan of every Markdown source whose
// bytes did not change; the result is the same as without it. `observedDigest`
// (see createGraphFileCache) lets a caller that observes sources by digest
// spare the read of a source it knows unchanged.
// buildCanonicalGraphSteps is the same build as steps (see buildKnowledgeGraphSteps), for a caller that waits between
// them; buildCanonicalGraph runs them through.
export function buildCanonicalGraph(project, options = {}) {
  return runGraphSteps(buildCanonicalGraphSteps(project, options))
}

export function* buildCanonicalGraphSteps(project, { isLinkTargetEligible, isAssetEligible, fileCache = null, observedDigest = null } = {}) {
  const { input, result } = yield* canonicalBuildSteps(project, {
    ...(isLinkTargetEligible ? { isLinkTargetEligible } : {}),
    ...(isAssetEligible ? { isAssetEligible } : {}),
    ...(fileCache ? { fileCache } : {}),
    ...(observedDigest ? { observedDigest } : {}),
  })
  const canonical = result.workspaceGraph ?? { nodes: [], edges: [], diagnostics: [] }
  const occurrences = new Map()
  for (const link of result.resolvedLinks ?? []) {
    const id = canonicalEdgeId(link)
    if (!occurrences.has(id)) occurrences.set(id, [])
    occurrences.get(id).push(link)
  }
  const edges = canonical.edges.map((edge) => {
    const id = canonicalEdgeId(edge)
    return edge.declared === true
      ? { id, ...edge, origin: 'declared' }
      : { id, ...edge, origin: 'ordinary-link', occurrences: occurrences.get(id) ?? [] }
  })
  const embeds = result.resolvedEmbeds ?? []
  const assets = [...new Map(embeds.map((embed) => [embed.asset.id, embed.asset])).values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    ok: result.ok && input.missing.length === 0,
    errors: [...input.missing, ...result.errors],
    options: input.options,
    nodes: canonical.nodes,
    edges,
    diagnostics: canonical.diagnostics,
    links: result.resolvedLinks ?? [],
    embeds,
    assets,
    linkDiagnostics: result.linkDiagnostics ?? [],
    ...(result.fileCensus ? { fileCensus: result.fileCensus } : {}),
  }
}

function formatLinkDiagnostic(diag) {
  const location = Number.isInteger(diag.line)
    ? `:${diag.line}`
    : diag.range && Number.isInteger(diag.range.start)
      ? `@${diag.range.start}-${diag.range.end}`
      : ''
  const target = diag.href ? ` (${diag.href})` : ''
  const detail = diag.message ? ` — ${diag.message}` : ''
  return `${diag.repo}/${diag.path}${location}: ${diag.code}${target}${detail}`
}

const STRICT_LINK_CODES = new Set([
  'link-target-unresolved',
  'link-target-outside-enrolled-roots',
  'link-target-ambiguous',
  'link-href-malformed',
  'link-source-not-utf8',
])

function strictLinkErrorsFromResult(result) {
  return (result.linkDiagnostics ?? [])
    .filter((diag) => STRICT_LINK_CODES.has(diag.code))
    .map(formatLinkDiagnostic)
}

function ignoredSidecarWarningsFromResult(result) {
  return (result.ignoredSidecars ?? []).map((found) => ({
    severity: 'warning',
    code: 'ignored-sidecar',
    repo: found.repo,
    path: found.path,
    sidecar: found.sidecar,
    message: `${found.repo}/${found.sidecar}: sidecar is git-ignored and was refused; it cannot enroll ${found.path} or describe it`,
  }))
}

function buildGraphFromCanonical(project, input, result) {
  const canonical = result.workspaceGraph ?? { nodes: [], edges: [], diagnostics: [] }
  const nodes = canonical.nodes.map(compatibilityNode)
  // The legacy artifact exposes declared relations only. Derived Markdown-link
  // edges remain available from buildKnowledgeGraph without changing this API.
  const edges = canonical.edges.filter((edge) => edge.declared === true)
  const diagnostics = canonical.diagnostics.map(compatibilityDiagnostic)
  const errors = [...input.missing, ...result.errors.map(compatibilityError)]

  return {
    schema: 'mnstry.atelier-knowledge-graph@v1',
    generatedAt: 'deterministic',
    project: path.basename(project.workspaceRoot),
    counts: { nodes: nodes.length, edges: edges.length, diagnostics: diagnostics.length },
    nodes,
    edges,
    diagnostics,
    external: externalRepos(project),
    errors,
  }
}

export function buildGraph(project) {
  const { input, result } = canonicalBuild(project)
  return buildGraphFromCanonical(project, input, result)
}

export function buildGraphWithInspection(project) {
  const { input, result } = canonicalBuild(project)
  return {
    graph: buildGraphFromCanonical(project, input, result),
    ignoredSidecars: ignoredSidecarWarningsFromResult(result),
    strictLinkErrors: strictLinkErrorsFromResult(result),
  }
}

// Machine-local ignored-sidecar observations stay outside generated artifacts.
export function ignoredSidecarWarnings(project) {
  const { result } = canonicalBuild(project)
  return ignoredSidecarWarningsFromResult(result)
}

export function unresolvedLinkErrors(project) {
  const { result } = canonicalBuild(project)
  return strictLinkErrorsFromResult(result)
}

export function validateGraphFlags(argv = [], { allowValidate = false } = {}) {
  const allowed = new Set(['--check', '--strict-links', ...(allowValidate ? ['--validate'] : [])])
  const { remaining } = parseProjectOptions(argv)
  for (const arg of remaining) {
    if (!allowed.has(arg)) {
      const hint = arg.startsWith('--strict') ? ' (did you mean --strict-links?)' : ''
      return `unknown graph flag: ${arg}${hint}`
    }
  }
  return null
}

export function runGraphCommand(argv = process.argv.slice(2)) {
  const flagError = validateGraphFlags(argv, { allowValidate: false })
  if (flagError) {
    console.error(flagError)
    process.exit(2)
  }
  const check = argv.includes('--check')
  const strictLinks = argv.includes('--strict-links')
  const project = commandProject({ argv })
  const { graph, ignoredSidecars, strictLinkErrors } = buildGraphWithInspection(project)
  for (const warning of ignoredSidecars) console.warn(`warning: ${warning.message}`)
  if (graph.errors.length) {
    console.error(graph.errors.join('\n'))
    if (graph.errors.some((error) => error.includes(': non-Markdown source requires sidecar '))) {
      console.error('Next: run atelier enroll documents with the same --project path to write private sidecars for documents that have none, review them, then rerun atelier graph.')
    }
    process.exit(1)
  }
  if (strictLinks && strictLinkErrors.length) {
    console.error(strictLinkErrors.join('\n'))
    process.exit(1)
  }
  if (check) {
    const current = fs.existsSync(project.graphPath) ? fs.readFileSync(project.graphPath, 'utf8') : null
    const next = `${JSON.stringify(graph, null, 2)}\n`
    if (current !== next) {
      console.error(`knowledge graph is stale: ${project.graphPath}`)
      process.exit(1)
    }
  } else {
    writeJson(project.graphPath, graph)
  }
  console.log(`knowledge graph: ${graph.counts.nodes} nodes · ${graph.counts.edges} edges · ${graph.counts.diagnostics} diagnostics`)
  for (const repo of graph.external ?? []) {
    console.log(`external repo (not walked): ${repo.name} → ${repo.remoteHost ?? 'no origin remote'}`)
  }
}
