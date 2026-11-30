// Structural diagnostics for a built knowledge graph (RFC-0001, phase 1).
//
// These findings are reported BESIDE the graph and never inside it. The graph
// artifact embeds its own diagnostics and its bytes are a determinism
// contract, so nothing here may be written into it. Every finding is a
// warning: it changes no exit code and refuses nothing.

export const STRUCTURE_FINDING_CODES = Object.freeze(['self-relation', 'relation-cycle', 'superseded-active'])

// Predicates whose meaning is an ordering. A cycle among them is almost always
// a mistake. `related`, `supports`, `evidences`, `implements` and
// `contradicts` are deliberately absent: mutual links there are ordinary.
export const ORDERING_PREDICATES = Object.freeze(['belongs_to', 'depends_on', 'supersedes'])

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function declaredEdges(graph) {
  // Strictly true: canonical ordinary-link edges leave `declared` unset.
  return (graph?.edges ?? []).filter((edge) => edge && edge.declared === true && typeof edge.source === 'string' && typeof edge.target === 'string')
}

// Iterative Tarjan. Graphs can be deep enough to overflow a recursive walk.
function stronglyConnectedGroups(ids, adjacency) {
  const index = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const groups = []
  let counter = 0
  for (const root of ids) {
    if (index.has(root)) continue
    const work = [{ id: root, next: 0 }]
    index.set(root, counter)
    low.set(root, counter)
    counter += 1
    stack.push(root)
    onStack.add(root)
    while (work.length) {
      const frame = work[work.length - 1]
      const targets = adjacency.get(frame.id) ?? []
      if (frame.next < targets.length) {
        const target = targets[frame.next]
        frame.next += 1
        if (!index.has(target)) {
          index.set(target, counter)
          low.set(target, counter)
          counter += 1
          stack.push(target)
          onStack.add(target)
          work.push({ id: target, next: 0 })
        } else if (onStack.has(target)) {
          low.set(frame.id, Math.min(low.get(frame.id), index.get(target)))
        }
        continue
      }
      work.pop()
      if (work.length) {
        const parent = work[work.length - 1].id
        low.set(parent, Math.min(low.get(parent), low.get(frame.id)))
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const group = []
        let member
        do {
          member = stack.pop()
          onStack.delete(member)
          group.push(member)
        } while (member !== frame.id)
        if (group.length > 1) groups.push(group.sort(compare))
      }
    }
  }
  return groups
}

/**
 * Inspect a built graph for shapes that are almost always mistakes.
 *
 * Accepts the output of `buildGraph` or any object with `nodes` and `edges`.
 * Only edges marked `declared: true` between two local nodes are considered; an external
 * relation target has no node and is skipped. Returns findings sorted by code,
 * predicate, then member ids, so output is byte-stable. Never mutates `graph`.
 */
export function inspectGraphStructure(graph) {
  const nodes = new Map()
  for (const node of graph?.nodes ?? []) {
    if (node && typeof node.id === 'string') nodes.set(node.id, node)
  }
  const edges = declaredEdges(graph).filter((edge) => nodes.has(edge.source) && nodes.has(edge.target))
  const findings = []

  const selfSeen = new Set()
  for (const edge of edges) {
    if (edge.source !== edge.target) continue
    const key = `${edge.type}\u0000${edge.source}`
    if (selfSeen.has(key)) continue
    selfSeen.add(key)
    findings.push({
      severity: 'warning',
      code: 'self-relation',
      predicate: edge.type,
      nodes: [edge.source],
      message: `${edge.source}: declared ${edge.type} relation points back to the same record`,
    })
  }

  for (const predicate of ORDERING_PREDICATES) {
    const adjacency = new Map()
    const members = new Set()
    for (const edge of edges) {
      if (edge.type !== predicate || edge.source === edge.target) continue
      if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set())
      adjacency.get(edge.source).add(edge.target)
      members.add(edge.source)
      members.add(edge.target)
    }
    const sorted = new Map([...adjacency].map(([id, targets]) => [id, [...targets].sort(compare)]))
    for (const group of stronglyConnectedGroups([...members].sort(compare), sorted)) {
      findings.push({
        severity: 'warning',
        code: 'relation-cycle',
        predicate,
        nodes: group,
        message: `declared ${predicate} relations form a cycle among ${group.length} records: ${group.join(', ')}`,
      })
    }
  }

  const supersededSeen = new Set()
  for (const edge of edges) {
    if (edge.type !== 'supersedes' || edge.source === edge.target) continue
    if (nodes.get(edge.source).status !== 'active' || nodes.get(edge.target).status !== 'active') continue
    const key = `${edge.target}\u0000${edge.source}`
    if (supersededSeen.has(key)) continue
    supersededSeen.add(key)
    findings.push({
      severity: 'warning',
      code: 'superseded-active',
      predicate: 'supersedes',
      nodes: [edge.target, edge.source],
      message: `${edge.target}: still active although ${edge.source} is active and declares that it supersedes it`,
    })
  }

  return findings.sort((a, b) => compare(a.code, b.code) || compare(a.predicate, b.predicate) || compare(a.nodes.join('\u0000'), b.nodes.join('\u0000')))
}
