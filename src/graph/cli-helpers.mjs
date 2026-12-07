import path from 'node:path'
import { gitRemoteUrl, parseProjectOptions, remoteHost } from '../project/config.mjs'
import { buildCanonicalGraph } from './graph.mjs'

const STRICT_LINK_CODES = new Set([
  'link-target-unresolved',
  'link-target-outside-enrolled-roots',
  'link-target-ambiguous',
  'link-href-malformed',
  'link-source-not-utf8',
])

export function formatLinkDiagnostic(diag) {
  const location = Number.isInteger(diag.line)
    ? `:${diag.line}`
    : diag.range && Number.isInteger(diag.range.start)
      ? `@${diag.range.start}-${diag.range.end}`
      : ''
  const target = diag.href ? ` (${diag.href})` : ''
  const detail = diag.message ? ` — ${diag.message}` : ''
  return `${diag.repo}/${diag.path}${location}: ${diag.code}${target}${detail}`
}

export function strictLinkErrorsFromResult(result) {
  return (result.linkDiagnostics ?? [])
    .filter((diag) => STRICT_LINK_CODES.has(diag.code))
    .map(formatLinkDiagnostic)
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
  if (remaining.includes('--validate') && remaining.includes('--check')) {
    return 'use --check or --validate, not both'
  }
  return null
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

export function buildGraphWithInspection(project) {
  const canonical = buildCanonicalGraph(project)
  const nodes = canonical.nodes.map(compatibilityNode)
  const edges = canonical.edges.filter((edge) => edge.declared === true)
  const diagnostics = canonical.diagnostics.map(compatibilityDiagnostic)
  const errors = canonical.errors.map(compatibilityError)
  return {
    graph: {
      schema: 'mnstry.atelier-knowledge-graph@v1',
      generatedAt: 'deterministic',
      project: path.basename(project.workspaceRoot),
      counts: { nodes: nodes.length, edges: edges.length, diagnostics: diagnostics.length },
      nodes,
      edges,
      diagnostics,
      external: externalRepos(project),
      errors,
    },
    strictLinkErrors: strictLinkErrorsFromResult(canonical),
  }
}

export function unresolvedLinkErrors(project) {
  return strictLinkErrorsFromResult(buildCanonicalGraph(project))
}
