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
 * or into a knowledge context packet.
 */
export function assertZeroUnclassifiedLeak({ graph, projectedGraph = null, contextPacket = null } = {}) {
  const inventory = buildPrivateQuarantineInventory(graph)
  const unclassifiedIds = new Set(inventory.entries.map((entry) => entry.id).filter(Boolean))
  const leakedIds = new Set()

  if (projectedGraph && projectedGraph.target !== 'local') {
    for (const node of projectedGraph.nodes ?? []) {
      if (node && (node.classification === 'unclassified' || unclassifiedIds.has(node.id))) {
        leakedIds.add(node.id)
      }
    }
  }
  if (contextPacket) {
    for (const source of contextPacket.sources ?? []) {
      if (source && unclassifiedIds.has(source.id)) {
        leakedIds.add(source.id)
      }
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
