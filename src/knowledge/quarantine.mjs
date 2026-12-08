const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Build a deterministic quarantine inventory for every unclassified node in a graph.
 *
 * Unclassified plain Markdown files are never silently dropped and never admitted
 * to non-private projections or context packets; they are inventoried explicitly
 * with audience === 'private' and quarantined: true.
 */
export function buildPrivateQuarantineInventory(graph) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  const entries = []
  const invariantViolations = []

  for (const node of nodes) {
    if (!node || node.classification !== 'unclassified') continue
    if (node.audience !== 'private') {
      invariantViolations.push({
        id: node.id ?? null,
        repo: node.repo ?? null,
        path: node.path ?? null,
        audience: node.audience ?? null,
        reason: 'unclassified-node-must-have-private-audience',
      })
    }
    entries.push({
      id: node.id ?? null,
      repo: node.repo ?? null,
      path: node.path ?? null,
      audience: node.audience ?? null,
      classification: node.classification,
      classificationReason: node.classificationReason ?? 'unclassified',
      quarantined: true,
      eligibleForContext: false,
      eligibleForPublicProjection: false,
    })
  }

  entries.sort((a, b) => compare(String(a.repo ?? ''), String(b.repo ?? '')) || compare(String(a.path ?? ''), String(b.path ?? '')) || compare(String(a.id ?? ''), String(b.id ?? '')))

  return {
    ok: invariantViolations.length === 0,
    quarantinedCount: entries.length,
    invariantViolations,
    entries,
  }
}

/**
 * Verify that zero unclassified nodes leaked into a non-local projected graph
 * (nodes OR edges) or into a knowledge context packet (sources OR relations),
 * checking both IDs and (repo, path) identity so renamed or classification-stripped
 * leaks are still caught.
 */
export function assertZeroUnclassifiedLeak({ graph, projectedGraph = null, contextPacket = null } = {}) {
  const inventory = buildPrivateQuarantineInventory(graph)
  const unclassifiedIds = new Set(inventory.entries.map((entry) => entry.id).filter(Boolean))
  const unclassifiedPaths = new Set(
    inventory.entries
      .filter((entry) => entry.path)
      .map((entry) => `${entry.repo ?? ''}\u0000${entry.path}`),
  )
  const leakedIds = new Set()

  const isLeakedNode = (item) => {
    if (!item) return false
    if (item.classification === 'unclassified') return true
    if (item.id && unclassifiedIds.has(item.id)) return true
    if (item.path && unclassifiedPaths.has(`${item.repo ?? ''}\u0000${item.path}`)) return true
    return false
  }

  if (projectedGraph && projectedGraph.target !== 'local') {
    for (const node of projectedGraph.nodes ?? []) {
      if (isLeakedNode(node)) leakedIds.add(node.id ?? `${node.repo ?? ''}/${node.path ?? 'unknown'}`)
    }
    for (const edge of projectedGraph.edges ?? []) {
      if (!edge) continue
      if (unclassifiedIds.has(edge.source)) leakedIds.add(edge.source)
      if (unclassifiedIds.has(edge.target)) leakedIds.add(edge.target)
    }
  }
  if (contextPacket) {
    for (const source of contextPacket.sources ?? []) {
      if (isLeakedNode(source)) leakedIds.add(source.id ?? `${source.repo ?? ''}/${source.path ?? 'unknown'}`)
    }
    for (const rel of contextPacket.relations ?? []) {
      if (!rel) continue
      if (unclassifiedIds.has(rel.source)) leakedIds.add(rel.source)
      if (unclassifiedIds.has(rel.target)) leakedIds.add(rel.target)
    }
  }

  const sortedLeaks = [...leakedIds].sort(compare)
  return {
    ok: inventory.ok && sortedLeaks.length === 0,
    quarantinedCount: inventory.quarantinedCount,
    invariantViolations: inventory.invariantViolations,
    leakedIds: sortedLeaks,
  }
}
