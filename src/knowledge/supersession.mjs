const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function isActiveAuthority(node) {
  return Boolean(node && node.classification !== 'unclassified' && node.status === 'active')
}

/**
 * Resolve multi-hop declared `supersedes` chains across a knowledge graph.
 *
 * Direction: edge `{ source: newerId, target: olderId, type: 'supersedes', declared: true }`
 * means `newerId` supersedes `olderId`.
 *
 * Cycle-safe and deterministic. When `eligibleIds` is supplied, only superseding
 * edges whose `source` is in `eligibleIds` participate in promotion (so origin-filtered
 * queries still surface filtered supersessions separately).
 */
export function resolveSupersessionChains(graph, { eligibleIds = null } = {}) {
  const nodes = new Map()
  for (const node of graph?.nodes ?? []) {
    if (node && typeof node.id === 'string') nodes.set(node.id, node)
  }

  // olderId -> sorted array of newerIds that declare `supersedes: [olderId]`
  const supersededBy = new Map()
  const activeButSuperseded = []

  for (const edge of graph?.edges ?? []) {
    if (!edge || edge.declared !== true || edge.type !== 'supersedes') continue
    if (typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    if (edge.source === edge.target) continue
    const newer = nodes.get(edge.source)
    const older = nodes.get(edge.target)
    if (!newer || !older) continue
    // Draft or template successors never supersede an active authority; archived/superseded
    // intermediate links in a chain (v1 <- v2(superseded) <- v3(superseded) <- v4(active))
    // MUST still be traversed so v1 resolves all the way to v4. `eligibleIds` constrains
    // the terminal governing node, not intermediate superseded hops.
    if (newer.status === 'draft' || newer.status === 'template') continue

    if (!supersededBy.has(edge.target)) supersededBy.set(edge.target, new Set())
    supersededBy.get(edge.target).add(edge.source)
  }

  for (const [olderId, newerSet] of supersededBy) {
    supersededBy.set(olderId, [...newerSet].sort(compare))
  }

  const governingById = {}
  const supersededIds = []
  const cycleSet = new Set()
  const cycles = []

  const allIds = [...nodes.keys()].sort(compare)
  for (const startId of allIds) {
    // Walk forward along supersededBy until reaching terminal active governing node(s)
    const visited = new Set([startId])
    const queue = [[startId]]
    let bestTerminalChain = null
    let sawCycle = false

    while (queue.length > 0) {
      const chain = queue.shift()
      const current = chain[chain.length - 1]
      const nexts = supersededBy.get(current) ?? []
      if (nexts.length === 0) {
        if (chain.length > 1 && isActiveAuthority(nodes.get(current)) && (!eligibleIds || eligibleIds.has(current))) {
          if (
            !bestTerminalChain
            || chain.length > bestTerminalChain.length
            || (chain.length === bestTerminalChain.length && compare(current, bestTerminalChain[bestTerminalChain.length - 1]) < 0)
          ) {
            bestTerminalChain = chain
          }
        }
        continue
      }

      for (const next of nexts) {
        const cycleIdx = chain.indexOf(next)
        if (cycleIdx !== -1) {
          sawCycle = true
          const group = [...new Set(chain.slice(cycleIdx))].sort(compare)
          const key = group.join('\u0000')
          if (!cycleSet.has(key)) {
            cycleSet.add(key)
            cycles.push(group)
          }
          continue
        }
        if (visited.has(next)) continue
        visited.add(next)
        queue.push([...chain, next])
      }
    }

    if (bestTerminalChain) {
      const governingId = bestTerminalChain[bestTerminalChain.length - 1]
      governingById[startId] = {
        governingId,
        chain: bestTerminalChain,
        hops: bestTerminalChain.length - 1,
        isSuperseded: true,
        inCycle: sawCycle,
      }
      supersededIds.push(startId)
      if (nodes.get(startId)?.status === 'active') {
        activeButSuperseded.push({ id: startId, governingId, hops: bestTerminalChain.length - 1 })
      }
    } else {
      governingById[startId] = {
        governingId: startId,
        chain: [startId],
        hops: 0,
        isSuperseded: false,
        inCycle: sawCycle,
      }
    }
  }

  cycles.sort((a, b) => compare(a.join('\u0000'), b.join('\u0000')))
  const governingIds = [...new Set(
    supersededIds.map((id) => governingById[id].governingId),
  )].sort(compare)

  return {
    supersededIds: supersededIds.sort(compare),
    governingIds,
    governingById,
    activeButSuperseded: activeButSuperseded.sort((a, b) => compare(a.id, b.id)),
    cycles,
  }
}

/**
 * Evaluate downstream surface bindings (web cards, email prep, Shopify guides, etc.)
 * against resolved supersession chains and optional pinned source digests.
 */
export function reportCrossSurfaceStaleness(graph, { surfaceBindings = [] } = {}) {
  const chains = resolveSupersessionChains(graph)
  const nodesById = new Map((graph?.nodes ?? []).filter((n) => n?.id).map((n) => [n.id, n]))
  const staleBindings = []
  const currentBindings = []

  const sortedBindings = [...(surfaceBindings ?? [])].sort(
    (a, b) => compare(String(a?.surfaceId ?? ''), String(b?.surfaceId ?? '')) || compare(String(a?.pinnedNodeId ?? ''), String(b?.pinnedNodeId ?? '')),
  )

  for (const binding of sortedBindings) {
    const surfaceId = String(binding?.surfaceId ?? '')
    const pinnedNodeId = String(binding?.pinnedNodeId ?? '')
    const node = nodesById.get(pinnedNodeId)
    if (!node) {
      staleBindings.push({
        surfaceId,
        surfaceType: binding?.surfaceType ?? null,
        pinnedNodeId,
        reason: 'missing-node',
        governingId: null,
        hops: null,
        chain: [],
      })
      continue
    }
    const resolution = chains.governingById[pinnedNodeId]
    if (resolution?.isSuperseded) {
      staleBindings.push({
        surfaceId,
        surfaceType: binding?.surfaceType ?? null,
        pinnedNodeId,
        reason: 'superseded',
        governingId: resolution.governingId,
        hops: resolution.hops,
        chain: resolution.chain,
      })
      continue
    }
    if (node.status === 'superseded' || node.status === 'archived') {
      staleBindings.push({
        surfaceId,
        surfaceType: binding?.surfaceType ?? null,
        pinnedNodeId,
        reason: `pinned-status-${node.status}`,
        governingId: resolution?.governingId ?? pinnedNodeId,
        hops: resolution?.hops ?? 0,
        chain: resolution?.chain ?? [pinnedNodeId],
      })
      continue
    }
    if (binding?.pinnedSha256 && node.sha256 && binding.pinnedSha256 !== node.sha256) {
      staleBindings.push({
        surfaceId,
        surfaceType: binding?.surfaceType ?? null,
        pinnedNodeId,
        reason: 'digest-drift',
        governingId: pinnedNodeId,
        hops: 0,
        chain: [pinnedNodeId],
      })
      continue
    }
    currentBindings.push({
      surfaceId,
      surfaceType: binding?.surfaceType ?? null,
      pinnedNodeId,
      governingId: pinnedNodeId,
    })
  }

  return {
    ok: staleBindings.length === 0,
    totalBindings: sortedBindings.length,
    staleCount: staleBindings.length,
    staleBindings,
    currentBindings,
    cycles: chains.cycles,
  }
}
