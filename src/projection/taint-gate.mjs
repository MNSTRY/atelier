import { createHash } from 'node:crypto'
import path from 'node:path'
import { scanMarkdownLinks } from '../graph/knowledge-graph.mjs'
import { canProjectNode, projectionTarget } from './policy.mjs'

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

const COPIED_PRIVATE_METADATA_PATTERNS = Object.freeze([
  { label: 'copied-private-audience-metadata', pattern: /(?:^|[\s`"'(\[])(?:kg\.)?audience\s*[:=]\s*['"]?(?:private|sensitive)\b/i },
  { label: 'copied-unclassified-metadata', pattern: /(?:^|[\s`"'(\[])classification\s*[:=]\s*['"]?unclassified\b/i },
  { label: 'copied-private-case-token-header', pattern: /(?<![A-Za-z0-9])priv(?:ate)?[-_ ]?case[-_ ]?token(?=[-_ :\s`"'.,;)\]]|$)|\b(?:source[-_ ]?private[-_ ]?case|inherited[-_ ]?private[-_ ]?(?:token|case|header))\b\s*[:=]/i },
  { label: 'copied-private-provenance-header', pattern: /(?<![A-Za-z0-9])(?:copied[-_ ]?from|inherited[-_ ]?(?:from|header|token))(?![A-Za-z0-9])[^\n]*(?<![A-Za-z0-9])(?:priv(?:ate)?[-_a-z0-9]*|sensitive|restricted)(?![A-Za-z0-9])/i },
])

const REQUIRED_PREREQ_LINE_PATTERN = /\b(?:required\s+(?:[a-z]+\s+){0,2}prerequisite|prerequisite\s*\(required\)|requires_private_prerequisite|required_prerequisite)\b/i

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizePosixPath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+/g, '/').trim()
}

function stripFragmentAndQuery(href) {
  return String(href ?? '').split('#')[0].split('?')[0].trim()
}

function resolveRelativePosix(fromFilePath, href) {
  const cleanHref = stripFragmentAndQuery(href)
  if (!cleanHref || /^[a-z][a-z0-9+.-]*:/i.test(cleanHref)) return null
  if (cleanHref.startsWith('/')) return normalizePosixPath(cleanHref.slice(1))
  const baseDir = fromFilePath ? path.posix.dirname(normalizePosixPath(fromFilePath)) : '.'
  const joined = path.posix.normalize(path.posix.join(baseDir, cleanHref))
  return normalizePosixPath(joined)
}

function sha256Prefix(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 12)
}

function decodeArtifactBytes(rawBytes) {
  if (typeof rawBytes === 'string') return { ok: true, text: rawBytes }
  if (Buffer.isBuffer(rawBytes) || rawBytes instanceof Uint8Array) {
    const buf = Buffer.from(rawBytes)
    if (buf.includes(0)) return { ok: false, reason: 'binary-or-nul-bytes' }
    try {
      return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(buf) }
    } catch {
      return { ok: false, reason: 'invalid-utf8' }
    }
  }
  return { ok: false, reason: 'missing-artifact-bytes' }
}

function compileCanaryPatterns(patterns = []) {
  const compiled = []
  for (const entry of patterns ?? []) {
    if (entry instanceof RegExp) {
      compiled.push({ label: 'private-canary-pattern', pattern: new RegExp(entry.source, entry.flags.replace(/[gy]/g, '')) })
    } else if (typeof entry === 'string' && entry.length > 0) {
      compiled.push({ label: 'private-canary-literal', pattern: new RegExp(escapeRegex(entry)) })
    } else if (entry && typeof entry === 'object' && entry.pattern) {
      const re = entry.pattern instanceof RegExp
        ? new RegExp(entry.pattern.source, entry.pattern.flags.replace(/[gy]/g, ''))
        : new RegExp(String(entry.pattern), String(entry.flags ?? '').replace(/[gy]/g, ''))
      compiled.push({ label: String(entry.label || 'private-canary-pattern'), pattern: re })
    }
  }
  return compiled
}

function indexNodes(nodes) {
  const byId = new Map()
  const byPath = new Map()
  const byStem = new Map()
  const byBasename = new Map()
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string') continue
    byId.set(node.id, node)
    const rel = normalizePosixPath(node.path)
    if (rel) {
      byPath.set(rel, node)
      const withoutExt = rel.replace(/\.md$/i, '')
      if (withoutExt && !byPath.has(withoutExt)) byPath.set(withoutExt, node)
      const base = path.posix.basename(rel)
      const stem = base.replace(/\.md$/i, '')
      if (!byBasename.has(base)) byBasename.set(base, [])
      byBasename.get(base).push(node)
      if (!byStem.has(stem)) byStem.set(stem, [])
      byStem.get(stem).push(node)
    }
  }
  return { byId, byPath, byStem, byBasename }
}

function resolveTargetCandidates(href, fromPath, index) {
  const clean = stripFragmentAndQuery(href)
  if (!clean) return []
  const hits = new Map()
  const add = (node) => { if (node) hits.set(node.id, node) }

  if (index.byId.has(clean)) add(index.byId.get(clean))
  const resolved = resolveRelativePosix(fromPath, clean)
  if (resolved) {
    if (index.byPath.has(resolved)) add(index.byPath.get(resolved))
    if (index.byPath.has(`${resolved}.md`)) add(index.byPath.get(`${resolved}.md`))
    // Suffix match for relative paths that include leading ../ segments
    const stripped = resolved.replace(/^(?:\.\.\/)+/, '')
    if (index.byPath.has(stripped)) add(index.byPath.get(stripped))
    if (index.byPath.has(`${stripped}.md`)) add(index.byPath.get(`${stripped}.md`))
  }
  const normalizedRaw = normalizePosixPath(clean).replace(/^(?:\.\.\/)+/, '')
  if (index.byPath.has(normalizedRaw)) add(index.byPath.get(normalizedRaw))
  if (index.byPath.has(`${normalizedRaw}.md`)) add(index.byPath.get(`${normalizedRaw}.md`))

  // Wikilink / stem resolution
  if (!clean.includes('/')) {
    for (const node of index.byBasename.get(clean) ?? []) add(node)
    for (const node of index.byStem.get(clean.replace(/\.md$/i, '')) ?? []) add(node)
  }
  return [...hits.values()].sort((a, b) => compare(a.id, b.id))
}

function extractBarePathCandidates(line) {
  const candidates = []
  const re = /(?:\.{1,2}\/|[a-zA-Z0-9_-]+\/)[a-zA-Z0-9_./-]+\.(?:md|html|pdf|docx|json|yaml|yml)\b/g
  let match
  while ((match = re.exec(line)) !== null) {
    candidates.push(match[0])
  }
  return candidates
}

/**
 * Gate B recipient-byte taint and disclosure gate.
 *
 * Inspects both graph relations and actual emitted recipient bytes for:
 *  1. Policy-blocked nodes (audience or unclassified quarantine)
 *  2. All 9 leak forms: declared depends_on/relations, inline Markdown links,
 *     reference-style links, wikilinks, wikilink embeds, copied private
 *     frontmatter/metadata headers, private IDs/canaries in prose, undeclared
 *     bare relative paths, and required private prerequisites.
 *  3. Multi-hop transitive taint closure across graph edges and recipient links.
 *  4. Whole-artifact refusal whenever a required dependency reaches a blocked node.
 *
 * Raw private canary values are never echoed in findings; redacted digests are emitted.
 */
export function evaluateRecipientByteTaint({
  graph,
  target = 'public',
  artifacts = [],
  requiredDependenciesById = {},
  privateCanaryPatterns = [],
} = {}) {
  const normalizedTarget = projectionTarget(target)
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  const edges = Array.isArray(graph?.edges) ? graph.edges : []
  const allIndex = indexNodes(nodes)

  const blockedNodes = new Map()
  const unclassifiedIds = new Set()
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string') continue
    if (node.classification === 'unclassified') unclassifiedIds.add(node.id)
    const verdict = canProjectNode(node, normalizedTarget)
    if (!verdict.ok) {
      blockedNodes.set(node.id, { node, reasons: verdict.reasons })
    }
  }
  const blockedIndex = indexNodes([...blockedNodes.values()].map((entry) => entry.node))
  const compiledCanaries = compileCanaryPatterns(privateCanaryPatterns)

  // Pre-compile exact matchers for blocked IDs and normalized blocked paths
  const blockedIdMatchers = [...blockedNodes.keys()]
    .sort(compare)
    .map((id) => ({
      id,
      pattern: new RegExp(`(?<![A-Za-z0-9_:/.-])${escapeRegex(id)}(?![A-Za-z0-9_:/-]|\\.[A-Za-z0-9])`),
    }))
  const blockedPathMatchers = [...blockedNodes.values()]
    .map(({ node }) => ({ id: node.id, rel: normalizePosixPath(node.path) }))
    .filter((entry) => entry.rel.length > 0)
    .sort((a, b) => compare(a.rel, b.rel))
    .map((entry) => ({
      ...entry,
      pattern: new RegExp(`(?<![A-Za-z0-9_.-])(?:\\.\\.\\/|\\.\\/)*${escapeRegex(entry.rel)}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`),
    }))

  const directFindingsById = new Map()
  const requiredTargetsById = new Map()
  const outgoingRefs = new Map()

  const addFinding = (id, finding) => {
    if (!directFindingsById.has(id)) directFindingsById.set(id, [])
    directFindingsById.get(id).push(finding)
  }
  const addRef = (sourceId, targetId) => {
    if (!sourceId || !targetId || sourceId === targetId) return
    if (!outgoingRefs.has(sourceId)) outgoingRefs.set(sourceId, new Set())
    outgoingRefs.get(sourceId).add(targetId)
  }
  const addRequired = (sourceId, targetId) => {
    if (!sourceId || !targetId) return
    if (!requiredTargetsById.has(sourceId)) requiredTargetsById.set(sourceId, new Set())
    requiredTargetsById.get(sourceId).add(targetId)
  }

  for (const [sourceId, targets] of Object.entries(requiredDependenciesById ?? {})) {
    for (const targetId of Array.isArray(targets) ? targets : []) {
      addRequired(sourceId, targetId)
      addRef(sourceId, targetId)
    }
  }

  // 1. Graph edges & declared relations
  for (const edge of edges) {
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    addRef(edge.source, edge.target)
    if (blockedNodes.has(edge.target) && !blockedNodes.has(edge.source)) {
      addFinding(edge.source, {
        kind: edge.declared ? 'declared-relation-to-blocked' : 'graph-edge-to-blocked',
        relation: edge.type ?? 'link',
        targetId: edge.target,
      })
    }
  }
  for (const node of nodes) {
    if (!node?.id || !node.relations) continue
    for (const [relation, targets] of Object.entries(node.relations)) {
      for (const targetId of Array.isArray(targets) ? targets : []) {
        addRef(node.id, targetId)
        if (blockedNodes.has(targetId) && !blockedNodes.has(node.id)) {
          const already = (directFindingsById.get(node.id) ?? []).some(
            (f) => f.kind === 'declared-relation-to-blocked' && f.relation === relation && f.targetId === targetId,
          )
          if (!already) {
            addFinding(node.id, {
              kind: 'declared-relation-to-blocked',
              relation,
              targetId,
            })
          }
        }
      }
    }
  }

  // 2. Recipient-byte inspection on artifacts
  const artifactMap = new Map()
  for (const artifact of artifacts) {
    if (!artifact || typeof artifact.id !== 'string') continue
    artifactMap.set(artifact.id, artifact)
    const node = allIndex.byId.get(artifact.id) ?? null
    const fromPath = artifact.path ?? node?.path ?? ''

    for (const reqTarget of Array.isArray(artifact.requiredDependencies) ? artifact.requiredDependencies : []) {
      addRequired(artifact.id, reqTarget)
      addRef(artifact.id, reqTarget)
    }

    if (blockedNodes.has(artifact.id)) {
      addFinding(artifact.id, {
        kind: unclassifiedIds.has(artifact.id) ? 'unclassified-quarantined' : 'policy-blocked-node',
        reasons: blockedNodes.get(artifact.id).reasons,
      })
    }

    const decoded = decodeArtifactBytes(artifact.bytes)
    if (!decoded.ok) {
      addFinding(artifact.id, { kind: 'unscannable-recipient-bytes', reason: decoded.reason })
      continue
    }
    const text = decoded.text

    // 2a. Markdown links, reference-style links, wikilinks, embeds via Atelier's canonical scanner
    const occurrences = scanMarkdownLinks(text)
    for (const occ of occurrences) {
      const resolvedAll = resolveTargetCandidates(occ.href, fromPath, allIndex)
      for (const targetNode of resolvedAll) {
        addRef(artifact.id, targetNode.id)
      }
      const resolvedBlocked = resolveTargetCandidates(occ.href, fromPath, blockedIndex)
      for (const blockedTarget of resolvedBlocked) {
        addFinding(artifact.id, {
          kind: occ.embed ? 'wikilink-embed-to-blocked' : occ.syntax === 'wikilink' ? 'wikilink-to-blocked' : 'markdown-link-to-blocked',
          syntax: occ.syntax,
          embed: Boolean(occ.embed),
          targetId: blockedTarget.id,
          offset: occ.range?.start ?? null,
        })
      }
    }

    // 2b. Line-by-line scan for bare paths, blocked IDs in prose/frontmatter, copied private headers, canaries, required prerequisites
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const lineNo = i + 1
      const isRequiredPrereqLine = REQUIRED_PREREQ_LINE_PATTERN.test(line)

      // Resolve bare relative paths for both blocked and allowed cross-doc links
      for (const barePath of extractBarePathCandidates(line)) {
        const resolvedAll = resolveTargetCandidates(barePath, fromPath, allIndex)
        for (const targetNode of resolvedAll) {
          addRef(artifact.id, targetNode.id)
          if (isRequiredPrereqLine) addRequired(artifact.id, targetNode.id)
        }
      }

      for (const { id: blockedId, pattern } of blockedIdMatchers) {
        if (pattern.test(line)) {
          addRef(artifact.id, blockedId)
          if (isRequiredPrereqLine) addRequired(artifact.id, blockedId)
          addFinding(artifact.id, {
            kind: isRequiredPrereqLine ? 'required-private-prerequisite' : 'private-id-in-recipient-bytes',
            targetId: blockedId,
            line: lineNo,
          })
        }
      }

      for (const { id: blockedId, rel, pattern } of blockedPathMatchers) {
        if (pattern.test(line)) {
          addRef(artifact.id, blockedId)
          if (isRequiredPrereqLine) addRequired(artifact.id, blockedId)
          addFinding(artifact.id, {
            kind: isRequiredPrereqLine ? 'required-private-prerequisite' : 'bare-private-path-in-recipient-bytes',
            targetId: blockedId,
            targetPath: rel,
            line: lineNo,
          })
        }
      }

      for (const { label, pattern } of COPIED_PRIVATE_METADATA_PATTERNS) {
        if (pattern.test(line)) {
          addFinding(artifact.id, {
            kind: label,
            line: lineNo,
          })
        }
      }

      for (const { label, pattern } of compiledCanaries) {
        const match = pattern.exec(line)
        if (match) {
          addFinding(artifact.id, {
            kind: 'private-canary-in-recipient-bytes',
            label,
            line: lineNo,
            redactedDigest: sha256Prefix(match[0]),
          })
        }
      }
    }
  }

  // 3. Multi-hop transitive taint closure
  // An item is tainted if it is blocked, has any direct taint finding, or reaches a tainted/blocked node via outgoingRefs.
  const directlyTainted = new Set([
    ...blockedNodes.keys(),
    ...directFindingsById.keys(),
  ])

  const shortestTaintChain = (startId) => {
    const visited = new Set([startId])
    const queue = [[startId]]
    while (queue.length > 0) {
      const chain = queue.shift()
      const current = chain[chain.length - 1]
      const neighbors = [...(outgoingRefs.get(current) ?? [])].sort(compare)
      for (const next of neighbors) {
        if (visited.has(next)) continue
        const nextChain = [...chain, next]
        if (directlyTainted.has(next)) return nextChain
        visited.add(next)
        queue.push(nextChain)
      }
    }
    return null
  }

  const reachesBlockedFrom = (startId) => {
    if (blockedNodes.has(startId)) return [startId]
    const visited = new Set([startId])
    const queue = [[startId]]
    while (queue.length > 0) {
      const chain = queue.shift()
      const current = chain[chain.length - 1]
      for (const next of [...(outgoingRefs.get(current) ?? [])].sort(compare)) {
        if (visited.has(next)) continue
        const nextChain = [...chain, next]
        if (blockedNodes.has(next)) return nextChain
        visited.add(next)
        queue.push(nextChain)
      }
    }
    return null
  }

  // Evaluate every inspected artifact (or every non-blocked node if artifacts is empty)
  const evaluatedIds = artifacts.length > 0
    ? [...new Set(artifacts.map((a) => a.id))].sort(compare)
    : nodes.map((n) => n.id).sort(compare)

  const decisions = []
  const findings = []
  let allowed = 0
  let blockedCount = 0
  let directTaintCount = 0
  let transitiveTaintCount = 0
  let wholeArtifactRefusals = 0
  let unclassifiedQuarantined = 0

  for (const id of evaluatedIds) {
    const direct = directFindingsById.get(id) ?? []
    const transitiveChain = direct.length === 0 && !blockedNodes.has(id) ? shortestTaintChain(id) : null
    const isDirectlyTainted = direct.length > 0 || blockedNodes.has(id)
    const isTransitivelyTainted = transitiveChain !== null

    const requiredChains = []
    for (const reqTarget of [...(requiredTargetsById.get(id) ?? [])].sort(compare)) {
      const blockedChain = reachesBlockedFrom(reqTarget)
      if (blockedChain) {
        requiredChains.push([id, ...blockedChain])
      }
    }
    const mustRefuseWholeArtifact = requiredChains.length > 0 || direct.some((f) => f.kind === 'required-private-prerequisite')

    let disposition = 'allow'
    if (blockedNodes.has(id)) {
      disposition = unclassifiedIds.has(id) ? 'quarantine-unclassified' : 'refuse-policy-blocked'
    } else if (mustRefuseWholeArtifact) {
      disposition = 'refuse-whole-artifact'
    } else if (isDirectlyTainted || isTransitivelyTainted) {
      disposition = 'block-or-redact'
    }

    if (disposition === 'allow') {
      allowed += 1
    } else {
      blockedCount += 1
      if (unclassifiedIds.has(id)) unclassifiedQuarantined += 1
      if (mustRefuseWholeArtifact) wholeArtifactRefusals += 1
      if (isDirectlyTainted) directTaintCount += 1
      else if (isTransitivelyTainted) transitiveTaintCount += 1
    }

    const itemFindings = [...direct]
    if (isTransitivelyTainted) {
      itemFindings.push({
        kind: 'transitive-taint',
        chain: transitiveChain,
        hops: transitiveChain.length - 1,
      })
    }
    for (const chain of requiredChains) {
      itemFindings.push({
        kind: 'required-dependency-reaches-blocked',
        chain,
      })
    }

    decisions.push({
      id,
      disposition,
      taintKind: blockedNodes.has(id) ? 'policy-blocked' : isDirectlyTainted ? 'direct' : isTransitivelyTainted ? 'transitive' : 'clean',
      findings: itemFindings,
    })
    for (const f of itemFindings) {
      findings.push({ id, disposition, ...f })
    }
  }

  return {
    ok: blockedCount === 0,
    target: normalizedTarget,
    summary: {
      scanned: evaluatedIds.length,
      allowed,
      blocked: blockedCount,
      directTaint: directTaintCount,
      transitiveTaint: transitiveTaintCount,
      wholeArtifactRefusals,
      unclassifiedQuarantined,
    },
    decisions,
    findings,
  }
}
