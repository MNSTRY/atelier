import { PROJECTION_TARGETS, canProjectNode } from '../projection/policy.mjs'

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function isActiveAuthority(node) {
  return Boolean(node && node.classification !== 'unclassified' && node.status === 'active')
}

// Iterative Tarjan SCC in O(V + E) so long chains never blow the stack or go cubic.
function computeScc(ids, adj) {
  const index = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const sccs = []
  const compOf = new Map()
  let counter = 0

  for (const root of ids) {
    if (index.has(root)) continue
    const frames = [{ id: root, next: 0 }]
    index.set(root, counter)
    low.set(root, counter)
    counter += 1
    stack.push(root)
    onStack.add(root)

    while (frames.length > 0) {
      const frame = frames[frames.length - 1]
      const neighbors = adj.get(frame.id) ?? []
      if (frame.next < neighbors.length) {
        const next = neighbors[frame.next]
        frame.next += 1
        if (!index.has(next)) {
          index.set(next, counter)
          low.set(next, counter)
          counter += 1
          stack.push(next)
          onStack.add(next)
          frames.push({ id: next, next: 0 })
        } else if (onStack.has(next)) {
          low.set(frame.id, Math.min(low.get(frame.id), index.get(next)))
        }
        continue
      }
      frames.pop()
      if (frames.length > 0) {
        const parent = frames[frames.length - 1].id
        low.set(parent, Math.min(low.get(parent), low.get(frame.id)))
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const members = []
        let member
        do {
          member = stack.pop()
          onStack.delete(member)
          members.push(member)
        } while (member !== frame.id)
        members.sort(compare)
        const cid = sccs.length
        for (const m of members) compOf.set(m, cid)
        sccs.push(members)
      }
    }
  }
  return { sccs, compOf }
}

/**
 * Resolve multi-hop declared `supersedes` chains across a knowledge graph in O(V + E).
 *
 * Direction: edge `{ source: newerId, target: olderId, type: 'supersedes', declared: true }`
 * means `newerId` supersedes `olderId`.
 *
 * When `eligibleIds` is supplied (e.g. origin-filtered or Markdown-only context selection),
 * each superseded node resolves to its furthest eligible active successor along the chain
 * rather than dropping back to an outdated predecessor when the absolute newest node is
 * filtered out.
 */
export function resolveSupersessionChains(graph, { eligibleIds = null } = {}) {
  const nodes = new Map()
  for (const node of graph?.nodes ?? []) {
    if (node && typeof node.id === 'string') nodes.set(node.id, node)
  }

  // olderId -> sorted array of newerIds that declare `supersedes: [olderId]`
  const supersededBy = new Map()
  for (const edge of graph?.edges ?? []) {
    if (!edge || edge.declared !== true || edge.type !== 'supersedes') continue
    if (typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    if (edge.source === edge.target) continue
    const newer = nodes.get(edge.source)
    const older = nodes.get(edge.target)
    if (!newer || !older) continue
    if (newer.status === 'draft' || newer.status === 'template') continue

    if (!supersededBy.has(edge.target)) supersededBy.set(edge.target, new Set())
    supersededBy.get(edge.target).add(edge.source)
  }
  for (const [olderId, newerSet] of supersededBy) {
    supersededBy.set(olderId, [...newerSet].sort(compare))
  }

  const allIds = [...nodes.keys()].sort(compare)
  const { sccs, compOf } = computeScc(allIds, supersededBy)
  const inCycleIds = new Set()
  const cycles = []
  for (const members of sccs) {
    if (members.length > 1) {
      cycles.push(members)
      for (const m of members) inCycleIds.add(m)
    }
  }
  cycles.sort((a, b) => compare(a.join('\u0000'), b.join('\u0000')))

  const isEligibleGoverning = (id) => isActiveAuthority(nodes.get(id)) && (!eligibleIds || eligibleIds.has(id))

  // Condensation DAG edges: comp(u) -> comp(v) (Tarjan produces reverse topological order:
  // for every DAG edge c1 -> c2, c2 < c1, so iterating cid = 0..sccs.length-1 processes
  // successors BEFORE predecessors in O(V + E)!).
  // Bound tracked terminal IDs per component to MAX_TRACKED_TERMINALS so comb graphs with
  // a side terminal at every step stay strictly O(V + E) in time and memory.
  const MAX_TRACKED_TERMINALS = 3
  const bestByComp = new Array(sccs.length).fill(null)
  const terminalsByComp = new Array(sccs.length).fill(null)
  const bestNextByNode = new Map()

  for (let cid = 0; cid < sccs.length; cid += 1) {
    const members = sccs[cid]
    const isCycleComp = members.length > 1
    const terminalSet = new Set()
    let bestOut = null // { governingId, hops, nextNode }

    for (const u of members) {
      const nexts = supersededBy.get(u) ?? []
      for (const v of nexts) {
        const vCid = compOf.get(v)
        if (vCid === cid) continue
        const childTerminals = terminalsByComp[vCid]
        if (childTerminals && terminalSet.size < MAX_TRACKED_TERMINALS) {
          for (const tid of childTerminals) {
            terminalSet.add(tid)
            if (terminalSet.size >= MAX_TRACKED_TERMINALS) break
          }
        }
        const childBest = bestByComp[vCid]
        if (childBest) {
          const candHops = childBest.hops + 1
          if (
            !bestOut
            || candHops > bestOut.hops
            || (candHops === bestOut.hops && compare(childBest.governingId, bestOut.governingId) < 0)
          ) {
            bestOut = { governingId: childBest.governingId, hops: candHops, nextNode: v }
          }
          const prevNodeBest = bestNextByNode.get(u)
          if (
            !prevNodeBest
            || candHops > prevNodeBest.hops
            || (candHops === prevNodeBest.hops && compare(childBest.governingId, prevNodeBest.governingId) < 0)
          ) {
            bestNextByNode.set(u, { governingId: childBest.governingId, hops: candHops, nextNode: v })
          }
        }
      }
    }

    if (bestOut) {
      bestByComp[cid] = { governingId: bestOut.governingId, hops: bestOut.hops }
    } else if (!isCycleComp) {
      const only = members[0]
      if (isEligibleGoverning(only)) {
        bestByComp[cid] = { governingId: only, hops: 0 }
        terminalSet.add(only)
      }
    }
    terminalsByComp[cid] = terminalSet
  }

  const governingById = {}
  const supersededIds = []
  const activeButSuperseded = []

  // Lazy chain reconstruction helper (bounded by graph depth, zero quadratic copy on unused chains)
  const buildChain = (startId, governingId) => {
    const chain = [startId]
    const seen = new Set([startId])
    let cur = startId
    while (cur !== governingId) {
      const step = bestNextByNode.get(cur)
      if (!step || seen.has(step.nextNode)) break
      seen.add(step.nextNode)
      chain.push(step.nextNode)
      cur = step.nextNode
    }
    return chain
  }

  for (const id of allIds) {
    const cid = compOf.get(id)
    const inCycle = inCycleIds.has(id)
    const nodeStep = bestNextByNode.get(id)
    const compBest = bestByComp[cid]
    const candidate = nodeStep ?? (compBest && compBest.governingId !== id ? compBest : null)
    const terminalList = [...(terminalsByComp[cid] ?? [])].sort(compare)

    if (candidate && candidate.governingId !== id) {
      const governingId = candidate.governingId
      const hops = candidate.hops
      const ambiguousSuccessors = terminalList.length > 1 ? terminalList : []
      governingById[id] = {
        governingId,
        hops,
        chain: hops <= 64 ? buildChain(id, governingId) : [id, governingId],
        isSuperseded: true,
        inCycle,
        ...(ambiguousSuccessors.length > 0 ? { ambiguousSuccessors } : {}),
      }
      supersededIds.push(id)
      if (nodes.get(id)?.status === 'active') {
        activeButSuperseded.push({ id, governingId, hops })
      }
    } else {
      governingById[id] = {
        governingId: id,
        hops: 0,
        chain: [id],
        isSuperseded: false,
        inCycle,
      }
    }
  }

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
 * Evaluate downstream surface bindings (web cards, email prep, storefront guides, etc.)
 * against resolved supersession chains and optional pinned source digests.
 *
 * When `target` (e.g. 'public', 'team', 'operator') is specified, a governing successor
 * whose audience cannot project to `target` is flagged `rebindBlockedByAudience: true`
 * and withheld from `governingId` so public surfaces are never told to rebind to private nodes.
 */
export function reportCrossSurfaceStaleness(graph, { surfaceBindings = [], target = null } = {}) {
  if (target !== null && (typeof target !== 'string' || !Object.hasOwn(PROJECTION_TARGETS, target))) {
    throw new Error(`unknown projection target: ${String(target)}`)
  }
  const chains = resolveSupersessionChains(graph)
  const nodesById = new Map((graph?.nodes ?? []).filter((n) => n?.id).map((n) => [n.id, n]))
  const targetChainsCache = new Map()
  const chainsForTarget = (bindingTarget) => {
    if (!bindingTarget) return chains
    if (!targetChainsCache.has(bindingTarget)) {
      const allowedIds = new Set(
        (graph?.nodes ?? [])
          .filter((n) => n?.id && canProjectNode(n, bindingTarget).ok)
          .map((n) => n.id),
      )
      targetChainsCache.set(bindingTarget, resolveSupersessionChains(graph, { eligibleIds: allowedIds }))
    }
    return targetChainsCache.get(bindingTarget)
  }
  const staleBindings = []
  const currentBindings = []

  const sortedBindings = [...(surfaceBindings ?? [])].sort(
    (a, b) => compare(String(a?.surfaceId ?? ''), String(b?.surfaceId ?? '')) || compare(String(a?.pinnedNodeId ?? ''), String(b?.pinnedNodeId ?? '')),
  )

  for (const binding of sortedBindings) {
    const surfaceId = String(binding?.surfaceId ?? '')
    const pinnedNodeId = String(binding?.pinnedNodeId ?? '')
    const bindingTarget = binding?.target ?? target
    if (bindingTarget !== null && bindingTarget !== undefined && !Object.hasOwn(PROJECTION_TARGETS, bindingTarget)) {
      throw new Error(`unknown projection target: ${String(bindingTarget)}`)
    }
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
    // Prefer audience-compatible governing successor when bindingTarget is set, and never leak
    // restricted node IDs in `governingId`, `chain`, or `ambiguousSuccessors`.
    const targetResolution = bindingTarget ? chainsForTarget(bindingTarget).governingById[pinnedNodeId] : null
    const resolution = (targetResolution?.isSuperseded ? targetResolution : null) ?? chains.governingById[pinnedNodeId]
    if (resolution?.isSuperseded) {
      const govNode = nodesById.get(resolution.governingId)
      const audienceBlocked = Boolean(bindingTarget && govNode && !canProjectNode(govNode, bindingTarget).ok)
      const safeAmbiguous = (resolution.ambiguousSuccessors ?? []).filter((id) => {
        if (!bindingTarget) return true
        const candidate = nodesById.get(id)
        return Boolean(candidate && canProjectNode(candidate, bindingTarget).ok)
      })
      const safeChain = audienceBlocked
        ? []
        : resolution.chain.filter((id) => {
            if (!bindingTarget) return true
            const candidate = nodesById.get(id)
            return Boolean(candidate && canProjectNode(candidate, bindingTarget).ok)
          })
      staleBindings.push({
        surfaceId,
        surfaceType: binding?.surfaceType ?? null,
        pinnedNodeId,
        reason: audienceBlocked ? 'superseded-by-restricted-authority' : 'superseded',
        governingId: audienceBlocked ? null : resolution.governingId,
        rebindBlockedByAudience: audienceBlocked,
        hops: resolution.hops,
        chain: safeChain,
        ...(safeAmbiguous.length > 1 ? { ambiguousSuccessors: safeAmbiguous } : {}),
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
