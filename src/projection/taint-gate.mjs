import path from 'node:path'
import { scanMarkdownLinks } from '../graph/knowledge-graph.mjs'
import { PROJECTION_TARGETS, canProjectNode } from './policy.mjs'

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

const ZERO_WIDTH_RE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g
const KNOWN_FILE_EXTS = new Set(['.md', '.html', '.pdf', '.docx', '.json', '.yaml', '.yml'])

const COPIED_PRIVATE_METADATA_PATTERNS = Object.freeze([
  { label: 'copied-private-audience-metadata', pattern: /(?:^|[\s`"'(\[{,])["']?(?:kg\.)?audience["']?\s*[:=]\s*["']?(?:private|sensitive)\b/i },
  { label: 'copied-unclassified-metadata', pattern: /(?:^|[\s`"'(\[{,])["']?classification["']?\s*[:=]\s*["']?unclassified\b/i },
  { label: 'copied-private-case-token-header', pattern: /(?<![A-Za-z0-9])priv(?:ate)?[-_ ]?case[-_ ]?token(?=[-_ :/=\s`"'.,;)\]]|$)|\b(?:source[-_ ]?private[-_ ]?case|inherited[-_ ]?private[-_ ]?(?:token|case|header))\b\s*[:=]/i },
])

const PROVENANCE_TRIGGER_RE = /(?<![A-Za-z0-9])(?:copied[-_ ]?from|inherited[-_ ]?(?:from|header|token)|source[-_ ]?private)(?![A-Za-z0-9])/i
const PRIVATE_MARKER_WORD_RE = /(?<![A-Za-z0-9])(?:priv(?:ate)?(?:[-_][a-z0-9]+)*|sensitive|restricted)(?![A-Za-z0-9])/i

const REQUIRED_PREREQ_LINE_PATTERN = /\b(?:required\s+(?:[a-z]+\s+){0,2}prerequisites?\b|prerequisites?\s*\(required\)|requires_private_prerequisite\b|required_prerequisite\b)/i

function normalizeTextForScan(text) {
  return String(text ?? '').replace(ZERO_WIDTH_RE, '')
}

function safePercentDecode(value) {
  const str = String(value ?? '')
  if (!str.includes('%')) return str
  try {
    return decodeURIComponent(str)
  } catch {
    // Partial decode of valid %XX escapes so one bad escape cannot defeat decoding
    return str.replace(/%([0-9A-Fa-f]{2})/g, (match, hex) => {
      try {
        return decodeURIComponent(match)
      } catch {
        return match
      }
    })
  }
}

function normalizePosixPath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+/g, '/').trim()
}

function stripLeadingRelativeSegments(rel) {
  let current = normalizePosixPath(rel)
  while (current.startsWith('../') || current.startsWith('./')) {
    current = current.startsWith('../') ? current.slice(3) : current.slice(2)
  }
  return current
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
      const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      compiled.push({ label: 'private-canary-literal', pattern: new RegExp(escaped, 'i') })
    } else if (entry && typeof entry === 'object' && entry.pattern) {
      const re = entry.pattern instanceof RegExp
        ? new RegExp(entry.pattern.source, entry.pattern.flags.replace(/[gy]/g, ''))
        : new RegExp(String(entry.pattern), String(entry.flags ?? '').replace(/[gy]/g, ''))
      compiled.push({ label: String(entry.label || 'private-canary-pattern'), pattern: re })
    }
  }
  return compiled
}

function normalizeTitleKey(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function indexNodes(nodes) {
  const byId = new Map()
  const byIdLower = new Map()
  const byPath = new Map()
  const byPathLower = new Map()
  const byStem = new Map()
  const byBasename = new Map()
  const byTitle = new Map()
  const byDir = new Map()

  for (const node of nodes) {
    if (!node || typeof node.id !== 'string') continue
    byId.set(node.id, node)
    byIdLower.set(node.id.toLowerCase(), node)

    const titleKey = normalizeTitleKey(node.title)
    if (titleKey) {
      if (!byTitle.has(titleKey)) byTitle.set(titleKey, [])
      byTitle.get(titleKey).push(node)
    }

    const rel = normalizePosixPath(node.path)
    if (rel) {
      byPath.set(rel, node)
      byPathLower.set(rel.toLowerCase(), node)
      const withoutExt = rel.replace(/\.md$/i, '')
      if (withoutExt && !byPath.has(withoutExt)) byPath.set(withoutExt, node)
      if (withoutExt && !byPathLower.has(withoutExt.toLowerCase())) byPathLower.set(withoutExt.toLowerCase(), node)

      const dir = path.posix.dirname(rel)
      const base = path.posix.basename(rel)
      const baseLower = base.toLowerCase()
      const stemLower = baseLower.replace(/\.md$/i, '')

      if (!byBasename.has(baseLower)) byBasename.set(baseLower, [])
      byBasename.get(baseLower).push(node)
      if (!byStem.has(stemLower)) byStem.set(stemLower, [])
      byStem.get(stemLower).push(node)
      if (!byDir.has(dir)) byDir.set(dir, [])
      byDir.get(dir).push(node)
    }
  }
  return { byId, byIdLower, byPath, byPathLower, byStem, byBasename, byTitle, byDir }
}

function lookupPathInIndex(candidate, index, hits) {
  const cleaned = normalizePosixPath(candidate).replace(/\/+$/, '')
  if (!cleaned) return
  const lower = cleaned.toLowerCase()
  const tryKey = (k) => {
    const exact = index.byPath.get(k) ?? index.byPathLower.get(k.toLowerCase())
    if (exact) hits.set(exact.id, exact)
  }
  tryKey(cleaned)
  tryKey(`${cleaned}.md`)
  // Folder links resolving to README.md / index.md (matches Atelier link resolver)
  tryKey(`${cleaned}/README.md`)
  tryKey(`${cleaned}/index.md`)
  const stripped = stripLeadingRelativeSegments(cleaned)
  if (stripped && stripped !== cleaned) {
    tryKey(stripped)
    tryKey(`${stripped}.md`)
    tryKey(`${stripped}/README.md`)
    tryKey(`${stripped}/index.md`)
  }
  if (!lower.includes('/')) {
    for (const node of index.byBasename.get(lower) ?? []) hits.set(node.id, node)
  }
}

function resolveTargetCandidates(rawHref, fromPath, index) {
  const variants = [stripFragmentAndQuery(rawHref)]
  const decoded = stripFragmentAndQuery(safePercentDecode(rawHref))
  if (decoded && decoded !== variants[0]) variants.push(decoded)

  const hits = new Map()
  const add = (node) => { if (node) hits.set(node.id, node) }

  for (const clean of variants) {
    if (!clean) continue
    if (index.byId.has(clean)) add(index.byId.get(clean))
    if (index.byIdLower.has(clean.toLowerCase())) add(index.byIdLower.get(clean.toLowerCase()))

    // Wikilink title resolution (matches Atelier link resolver)
    const titleKey = normalizeTitleKey(clean)
    if (titleKey && !clean.includes('/')) {
      for (const node of index.byTitle.get(titleKey) ?? []) add(node)
    }

    const resolved = resolveRelativePosix(fromPath, clean)
    if (resolved) lookupPathInIndex(resolved, index, hits)
    lookupPathInIndex(clean, index, hits)

    if (!clean.includes('/')) {
      const lower = clean.toLowerCase()
      for (const node of index.byBasename.get(lower) ?? []) add(node)
      for (const node of index.byStem.get(lower.replace(/\.md$/i, '')) ?? []) add(node)
    }
  }
  return [...hits.values()].sort((a, b) => compare(a.id, b.id))
}

// Strictly O(N) linear token extractor — zero polynomial regex backtracking.
function extractPathAndFilenameTokens(line) {
  const tokens = []
  const parts = String(line ?? '').split(/[\s"'`()[\]<>;,*|{}]+/)
  for (const rawPart of parts) {
    if (!rawPart || rawPart.length > 4096) continue
    // Split unquoted key=value or key:value prefixes (e.g. href=../private/p08.md)
    const subParts = [rawPart]
    const eqIdx = rawPart.indexOf('=')
    if (eqIdx > 0 && eqIdx < rawPart.length - 1) subParts.push(rawPart.slice(eqIdx + 1))
    const colonIdx = rawPart.indexOf(':')
    if (colonIdx > 0 && colonIdx < rawPart.length - 1 && !/^[a-z][a-z0-9+.-]*:\/\//i.test(rawPart)) {
      subParts.push(rawPart.slice(colonIdx + 1))
    }
    for (const raw of subParts) {
      // Trim trailing sentence punctuation (periods, colons, question/exclamation marks)
      let segment = raw
      while (segment.length > 0 && '.:?!'.includes(segment[segment.length - 1])) {
        segment = segment.slice(0, -1)
      }
      if (!segment) continue
      // Skip URLs with schemes for bare-path extraction (IDs in URLs are scanned separately)
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(segment)) continue

      const decoded = safePercentDecode(segment)
      for (const candidate of decoded !== segment ? [segment, decoded] : [segment]) {
        const clean = stripFragmentAndQuery(candidate)
        if (!clean) continue
        const ext = path.posix.extname(clean).toLowerCase()
        if (KNOWN_FILE_EXTS.has(ext) || clean.endsWith('/') || clean.includes('/')) {
          tokens.push(clean)
        }
      }
    }
  }
  return tokens
}

function hasCopiedPrivateProvenanceHeader(line) {
  const match = PROVENANCE_TRIGGER_RE.exec(line)
  if (!match) return false
  const tail = line.slice(match.index + match[0].length)
  return PRIVATE_MARKER_WORD_RE.test(tail)
}

function lineContainsBlockedId(lineLower, blockedIdLower) {
  let idx = lineLower.indexOf(blockedIdLower)
  while (idx !== -1) {
    const before = idx > 0 ? lineLower[idx - 1] : ''
    const afterIdx = idx + blockedIdLower.length
    const after = afterIdx < lineLower.length ? lineLower[afterIdx] : ''
    const after2 = afterIdx + 1 < lineLower.length ? lineLower[afterIdx + 1] : ''
    // Allow boundary before ID including whitespace, punctuation, '/', or ':' (URLs & prefixes like ref:sol:p01)
    const beforeOk = !before || !/[a-z0-9_-]/.test(before)
    // Allow sentence-ending period not followed by alphanumeric (e.g. "sol:p06.")
    const afterOk = !after || (!/[a-z0-9_:/-]/.test(after) && !(after === '.' && /[a-z0-9]/.test(after2)))
    if (beforeOk && afterOk) return true
    idx = lineLower.indexOf(blockedIdLower, idx + 1)
  }
  return false
}

/**
 * Gate B recipient-byte taint and disclosure gate.
 *
 * Strictly fail-closed:
 *  - Unrecognized projection targets throw rather than silently defaulting to 'local'.
 *  - Artifacts absent from the graph fail closed as 'refuse-unknown-artifact' unless an
 *    explicit policy-allowed audience is declared on the artifact.
 *  - Inspects declared relations, graph edges, and emitted recipient bytes (linear O(N))
 *    including title wikilinks, percent-encoded paths, folder README/index links, bare paths,
 *    same-folder filenames, copied private metadata/JSON/YAML headers, and redacted canaries.
 *  - Propagates multi-hop transitive taint and emits 'refuse-whole-artifact' whenever a
 *    required dependency (inline, multiline section, or explicit) reaches a blocked, tainted,
 *    or unknown node.
 */
export function evaluateRecipientByteTaint({
  graph,
  target = 'public',
  artifacts = [],
  requiredDependenciesById = {},
  privateCanaryPatterns = [],
} = {}) {
  if (typeof target !== 'string' || !Object.hasOwn(PROJECTION_TARGETS, target)) {
    throw new Error(`unknown projection target: ${String(target)}`)
  }
  const normalizedTarget = target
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
  const blockedIdEntries = [...blockedNodes.keys()]
    .sort(compare)
    .map((id) => ({ id, lower: id.toLowerCase() }))

  const directFindingsById = new Map()
  const requiredTargetsById = new Map()
  const outgoingRefs = new Map()
  const unknownArtifactIds = new Set()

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

  // 2. Recipient-byte inspection on artifacts (fail-closed even when id is missing/blank)
  const normalizedArtifactIds = []
  for (let artifactIdx = 0; artifactIdx < artifacts.length; artifactIdx += 1) {
    const artifact = artifacts[artifactIdx]
    const hasValidId = Boolean(artifact && typeof artifact.id === 'string' && artifact.id.trim())
    const artifactId = hasValidId ? artifact.id : `__missing_artifact_id_${artifactIdx}__`
    normalizedArtifactIds.push(artifactId)

    const node = hasValidId ? (allIndex.byId.get(artifactId) ?? null) : null
    const fromPath = artifact?.path ?? node?.path ?? ''

    for (const reqTarget of Array.isArray(artifact?.requiredDependencies) ? artifact.requiredDependencies : []) {
      addRequired(artifactId, reqTarget)
      addRef(artifactId, reqTarget)
    }

    if (!hasValidId) {
      unknownArtifactIds.add(artifactId)
      addFinding(artifactId, {
        kind: 'missing-artifact-id',
        reasons: ['missing-or-blank-artifact-id'],
      })
    } else if (blockedNodes.has(artifactId)) {
      addFinding(artifactId, {
        kind: unclassifiedIds.has(artifactId) ? 'unclassified-quarantined' : 'policy-blocked-node',
        reasons: blockedNodes.get(artifactId).reasons,
      })
    } else if (!node) {
      // Fail closed for artifacts absent from the graph unless explicit policy-allowed audience is declared
      const explicitVerdict = artifact.audience !== undefined
        ? canProjectNode({ id: artifactId, audience: artifact.audience, classification: artifact.classification }, normalizedTarget)
        : { ok: false, reasons: ['unknown-artifact-not-in-graph'] }
      if (!explicitVerdict.ok) {
        unknownArtifactIds.add(artifactId)
        addFinding(artifactId, {
          kind: 'unknown-artifact-not-in-graph',
          reasons: explicitVerdict.reasons,
        })
      }
    }

    const decoded = decodeArtifactBytes(artifact?.bytes)
    if (!decoded.ok) {
      addFinding(artifactId, { kind: 'unscannable-recipient-bytes', reason: decoded.reason })
      continue
    }
    const rawText = decoded.text
    const text = normalizeTextForScan(rawText)

    // Pre-compute per-line required-prerequisite mask & line-start offsets so BOTH
    // scanMarkdownLinks (wikilinks, embeds, title links, ref links) AND bare-path scans
    // trigger `addRequired` inside required-prerequisite lines/sections (including loose lists).
    const lines = text.split('\n')
    const lineStarts = new Array(lines.length)
    let offsetCursor = 0
    for (let i = 0; i < lines.length; i += 1) {
      lineStarts[i] = offsetCursor
      offsetCursor += lines[i].length + 1
    }
    const offsetToLineIdx = (offset) => {
      if (typeof offset !== 'number' || offset < 0) return -1
      let lo = 0
      let hi = lineStarts.length - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (lineStarts[mid] <= offset) lo = mid + 1
        else hi = mid - 1
      }
      return Math.max(0, hi)
    }

    const requiredLineMask = new Array(lines.length).fill(false)
    let requiredSectionKind = null // 'heading' | 'label' | null
    let sawPrereqItemInSection = false
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const trimmed = line.trim()
      const isHeading = /^#{1,6}\s+/.test(trimmed)
      const isListItem = /^(?:[-*+]|\d+[.)])\s+/.test(trimmed)
      const isIndentedContinuation = /^(?:\s{2,}|\t)\S/.test(line)
      const isRequiredHeaderOrLine = REQUIRED_PREREQ_LINE_PATTERN.test(line)
      const trimmedUnwrapped = trimmed.replace(/^[*_]+|[*_]+$/g, '').trim()

      if (isHeading) {
        requiredSectionKind = isRequiredHeaderOrLine ? 'heading' : null
        sawPrereqItemInSection = false
      } else if (isRequiredHeaderOrLine && trimmedUnwrapped.endsWith(':')) {
        requiredSectionKind = 'label'
        sawPrereqItemInSection = false
      } else if (requiredSectionKind === 'label' && trimmed === '' && sawPrereqItemInSection) {
        // Keep label section open across blank lines if next non-blank line continues a list or indented block
        let nextNonBlankRaw = ''
        for (let j = i + 1; j < lines.length; j += 1) {
          if (lines[j].trim()) { nextNonBlankRaw = lines[j]; break }
        }
        const nextTrim = nextNonBlankRaw.trim()
        const continuesBlock = /^(?:[-*+]|\d+[.)])\s+/.test(nextTrim) || /^(?:\s{2,}|\t)\S/.test(nextNonBlankRaw)
        if (!continuesBlock) {
          requiredSectionKind = null
          sawPrereqItemInSection = false
        }
      } else if (requiredSectionKind === 'label' && !isListItem && !isIndentedContinuation && sawPrereqItemInSection && trimmed.length > 0 && !isRequiredHeaderOrLine) {
        requiredSectionKind = null
        sawPrereqItemInSection = false
      }
      // Heading sections (`## Required prerequisites`) stay open until the next heading,
      // covering intro paragraphs, second paragraphs, loose lists, and indented continuations.
      const isRequiredContext = isRequiredHeaderOrLine || (requiredSectionKind !== null && !isHeading && trimmed.length > 0)
      if (requiredSectionKind !== null && !isHeading && trimmed.length > 0) sawPrereqItemInSection = true
      requiredLineMask[i] = isRequiredContext
    }

    // 2a. Markdown links, reference-style links, wikilinks, embeds via Atelier's canonical scanner
    const occurrences = scanMarkdownLinks(text)
    for (const occ of occurrences) {
      const occLineIdx = offsetToLineIdx(occ.range?.start)
      const inRequired = occLineIdx >= 0 && requiredLineMask[occLineIdx]
      const resolvedAll = resolveTargetCandidates(occ.href, fromPath, allIndex)
      for (const targetNode of resolvedAll) {
        addRef(artifactId, targetNode.id)
        if (inRequired) addRequired(artifactId, targetNode.id)
      }
      const resolvedBlocked = resolveTargetCandidates(occ.href, fromPath, blockedIndex)
      for (const blockedTarget of resolvedBlocked) {
        if (inRequired) addRequired(artifactId, blockedTarget.id)
        addFinding(artifactId, {
          kind: inRequired
            ? 'required-private-prerequisite'
            : occ.embed
              ? 'wikilink-embed-to-blocked'
              : occ.syntax === 'wikilink'
                ? 'wikilink-to-blocked'
                : 'markdown-link-to-blocked',
          syntax: occ.syntax,
          embed: Boolean(occ.embed),
          targetId: blockedTarget.id,
          offset: occ.range?.start ?? null,
        })
      }
    }

    // 2b. Line-by-line scan (O(N))
    const matchedCanaryLabelsOnLines = new Set()

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const lineNo = i + 1
      const isRequiredContext = requiredLineMask[i]

      // Resolve bare path and same-folder filename tokens linearly
      const pathTokens = extractPathAndFilenameTokens(line)
      const seenBlockedPathIdsOnLine = new Set()
      for (const token of pathTokens) {
        const resolvedAll = resolveTargetCandidates(token, fromPath, allIndex)
        for (const targetNode of resolvedAll) {
          addRef(artifactId, targetNode.id)
          if (isRequiredContext) addRequired(artifactId, targetNode.id)
        }
        const resolvedBlocked = resolveTargetCandidates(token, fromPath, blockedIndex)
        for (const blockedTarget of resolvedBlocked) {
          if (seenBlockedPathIdsOnLine.has(blockedTarget.id)) continue
          seenBlockedPathIdsOnLine.add(blockedTarget.id)
          addRef(artifactId, blockedTarget.id)
          if (isRequiredContext) addRequired(artifactId, blockedTarget.id)
          addFinding(artifactId, {
            kind: isRequiredContext ? 'required-private-prerequisite' : 'bare-private-path-in-recipient-bytes',
            targetId: blockedTarget.id,
            targetPath: normalizePosixPath(blockedTarget.path),
            line: lineNo,
          })
        }
      }

      // Linear blocked ID match across both raw and percent-decoded line (case-insensitive)
      const decodedLine = safePercentDecode(line)
      const lineVariants = decodedLine !== line ? [line.toLowerCase(), decodedLine.toLowerCase()] : [line.toLowerCase()]
      for (const { id: blockedId, lower } of blockedIdEntries) {
        if (lineVariants.some((variant) => lineContainsBlockedId(variant, lower))) {
          addRef(artifactId, blockedId)
          if (isRequiredContext) addRequired(artifactId, blockedId)
          addFinding(artifactId, {
            kind: isRequiredContext ? 'required-private-prerequisite' : 'private-id-in-recipient-bytes',
            targetId: blockedId,
            line: lineNo,
          })
        }
      }

      for (const { label, pattern } of COPIED_PRIVATE_METADATA_PATTERNS) {
        if (pattern.test(line)) {
          addFinding(artifactId, { kind: label, line: lineNo })
        }
      }
      if (hasCopiedPrivateProvenanceHeader(line)) {
        addFinding(artifactId, { kind: 'copied-private-provenance-header', line: lineNo })
      }

      for (const { label, pattern } of compiledCanaries) {
        if (pattern.test(line) || (decodedLine !== line && pattern.test(decodedLine))) {
          matchedCanaryLabelsOnLines.add(label)
          addFinding(artifactId, {
            kind: 'private-canary-in-recipient-bytes',
            label,
            line: lineNo,
            redacted: true,
          })
        }
      }
    }

    // 2c. Catch line-broken or cross-line split canaries (whitespace/newline collapsed)
    if (compiledCanaries.length > 0) {
      const collapsed = text.replace(/\r?\n\s*/g, '')
      const spaceCollapsed = text.replace(/\s+/g, ' ')
      for (const { label, pattern } of compiledCanaries) {
        if (matchedCanaryLabelsOnLines.has(label)) continue
        if (pattern.test(collapsed) || pattern.test(spaceCollapsed)) {
          addFinding(artifactId, {
            kind: 'private-canary-in-recipient-bytes',
            label,
            line: null,
            redacted: true,
          })
        }
      }
    }
  }

  // 3. Multi-hop transitive taint closure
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

  const reachesTaintedOrBlockedFrom = (startId) => {
    if (!allIndex.byId.has(startId)) return { kind: 'unknown-required-dependency', chain: [startId] }
    if (directlyTainted.has(startId)) return { kind: 'required-dependency-reaches-tainted', chain: [startId] }
    const visited = new Set([startId])
    const queue = [[startId]]
    while (queue.length > 0) {
      const chain = queue.shift()
      const current = chain[chain.length - 1]
      for (const next of [...(outgoingRefs.get(current) ?? [])].sort(compare)) {
        if (visited.has(next)) continue
        const nextChain = [...chain, next]
        if (directlyTainted.has(next)) return { kind: 'required-dependency-reaches-tainted', chain: nextChain }
        visited.add(next)
        queue.push(nextChain)
      }
    }
    return null
  }

  const evaluatedIds = artifacts.length > 0
    ? [...new Set(normalizedArtifactIds)].sort(compare)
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

    const requiredFindings = []
    for (const reqTarget of [...(requiredTargetsById.get(id) ?? [])].sort(compare)) {
      const reached = reachesTaintedOrBlockedFrom(reqTarget)
      if (reached) {
        requiredFindings.push({
          kind: reached.kind,
          chain: [id, ...reached.chain],
        })
      }
    }
    const mustRefuseWholeArtifact = requiredFindings.length > 0 || direct.some((f) => f.kind === 'required-private-prerequisite')

    let disposition = 'allow'
    if (blockedNodes.has(id)) {
      disposition = unclassifiedIds.has(id) ? 'quarantine-unclassified' : 'refuse-policy-blocked'
    } else if (unknownArtifactIds.has(id)) {
      disposition = 'refuse-unknown-artifact'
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
    itemFindings.push(...requiredFindings)

    decisions.push({
      id,
      disposition,
      taintKind: blockedNodes.has(id)
        ? 'policy-blocked'
        : unknownArtifactIds.has(id)
          ? 'unknown-artifact'
          : isDirectlyTainted
            ? 'direct'
            : isTransitivelyTainted
              ? 'transitive'
              : 'clean',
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
