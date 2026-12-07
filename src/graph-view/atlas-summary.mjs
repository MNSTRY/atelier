import {
  SOURCE_ORIGINS,
  isValidSourceOrigin,
  edgeLayer,
  resolveNodeOrigin,
  summarizeDiagnostics,
} from '../graph/knowledge-graph.mjs'

const VALID_EDGE_LAYERS = new Set(['structural', 'semantic', 'judgment'])

function nodeIdentityKey(nodeOrRef) {
  if (typeof nodeOrRef === 'string' && nodeOrRef.length > 0) return nodeOrRef
  if (nodeOrRef && typeof nodeOrRef === 'object') {
    if (typeof nodeOrRef.id === 'string' && nodeOrRef.id.length > 0) return nodeOrRef.id
    if (nodeOrRef.ref && typeof nodeOrRef.ref === 'object') return nodeIdentityKey(nodeOrRef.ref)
    if (typeof nodeOrRef.repoId === 'string' && typeof nodeOrRef.localId === 'string' && nodeOrRef.repoId && nodeOrRef.localId) {
      return `${nodeOrRef.repoId}\u0000${nodeOrRef.localId}`
    }
  }
  return null
}

function normalizedEdgeLayer(edge) {
  if (edge && edge.declared === undefined && typeof edge.predicate === 'string') {
    return edgeLayer({ ...edge, type: edge.predicate, declared: edge.predicate !== 'links_to' })
  }
  return edgeLayer(edge)
}

/**
 * Filter a canonical graph snapshot by source provenance origins and/or
 * edge layers (`structural`, `semantic`, `judgment`) for human-facing Atlas views.
 * (Graph-view nodes carry no `origin` field in v1 and therefore resolve to `unknown`.)
 */
export function filterGraphByOriginAndLayer(
  { nodes = [], edges = [] } = {},
  { origins = null, layers = null } = {},
) {
  let originSet = null
  if (origins !== null) {
    if (!Array.isArray(origins) || !origins.length || !origins.every((o) => isValidSourceOrigin(o))) {
      throw new Error('origins must be a non-empty list of valid source origins')
    }
    originSet = new Set(origins)
  }
  let layerSet = null
  if (layers !== null) {
    if (!Array.isArray(layers) || !layers.length || !layers.every((l) => VALID_EDGE_LAYERS.has(l))) {
      throw new Error('layers must be a non-empty list of valid edge layers (structural, semantic, judgment)')
    }
    layerSet = new Set(layers)
  }

  const filteredNodes = originSet
    ? nodes.filter((node) => originSet.has(resolveNodeOrigin(node)))
    : [...nodes]
  const visibleIds = new Set(filteredNodes.map(nodeIdentityKey).filter((key) => key !== null))
  const filteredEdges = edges.filter((edge) => {
    const src = nodeIdentityKey(edge?.source)
    const dst = nodeIdentityKey(edge?.target)
    return src !== null && dst !== null && visibleIds.has(src) && visibleIds.has(dst) && (!layerSet || layerSet.has(normalizedEdgeLayer(edge)))
  })

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
    counts: {
      nodes: filteredNodes.length,
      edges: filteredEdges.length,
      omittedNodes: nodes.length - filteredNodes.length,
      omittedEdges: edges.length - filteredEdges.length,
    },
  }
}

/**
 * Build a human-oriented Atlas summary separating signal (human writing,
 * semantic links, explicit judgments) from structural scaffolding, plus a
 * unified review inbox for diagnostics and pending lesson proposals.
 */
export function buildAtlasSummary({ nodes = [], edges = [], diagnostics = [], pendingProposals = [] } = {}) {
  const byOrigin = Object.fromEntries(SOURCE_ORIGINS.map((origin) => [origin, 0]))
  for (const node of nodes) {
    byOrigin[resolveNodeOrigin(node)] += 1
  }
  const byEdgeLayer = { structural: 0, semantic: 0, judgment: 0 }
  for (const edge of edges) {
    byEdgeLayer[normalizedEdgeLayer(edge)] += 1
  }
  const groupedDiagnostics = summarizeDiagnostics(diagnostics)
  const errorGroups = groupedDiagnostics.filter((g) => g.severity === 'error')
  const warningGroups = groupedDiagnostics.filter((g) => g.severity === 'warning')
  const infoGroups = groupedDiagnostics.filter((g) => g.severity !== 'error' && g.severity !== 'warning')

  return {
    totals: {
      nodes: nodes.length,
      edges: edges.length,
      diagnostics: diagnostics.length,
      pendingProposals: pendingProposals.length,
    },
    byOrigin,
    byEdgeLayer,
    inbox: {
      errors: errorGroups,
      warnings: warningGroups,
      info: infoGroups,
      pendingProposals: pendingProposals.map((p) => ({
        id: p.id,
        title: p.title ?? p.id,
        scope: p.scope ?? null,
        evidenceCount: Array.isArray(p.evidenceIds) ? p.evidenceIds.length : Array.isArray(p.evidence) ? p.evidence.length : 0,
      })),
    },
  }
}
