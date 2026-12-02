import fs from 'node:fs'
import path from 'node:path'
import { commandMap } from '../cli/run.mjs'
import { safeCommandMessage } from '../cli/command-failure.mjs'
import { bytesAt, digest, objectDigest, relativeFile, stat, workspaceRoot } from '../capabilities/files.mjs'
import { realPathAsStored } from '../project/private-state.mjs'
import {
  inspectPendingPracticeTransaction,
  probeInstructionExchange,
  publishExistingFileAtomically,
  withInstructionOperationLock,
  writeQuarantineBytes,
} from './region-writer.mjs'
import {
  CURRENT_TOOLING_REV,
  CURRENT_TOOLING_SHA256,
  TOOLING_BLOCK_BODY,
  TOOLING_REV_LEDGER,
  hashBlockBody,
  normalizeBlockBody,
  renderToolingBlock,
} from './tooling-block.mjs'
import {
  MAX_INSTRUCTION_TARGET_BYTES,
  MAX_INSTRUCTION_TARGET_SEGMENTS,
  extractInlineCodeSpans,
  normalizeSyntacticInstructionTarget,
  parseGovernedUnits,
  scanMarkdownLines,
  stripInlineCodeSpans,
} from './units.mjs'

export { parseGovernedUnits, scanMarkdownLines }

export function sanitizeDiagnosticTarget(raw) {
  try {
    return normalizeSyntacticInstructionTarget(raw)
  } catch {
    return '<invalid-target>'
  }
}

export const ATELIER_INSTRUCTIONS_STATUS_SCHEMA = 'mnstry.atelier-instructions-status@v1'
export const ATELIER_INSTRUCTIONS_PLAN_SCHEMA = 'mnstry.atelier-instructions-plan@v1'
export const ATELIER_INSTRUCTIONS_RECEIPT_SCHEMA = 'mnstry.atelier-instructions-receipt@v1'
export const ATELIER_INSTRUCTIONS_AUDIT_SCHEMA = 'mnstry.atelier-instructions-audit@v1'

export const ROOT_INSTRUCTION_NAMES = Object.freeze(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'])
const ALLOWED_BASENAMES = new Set(ROOT_INSTRUCTION_NAMES)
export const HOST_SIZE_BUDGET_BYTES = Object.freeze({
  'AGENTS.md': 32768,
  'CLAUDE.md': 40960,
  'GEMINI.md': 40960,
})

const KNOWN_SUBCOMMANDS = Object.freeze({
  instructions: new Set(['status', 'sync', 'remove', 'audit', 'observe', 'candidates', 'baseline']),
  skills: new Set(['audit', 'observe', 'candidates', 'sync']),
  practice: new Set(['plan', 'apply', 'status', 'context', 'recover', 'abandon']),
  enroll: new Set(['documents']),
  context: new Set(['flow', 'resolve', 'capabilities', 'proposal']),
  boundary: new Set(['check', 'doctor', 'push-check', 'audit', 'install-hooks']),
  lock: new Set(['check', 'write', 'provenance']),
  extension: new Set(['init', 'validate', 'seal', 'bundle']),
  'extension-pack': new Set(['validate', 'list']),
  distribution: new Set(['check']),
  disclosure: new Set(['check']),
  attestation: new Set(['hash', 'sign', 'verify', 'keygen']),
  feedback: new Set(['create', 'check']),
  announcements: new Set(['list', 'verify', 'show']),
  config: new Set(['check']),
  support: new Set(['bundle']),
  knowledge: new Set(['check', 'context', 'evaluate', 'dashboard', 'session', 'semantic']),
  readiness: new Set(['protocols', 'journey', 'run', 'packet', 'export']),
  upgrade: new Set(['plan', 'explain', 'apply', 'status', 'recover', 'closure']),
  sync: new Set(['enroll', 'status', 'reconcile', 'run', 'plan', 'commit', 'pause', 'freeze', 'resume', 'trace']),
})

const MAX_SYMLINK_HOPS = 16
const portablePath = (value) => String(value).split(path.sep).join('/')
const stableCompare = (left, right) => String(left).localeCompare(String(right), 'en')

function lstatIfPresent(file) {
  try {
    return fs.lstatSync(file)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function escapes(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative.startsWith('..') || path.isAbsolute(relative)
}

function safeErrorMessage(error, fallback) {
  const safe = safeCommandMessage(error)
  if (safe !== null) return safe
  return typeof error?.code === 'string' ? `${fallback} (${error.code})` : fallback
}

export function detectDominantEol(lines) {
  let crlf = 0
  let lf = 0
  for (const line of lines) {
    if (line.eol === '\r\n') crlf += 1
    else if (line.eol === '\n') lf += 1
  }
  return crlf > lf ? '\r\n' : '\n'
}

function parseStartMarkerLine(trimmedRight, currentRev) {
  const exact = /^<!-- atelier:tooling:start(?: (.+))? -->$/.exec(trimmedRight)
  if (!exact) {
    return { validSyntax: false, malformedReason: 'malformed tooling start marker syntax' }
  }
  const attrSegment = exact[1]
  if (!attrSegment) {
    return { validSyntax: false, malformedReason: 'tooling start marker requires rev and sha256 attributes' }
  }
  const tokens = attrSegment.trim().split(/\s+/)
  const attrs = new Map()
  for (const token of tokens) {
    const kv = /^([a-z][a-z0-9_-]*)=([^\s]+)$/.exec(token)
    if (!kv) {
      return { validSyntax: false, malformedReason: 'malformed tooling attribute entry' }
    }
    if (attrs.has(kv[1])) {
      return { validSyntax: false, malformedReason: 'duplicate tooling attribute' }
    }
    attrs.set(kv[1], kv[2])
  }
  const revRaw = attrs.get('rev')
  const shaRaw = attrs.get('sha256')
  if (!revRaw || !/^[1-9][0-9]{0,5}$/.test(revRaw)) {
    return { validSyntax: false, malformedReason: 'tooling start marker requires positive integer rev' }
  }
  const rev = Number(revRaw)
  if (!shaRaw || !/^[0-9a-f]{64}$/.test(shaRaw)) {
    return { validSyntax: false, malformedReason: 'tooling start marker requires 64-char lowercase hex sha256' }
  }
  const extraKeys = [...attrs.keys()].filter((k) => k !== 'rev' && k !== 'sha256')
  if (extraKeys.length && rev <= currentRev) {
    return {
      validSyntax: false,
      malformedReason: 'unknown attribute(s) in tooling start marker',
    }
  }
  return { validSyntax: true, rev, sha256: shaRaw, extraKeys }
}

/**
 * Parse and classify the Atelier tooling block from raw file bytes using strict
 * 7-state precedence: malformed > absent > older-cli > marker-repair > drifted > stale > current.
 */
export function parseToolingBlock(
  inputBuffer,
  {
    currentRev = CURRENT_TOOLING_REV,
    revLedger = TOOLING_REV_LEDGER,
  } = {},
) {
  const buffer = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer)
  const scan = scanMarkdownLines(buffer)
  const shippedHash = revLedger[currentRev] ?? CURRENT_TOOLING_SHA256
  const eol = detectDominantEol(scan.lines)

  if (scan.unclosedFenceAtEof) {
    return {
      state: 'malformed',
      hasBom: scan.hasBom,
      eol,
      lines: scan.lines,
      startIdx: null,
      endIdx: null,
      startLine: null,
      endLine: null,
      marker: null,
      bodyHash: null,
      bodyBytes: null,
      blockBytes: null,
      malformedLines: [scan.unclosedFenceStartLine],
      reason: `unclosed fenced code block starting at line ${scan.unclosedFenceStartLine}`,
    }
  }

  const starts = []
  const ends = []
  const strayToolingLines = []

  for (let idx = 0; idx < scan.lines.length; idx += 1) {
    const line = scan.lines[idx]
    if (line.inFence) continue
    const trimmedRight = line.text.replace(/[ \t]+$/, '')
    if (/^<!--\s*atelier:tooling:start(?=$|\s|-->)/.test(trimmedRight)) {
      const parsedAttr = parseStartMarkerLine(trimmedRight, currentRev)
      starts.push({ idx, line, ...parsedAttr })
    } else if (/^<!--\s*atelier:tooling:end(?=$|\s|-->)/.test(trimmedRight)) {
      const validEnd = trimmedRight === '<!-- atelier:tooling:end -->'
      ends.push({
        idx,
        line,
        validSyntax: validEnd,
        malformedReason: validEnd ? null : 'malformed tooling end marker syntax',
      })
    } else if (/<!--\s*atelier:tooling\b/.test(stripInlineCodeSpans(line.text))) {
      strayToolingLines.push(line.lineNumber)
    }
  }

  const makeMalformed = (reason, malformedLines = []) => ({
    state: 'malformed',
    hasBom: scan.hasBom,
    eol,
    lines: scan.lines,
    startIdx: starts[0]?.idx ?? null,
    endIdx: ends[0]?.idx ?? null,
    startLine: starts[0]?.line ?? null,
    endLine: ends[0]?.line ?? null,
    marker: null,
    bodyHash: null,
    bodyBytes: null,
    blockBytes: null,
    malformedLines,
    reason,
  })

  const formatLineList = (nums) => (
    nums.length <= 10 ? nums.join(', ') : `${nums.slice(0, 10).join(', ')} (+${nums.length - 10} more)`
  )

  if (strayToolingLines.length) {
    return makeMalformed(`invalid atelier:tooling marker at line(s) ${formatLineList(strayToolingLines)}`, strayToolingLines)
  }
  if (starts.length > 1 || ends.length > 1) {
    const nums = [...starts, ...ends].map((m) => m.line.lineNumber).sort((a, b) => a - b)
    return makeMalformed(`duplicate atelier:tooling markers at line(s) ${formatLineList(nums)}`, nums)
  }
  if (starts.length !== ends.length) {
    const only = starts[0] ?? ends[0]
    return makeMalformed(
      `orphan tooling ${starts.length ? 'start' : 'end'} marker at line ${only.line.lineNumber}`,
      [only.line.lineNumber],
    )
  }
  if (starts.length === 0) {
    return {
      state: 'absent',
      hasBom: scan.hasBom,
      eol,
      lines: scan.lines,
      startIdx: null,
      endIdx: null,
      startLine: null,
      endLine: null,
      marker: null,
      bodyHash: null,
      bodyBytes: null,
      blockBytes: null,
      malformedLines: [],
      reason: null,
    }
  }

  const startMatch = starts[0]
  const endMatch = ends[0]
  if (endMatch.idx <= startMatch.idx) {
    const nums = [endMatch.line.lineNumber, startMatch.line.lineNumber]
    return makeMalformed(`tooling end marker precedes start marker (lines ${nums.join(', ')})`, nums)
  }
  if (!startMatch.validSyntax) {
    return makeMalformed(`${startMatch.malformedReason} at line ${startMatch.line.lineNumber}`, [startMatch.line.lineNumber])
  }
  if (!endMatch.validSyntax) {
    return makeMalformed(`${endMatch.malformedReason} at line ${endMatch.line.lineNumber}`, [endMatch.line.lineNumber])
  }

  for (let i = startMatch.idx + 1; i < endMatch.idx; i += 1) {
    const inner = scan.lines[i]
    if (/^(?:<{7}(?: |\t|$)|={7}[ \t]*$|>{7}(?: |\t|$))/.test(inner.text)) {
      return makeMalformed(`unresolved merge conflict marker inside tooling block at line ${inner.lineNumber}`, [inner.lineNumber])
    }
    if (!inner.inFence && /<!--\s*atelier:/.test(inner.text)) {
      return makeMalformed(`nested atelier marker inside tooling block at line ${inner.lineNumber}`, [inner.lineNumber])
    }
  }

  const bodyLines = scan.lines.slice(startMatch.idx + 1, endMatch.idx)
  const rawBodyText = bodyLines.map((l) => l.text).join('\n')
  const bodyHash = hashBlockBody(rawBodyText)
  const bodyStartByte = bodyLines.length ? bodyLines[0].startByte : startMatch.line.endByte
  const bodyEndByte = bodyLines.length ? bodyLines.at(-1).contentEndByte : bodyStartByte
  const bodyBytes = Buffer.from(buffer.subarray(bodyStartByte, bodyEndByte))
  const blockBytes = Buffer.from(buffer.subarray(startMatch.line.startByte, endMatch.line.endByte))
  const marker = { rev: startMatch.rev, sha256: startMatch.sha256, extraKeys: startMatch.extraKeys }

  let state
  let reason = null
  if (marker.rev > currentRev) {
    state = 'older-cli'
    reason = `block rev=${marker.rev} is newer than installed CLI guidance rev=${currentRev}`
  } else if (bodyHash !== marker.sha256 && marker.rev === currentRev && bodyHash === shippedHash) {
    state = 'marker-repair'
    reason = 'tooling block body matches current guidance but marker sha256 differs'
  } else if (bodyHash !== marker.sha256) {
    state = 'drifted'
    reason = 'tooling block body was locally modified inside markers'
  } else if (marker.rev < currentRev || (marker.rev === currentRev && marker.sha256 !== shippedHash)) {
    state = 'stale'
    reason = marker.rev < currentRev
      ? `tooling block rev=${marker.rev} is behind current rev=${currentRev}`
      : 'tooling block sha256 differs from current guidance ledger'
  } else {
    state = 'current'
  }

  return {
    state,
    hasBom: scan.hasBom,
    eol,
    lines: scan.lines,
    startIdx: startMatch.idx,
    endIdx: endMatch.idx,
    startLine: startMatch.line,
    endLine: endMatch.line,
    marker,
    bodyHash,
    bodyBytes,
    blockBytes,
    malformedLines: [],
    reason,
  }
}

/**
 * Compute post-image bytes for `sync` while preserving every surrounding byte bit-for-bit.
 */
export function computeSyncedBytes(
  originalBuffer,
  parsed,
  {
    rev = CURRENT_TOOLING_REV,
    body = TOOLING_BLOCK_BODY,
    revLedger = TOOLING_REV_LEDGER,
  } = {},
) {
  const original = Buffer.isBuffer(originalBuffer) ? originalBuffer : Buffer.from(originalBuffer)
  const shippedHash = hashBlockBody(body)
  const eol = parsed.eol || '\n'
  const eolBytes = Buffer.from(eol, 'utf8')
  const renderedBlockBytes = Buffer.from(renderToolingBlock({ rev, body, eol }), 'utf8')

  let nextBuffer
  if (parsed.state === 'absent') {
    if (parsed.lines.length === 0) {
      nextBuffer = Buffer.concat([original, renderedBlockBytes, eolBytes])
    } else {
      const last = parsed.lines.at(-1)
      if (last.eol === '') {
        nextBuffer = Buffer.concat([original, eolBytes, eolBytes, renderedBlockBytes, eolBytes])
      } else if (last.text === '') {
        nextBuffer = Buffer.concat([original, renderedBlockBytes, eolBytes])
      } else {
        nextBuffer = Buffer.concat([original, eolBytes, renderedBlockBytes, eolBytes])
      }
    }
  } else if (parsed.state === 'marker-repair') {
    const startMarker = Buffer.from(`<!-- atelier:tooling:start rev=${rev} sha256=${shippedHash} -->`, 'utf8')
    nextBuffer = Buffer.concat([
      original.subarray(0, parsed.startLine.startByte),
      startMarker,
      original.subarray(parsed.startLine.contentEndByte),
    ])
  } else if (parsed.state === 'stale' || parsed.state === 'drifted') {
    nextBuffer = Buffer.concat([
      original.subarray(0, parsed.startLine.startByte),
      renderedBlockBytes,
      original.subarray(parsed.endLine.contentEndByte),
    ])
  } else if (parsed.state === 'current') {
    nextBuffer = Buffer.from(original)
  } else {
    throw new Error(`cannot compute synced bytes for state ${parsed.state}`)
  }

  const verifyLedger = { ...revLedger, [rev]: shippedHash }
  const reparsed = parseToolingBlock(nextBuffer, { currentRev: rev, revLedger: verifyLedger })
  if (reparsed.state !== 'current') {
    throw new Error(`post-plan verification failed: expected current block, got ${reparsed.state}`)
  }
  return nextBuffer
}

/**
 * Compute post-image bytes for `remove` while preserving surrounding bytes and BOM.
 */
export function computeRemovedBytes(originalBuffer, parsed) {
  const original = Buffer.isBuffer(originalBuffer) ? originalBuffer : Buffer.from(originalBuffer)
  if (parsed.state === 'absent') return Buffer.from(original)
  if (parsed.state === 'malformed' || parsed.startIdx === null || parsed.endIdx === null) {
    throw new Error(`cannot remove tooling block in state ${parsed.state}`)
  }

  const lines = parsed.lines
  const startIdx = parsed.startIdx
  const endIdx = parsed.endIdx
  let removeStartByte = lines[startIdx].startByte
  let removeEndByte = lines[endIdx].endByte

  if (startIdx > 0 && lines[startIdx - 1].text === '') {
    removeStartByte = lines[startIdx - 1].startByte
  } else if (startIdx === 0 && endIdx + 1 < lines.length && lines[endIdx + 1].text === '') {
    removeEndByte = lines[endIdx + 1].endByte
  }

  const nextBuffer = Buffer.concat([
    original.subarray(0, removeStartByte),
    original.subarray(removeEndByte),
  ])
  const reparsed = parseToolingBlock(nextBuffer)
  if (reparsed.state !== 'absent') {
    throw new Error(`post-plan removal verification failed: expected absent, got ${reparsed.state}`)
  }
  return nextBuffer
}

/**
 * Resolve an in-repo instruction path without calling `within()` on symlinks first,
 * walking every segment with `lstatSync` to prevent escapes, cycles, or unrelated links.
 */
export function resolveInstructionPath(realRoot, storedRoot, aliasInput) {
  let normalizedAlias
  try {
    normalizedAlias = normalizeSyntacticInstructionTarget(aliasInput)
  } catch (error) {
    return {
      alias: '<invalid-target>',
      exists: false,
      error: error.message || 'instruction target must be a repository-relative POSIX path',
    }
  }

  let parts = normalizedAlias.split('/')
  let currentDir = realRoot
  let hops = 0
  let sawSymlink = false
  const visitedLinks = new Set()
  const rootPrefixes = [...new Set([realRoot, storedRoot, fs.realpathSync(realRoot)])]

  while (parts.length > 0) {
    const seg = parts.shift()
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (currentDir === realRoot) {
        return { alias: normalizedAlias, exists: false, error: sawSymlink ? 'symlink escapes repository root' : 'instruction target escapes repository root' }
      }
      currentDir = path.dirname(currentDir)
      if (escapes(realRoot, currentDir)) {
        return { alias: normalizedAlias, exists: false, error: 'instruction target escapes repository root' }
      }
      continue
    }

    let dirEntries
    try {
      dirEntries = fs.readdirSync(currentDir)
    } catch {
      return { alias: normalizedAlias, exists: false, error: sawSymlink ? 'dangling symlink target' : null, missing: !sawSymlink }
    }
    if (!dirEntries.includes(seg)) {
      return {
        alias: normalizedAlias,
        exists: false,
        error: sawSymlink ? 'dangling symlink target' : null,
        missing: !sawSymlink,
      }
    }

    const nextPath = path.join(currentDir, seg)
    const entry = lstatIfPresent(nextPath)
    if (!entry) {
      return {
        alias: normalizedAlias,
        exists: false,
        error: sawSymlink ? 'dangling symlink target' : null,
        missing: !sawSymlink,
      }
    }

    if (entry.isSymbolicLink()) {
      sawSymlink = true
      if (visitedLinks.has(nextPath) || ++hops > MAX_SYMLINK_HOPS) {
        return { alias: normalizedAlias, exists: true, error: 'symlink cycle or depth limit exceeded' }
      }
      visitedLinks.add(nextPath)
      const linkTarget = fs.readlinkSync(nextPath)
      if (!linkTarget || linkTarget.includes('\\')) {
        return { alias: normalizedAlias, exists: true, error: 'invalid symlink target in instruction path' }
      }
      if (path.isAbsolute(linkTarget)) {
        const matchedPrefix = rootPrefixes.find((prefix) => linkTarget.startsWith(`${prefix}${path.sep}`))
        if (!matchedPrefix) {
          return { alias: normalizedAlias, exists: true, error: 'symlink escapes repository root' }
        }
        const rel = linkTarget.slice(matchedPrefix.length + 1)
        const targetParts = rel.split(path.sep).filter(Boolean)
        parts = [...targetParts, ...parts]
        currentDir = realRoot
      } else {
        const targetParts = linkTarget.split('/').filter(Boolean)
        parts = [...targetParts, ...parts]
      }
      continue
    }

    if (parts.length > 0) {
      if (!entry.isDirectory()) {
        return { alias: normalizedAlias, exists: true, error: 'non-directory path component in instruction target' }
      }
      currentDir = nextPath
      continue
    }

    if (!entry.isFile()) {
      return { alias: normalizedAlias, exists: true, error: 'instruction target must be a regular file' }
    }

    let aliasStat
    try {
      aliasStat = fs.statSync(path.join(storedRoot, normalizedAlias))
    } catch (error) {
      return { alias: normalizedAlias, exists: true, error: safeErrorMessage(error, 'unable to verify alias destination') }
    }
    if (entry.ino !== 0 && (entry.dev !== aliasStat.dev || entry.ino !== aliasStat.ino)) {
      return { alias: normalizedAlias, exists: true, error: 'resolved target does not match alias destination' }
    }

    const storedTarget = realPathAsStored(nextPath)
    if (escapes(storedRoot, storedTarget)) {
      return { alias: normalizedAlias, exists: true, error: 'instruction target escapes repository root' }
    }
    const canonicalTarget = portablePath(path.relative(storedRoot, storedTarget))
    try {
      relativeFile(canonicalTarget)
    } catch (error) {
      return { alias: normalizedAlias, exists: true, error: error.message }
    }
    if (!ALLOWED_BASENAMES.has(path.posix.basename(canonicalTarget))) {
      return {
        alias: normalizedAlias,
        exists: true,
        canonicalTarget: null,
        error: 'instruction target must resolve to AGENTS.md, CLAUDE.md, or GEMINI.md',
      }
    }

    let buffer
    try {
      buffer = bytesAt(storedRoot, canonicalTarget)
    } catch (error) {
      return {
        alias: normalizedAlias,
        exists: true,
        canonicalTarget,
        error: safeErrorMessage(error, 'instruction file cannot be read'),
      }
    }
    return {
      alias: normalizedAlias,
      exists: true,
      canonicalTarget,
      sawSymlink,
      hardLinked: entry.nlink !== 1,
      nlink: entry.nlink,
      buffer,
      error: null,
      missing: false,
    }
  }

  return { alias: normalizedAlias, exists: false, missing: true, error: null }
}

/**
 * Detect standalone `@AGENTS.md` or `@./AGENTS.md` import directives outside fenced blocks.
 */
export function detectClaudeImportDirectives(buffer) {
  const scan = scanMarkdownLines(buffer)
  const directives = []
  for (const line of scan.lines) {
    if (line.inFence) continue
    const trimmed = line.text.trim()
    if (/^@(?:\.\/)?AGENTS\.md$/.test(trimmed)) {
      directives.push({ lineNumber: line.lineNumber, raw: trimmed, target: 'AGENTS.md' })
    }
  }
  return directives
}

export function dedupeExplicitInstructionTargets(explicitTargets = []) {
  const seen = new Set()
  const out = []
  for (const raw of explicitTargets) {
    const norm = sanitizeDiagnosticTarget(raw)
    const key = norm === '<invalid-target>' ? `raw:${String(raw)}` : norm
    if (seen.has(key)) continue
    seen.add(key)
    out.push(norm === '<invalid-target>' ? raw : norm)
  }
  return out
}

export function resolveInstructionTargets(
  rootDir,
  {
    explicitTargets = [],
    extraAliases = [],
    currentRev = CURRENT_TOOLING_REV,
    revLedger = TOOLING_REV_LEDGER,
    includeImportStubs = false,
  } = {},
) {
  const realRoot = fs.realpathSync(path.resolve(rootDir))
  const storedRoot = realPathAsStored(realRoot)
  const hasExplicit = Array.isArray(explicitTargets) && explicitTargets.length > 0

  let candidateAliases
  if (hasExplicit) {
    candidateAliases = dedupeExplicitInstructionTargets(explicitTargets)
  } else {
    const rootEntries = new Set(fs.readdirSync(storedRoot))
    const rootFound = ROOT_INSTRUCTION_NAMES.filter((name) => rootEntries.has(name))
    const normalizedExtras = (Array.isArray(extraAliases) ? extraAliases : [])
      .map((a) => String(a).replace(/^(?:\.\/)+/, ''))
      .filter((a) => a && !rootFound.includes(a))
    candidateAliases = [...new Set([...rootFound, ...normalizedExtras])]
  }

  const resolvedList = candidateAliases.map((alias) => {
    const res = resolveInstructionPath(realRoot, storedRoot, alias)
    if (!res.exists || res.error) return { ...res, parsed: null, importDirectives: [] }
    try {
      const parsed = parseToolingBlock(res.buffer, { currentRev, revLedger })
      const importDirectives = path.posix.basename(res.canonicalTarget) === 'CLAUDE.md'
        ? detectClaudeImportDirectives(res.buffer)
        : []
      return { ...res, parsed, importDirectives }
    } catch (error) {
      return { ...res, error: error.message, parsed: null, importDirectives: [] }
    }
  })

  const agentsPresent = resolvedList.some(
    (item) => item.exists && !item.error && item.canonicalTarget === 'AGENTS.md',
  )

  const byCanonical = new Map()
  const aliasEntries = []
  const invalidTargets = []
  const missingTargets = []
  const skippedImports = []
  const warnings = []

  for (const item of resolvedList) {
    if (item.error) {
      invalidTargets.push({ alias: item.alias, canonicalTarget: item.canonicalTarget ?? null, error: item.error })
      continue
    }
    if (!item.exists || item.missing) {
      missingTargets.push({ alias: item.alias })
      continue
    }

    if (
      !includeImportStubs
      && path.posix.basename(item.canonicalTarget) === 'CLAUDE.md'
      && item.importDirectives.length > 0
    ) {
      const agentsExistsOnDisk = agentsPresent
        || Boolean(resolveInstructionPath(realRoot, storedRoot, 'AGENTS.md').exists)
      if (!agentsExistsOnDisk) {
        warnings.push({
          code: 'broken-import-target',
          alias: item.alias,
          canonicalTarget: item.canonicalTarget,
          message: `${item.alias} imports @AGENTS.md, which does not exist`,
        })
      } else if (!hasExplicit) {
        const hasOwnToolingBlock = item.parsed.state !== 'absent'
        const stubUnits = parseGovernedUnits(item.buffer, { toolingParsed: item.parsed })
        skippedImports.push({
          alias: item.alias,
          canonicalTarget: item.canonicalTarget,
          imports: 'AGENTS.md',
          state: item.parsed.state,
          hasOwnToolingBlock,
          governedUnits: stubUnits.units,
          governedUnitErrors: stubUnits.errors,
          governedUnitWarnings: stubUnits.warnings,
        })
        if (hasOwnToolingBlock) {
          warnings.push({
            code: 'double-load-risk',
            alias: item.alias,
            canonicalTarget: item.canonicalTarget,
            message: `${item.alias} imports @AGENTS.md and also carries its own tooling block; run remove --target ${item.alias} to avoid double loading`,
          })
        }
        continue
      } else {
        warnings.push({
          code: 'double-load-risk',
          alias: item.alias,
          canonicalTarget: item.canonicalTarget,
          message: `${item.alias} already imports @AGENTS.md; writing a tooling block directly to ${item.alias} may double-load guidance`,
        })
      }
    }

    aliasEntries.push({
      alias: item.alias,
      canonicalTarget: item.canonicalTarget,
      isSymlink: Boolean(item.sawSymlink),
    })

    const existing = byCanonical.get(item.canonicalTarget)
    if (existing) {
      if (!existing.aliases.includes(item.alias)) existing.aliases.push(item.alias)
      continue
    }
    byCanonical.set(item.canonicalTarget, {
      ...item,
      aliases: [item.alias],
    })
  }

  aliasEntries.sort((left, right) => stableCompare(left.alias, right.alias))

  return {
    root: storedRoot,
    explicit: hasExplicit,
    targets: [...byCanonical.values()],
    aliases: aliasEntries,
    invalidTargets,
    missingTargets,
    skippedImports,
    warnings,
  }
}

function summarizeBlockDiff({ action, parsed, currentRev, shippedHash }) {
  if (action === 'noop') return null
  return {
    action,
    previousRev: parsed.marker?.rev ?? null,
    previousSha256: parsed.marker?.sha256 ?? null,
    nextRev: action === 'remove' ? null : currentRev,
    nextSha256: action === 'remove' ? null : shippedHash,
    regionLines: parsed.startLine && parsed.endLine
      ? [parsed.startLine.lineNumber, parsed.endLine.lineNumber]
      : null,
  }
}

export function resolveReadOnlyRoot(inputRoot) {
  const resolved = path.resolve(inputRoot || process.cwd())
  try {
    return realPathAsStored(workspaceRoot(resolved, { write: false }))
  } catch {
    return realPathAsStored(resolved)
  }
}

export function inspectInstructionStatus({
  workspaceRoot: inputRoot = process.cwd(),
  targets: explicitTargets = [],
  currentRev = CURRENT_TOOLING_REV,
  revLedger = TOOLING_REV_LEDGER,
} = {}) {
  const root = resolveReadOnlyRoot(inputRoot)
  const resolved = resolveInstructionTargets(root, { explicitTargets, currentRev, revLedger })
  const shippedHash = revLedger[currentRev] ?? CURRENT_TOOLING_SHA256
  const practicePending = inspectPendingPracticeTransaction(root)

  const files = resolved.targets.map((item) => {
    const unitScan = parseGovernedUnits(item.buffer, { toolingParsed: item.parsed })
    return {
      alias: item.aliases[0],
      aliases: item.aliases,
      canonicalTarget: item.canonicalTarget,
      sawSymlink: item.sawSymlink,
      hardLinked: item.hardLinked,
      bytes: item.buffer.length,
      digest: digest(item.buffer),
      state: item.parsed.state,
      reason: item.parsed.reason,
      marker: item.parsed.marker,
      malformedLines: item.parsed.malformedLines,
      governedUnits: unitScan.units,
      governedUnitErrors: unitScan.errors,
      governedUnitWarnings: unitScan.warnings,
      needsSync: ['absent', 'stale', 'marker-repair', 'drifted'].includes(item.parsed.state),
    }
  })

  const hasMalformed = files.some((f) => f.state === 'malformed') || resolved.invalidTargets.length > 0
  const hasUnitErrors = files.some((f) => f.governedUnitErrors.length > 0)
    || resolved.skippedImports.some((s) => (s.governedUnitErrors?.length ?? 0) > 0)
  const hasMissingExplicit = resolved.explicit && resolved.missingTargets.length > 0

  return {
    schema: ATELIER_INSTRUCTIONS_STATUS_SCHEMA,
    ok: !hasMalformed && !hasUnitErrors && !hasMissingExplicit,
    guidanceRev: currentRev,
    shippedSha256: shippedHash,
    practiceTransactionPending: practicePending.pending,
    files,
    missingTargets: resolved.missingTargets,
    invalidTargets: resolved.invalidTargets,
    skippedImports: resolved.skippedImports,
    warnings: resolved.warnings,
  }
}

function buildPlan({
  operation,
  workspaceRoot: inputRoot = process.cwd(),
  targets: explicitTargets = [],
  replaceDrifted = false,
  currentRev = CURRENT_TOOLING_REV,
  body = TOOLING_BLOCK_BODY,
  revLedger = TOOLING_REV_LEDGER,
} = {}) {
  const root = resolveReadOnlyRoot(inputRoot)
  const resolved = resolveInstructionTargets(root, { explicitTargets, currentRev, revLedger })
  const shippedHash = hashBlockBody(body)
  const blockers = []
  const warnings = [...resolved.warnings]
  const practicePending = inspectPendingPracticeTransaction(root)
  if (practicePending.pending) {
    blockers.push(practicePending.error)
  }

  for (const invalid of resolved.invalidTargets) {
    blockers.push(`${invalid.alias}: ${invalid.error}`)
  }
  if (resolved.explicit && resolved.missingTargets.length > 0) {
    for (const missing of resolved.missingTargets) {
      blockers.push(`${missing.alias}: target instruction file does not exist`)
    }
  }

  const entries = []
  const runtimeEntries = []

  for (const item of resolved.targets) {
    const { parsed, buffer: preBuffer, canonicalTarget, aliases, hardLinked } = item
    const preImageHash = digest(preBuffer)
    let action = 'noop'
    let postBuffer = preBuffer
    let quarantineBytes = null
    let entryBlocker = null

    if (parsed.state === 'malformed') {
      entryBlocker = `${canonicalTarget}: ${parsed.reason}`
    } else if (operation === 'sync') {
      if (parsed.state === 'older-cli') {
        entryBlocker = `${canonicalTarget}: ${parsed.reason}; refusing to downgrade`
      } else if (parsed.state === 'drifted') {
        if (!replaceDrifted) {
          entryBlocker = `${canonicalTarget}: locally drifted tooling block; pass --replace-drifted to quarantine and replace`
        } else {
          action = 'replace-drifted'
          quarantineBytes = parsed.blockBytes
          postBuffer = computeSyncedBytes(preBuffer, parsed, { rev: currentRev, body, revLedger })
        }
      } else if (parsed.state === 'absent') {
        action = 'insert'
        postBuffer = computeSyncedBytes(preBuffer, parsed, { rev: currentRev, body, revLedger })
      } else if (parsed.state === 'stale') {
        action = 'update'
        postBuffer = computeSyncedBytes(preBuffer, parsed, { rev: currentRev, body, revLedger })
      } else if (parsed.state === 'marker-repair') {
        action = 'repair-marker'
        postBuffer = computeSyncedBytes(preBuffer, parsed, { rev: currentRev, body, revLedger })
      } else {
        action = 'noop'
      }
    } else if (operation === 'remove') {
      if (parsed.state === 'absent') {
        action = 'noop'
      } else if (parsed.state === 'older-cli') {
        if (!replaceDrifted) {
          entryBlocker = `${canonicalTarget}: ${parsed.reason}; pass --replace-drifted to quarantine and remove`
        } else {
          action = 'remove-quarantined'
          quarantineBytes = parsed.blockBytes
          postBuffer = computeRemovedBytes(preBuffer, parsed)
        }
      } else if (parsed.state === 'drifted') {
        if (!replaceDrifted) {
          entryBlocker = `${canonicalTarget}: locally drifted tooling block; pass --replace-drifted to quarantine and remove`
        } else {
          action = 'remove-quarantined'
          quarantineBytes = parsed.blockBytes
          postBuffer = computeRemovedBytes(preBuffer, parsed)
        }
      } else {
        action = 'remove'
        postBuffer = computeRemovedBytes(preBuffer, parsed)
      }
    } else {
      throw new Error(`unknown instruction plan operation: ${operation}`)
    }

    if (action !== 'noop') {
      if (hardLinked) {
        entryBlocker = `${canonicalTarget}: hard-linked instruction destination refused (nlink=${item.nlink})`
      } else {
        const exchangeProbe = probeInstructionExchange({ root, canonicalTarget, createStaging: false })
        if (!exchangeProbe.supported) {
          entryBlocker = `${canonicalTarget}: ${exchangeProbe.message}`
        }
      }
    }

    if (entryBlocker) blockers.push(entryBlocker)

    const postImageHash = digest(postBuffer)
    const quarantineDigest = quarantineBytes !== null ? digest(quarantineBytes) : null
    const alias = aliases[0]
    const entry = {
      alias,
      aliases,
      canonicalTarget,
      state: parsed.state,
      action,
      preImageHash,
      postImageHash,
      quarantineDigest,
      blocker: entryBlocker,
      diff: summarizeBlockDiff({ action, parsed, currentRev, shippedHash }),
    }
    entries.push(entry)
    runtimeEntries.push({
      ...entry,
      preBuffer,
      postBuffer,
      quarantineBytes,
    })
  }

  // Filter double-load warning on remove if we're actually removing from CLAUDE.md.
  const filteredWarnings = operation === 'remove'
    ? warnings.filter((w) => w.code !== 'double-load-risk')
    : warnings

  const digestPayload = {
    schema: ATELIER_INSTRUCTIONS_PLAN_SCHEMA,
    operation,
    workspaceDigest: digest(root),
    guidanceRev: currentRev,
    shippedHash,
    replaceDrifted: Boolean(replaceDrifted),
    warnings: filteredWarnings.map((w) => ({
      code: w.code,
      canonicalTarget: w.canonicalTarget ?? null,
    })),
    entries: entries.map((e) => ({
      alias: e.alias,
      canonicalTarget: e.canonicalTarget,
      preImageHash: e.preImageHash,
      postImageHash: e.postImageHash,
      action: e.action,
      quarantineDigest: e.quarantineDigest,
    })),
  }
  const planDigest = objectDigest(digestPayload)

  return {
    plan: {
      schema: ATELIER_INSTRUCTIONS_PLAN_SCHEMA,
      operation,
      planDigest,
      applyAllowed: blockers.length === 0,
      guidanceRev: currentRev,
      shippedSha256: shippedHash,
      replaceDrifted: Boolean(replaceDrifted),
      entries,
      skippedImports: resolved.skippedImports,
      missingTargets: resolved.missingTargets,
      blockers,
      warnings: filteredWarnings,
    },
    runtimeEntries,
    root,
  }
}

export function planInstructionSync(options = {}) {
  return buildPlan({ ...options, operation: 'sync' }).plan
}

export function planInstructionRemove(options = {}) {
  return buildPlan({ ...options, operation: 'remove' }).plan
}

function applyPlan({
  operation,
  workspaceRoot: inputRoot = process.cwd(),
  targets: explicitTargets = [],
  confirm,
  replaceDrifted = false,
  currentRev = CURRENT_TOOLING_REV,
  body = TOOLING_BLOCK_BODY,
  revLedger = TOOLING_REV_LEDGER,
  beforeExchangeHook = null,
  beforeRollbackExchangeHook = null,
} = {}) {
  if (typeof confirm !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(confirm)) {
    throw new Error('--apply requires a valid sha256 PLAN_DIGEST via --confirm')
  }

  const root = workspaceRoot(inputRoot || process.cwd(), { write: true })

  return withInstructionOperationLock(root, () => {
    const practicePending = inspectPendingPracticeTransaction(root)
    if (practicePending.pending) {
      throw new Error(practicePending.error)
    }

    const built = buildPlan({
      operation,
      workspaceRoot: root,
      targets: explicitTargets,
      replaceDrifted,
      currentRev,
      body,
      revLedger,
    })
    const { plan, runtimeEntries } = built

    if (plan.planDigest !== confirm) {
      throw new Error(`instruction ${operation} requires the exact current plan digest`)
    }
    if (!plan.applyAllowed) {
      throw new Error(plan.blockers.join('; '))
    }

    const actionable = runtimeEntries.filter((entry) => entry.action !== 'noop')
    if (actionable.length === 0) {
      return {
        ok: true,
        schema: ATELIER_INSTRUCTIONS_RECEIPT_SCHEMA,
        operation,
        planDigest: plan.planDigest,
        guidanceRev: currentRev,
        applied: [],
        quarantined: [],
        hostLoaded: false,
        behaviorVerified: false,
      }
    }

    // Preflight all actionable targets before the first publication.
    for (const entry of actionable) {
      const exchangeProbe = probeInstructionExchange({
        root,
        canonicalTarget: entry.canonicalTarget,
        createStaging: true,
      })
      if (!exchangeProbe.supported) {
        throw new Error(`${entry.canonicalTarget}: ${exchangeProbe.message}`)
      }
      const current = bytesAt(root, entry.canonicalTarget)
      if (!current.equals(entry.preBuffer)) {
        throw new Error(`${entry.canonicalTarget}: destination changed before apply`)
      }
    }

    const quarantined = []
    for (const entry of actionable) {
      if (entry.quarantineBytes !== null) {
        const record = writeQuarantineBytes({
          root,
          canonicalTarget: entry.canonicalTarget,
          displacedBytes: entry.quarantineBytes,
          tag: `${operation}-${plan.planDigest.slice(7, 15)}`,
        })
        quarantined.push({ canonicalTarget: entry.canonicalTarget, ...record })
      }
    }

    const applied = []
    for (let idx = 0; idx < actionable.length; idx += 1) {
      const entry = actionable[idx]
      try {
        const result = publishExistingFileAtomically({
          root,
          canonicalTarget: entry.canonicalTarget,
          expectedPreImageBytes: entry.preBuffer,
          nextBytes: entry.postBuffer,
          runTag: `${operation}-${plan.planDigest.slice(7, 15)}-${idx}`,
          beforeExchangeHook: typeof beforeExchangeHook === 'function'
            ? (hookCtx) => beforeExchangeHook({ ...hookCtx, entry, index: idx })
            : null,
          beforeRollbackExchangeHook: typeof beforeRollbackExchangeHook === 'function'
            ? (hookCtx) => beforeRollbackExchangeHook({ ...hookCtx, entry, index: idx })
            : null,
        })
        applied.push({
          alias: entry.alias,
          canonicalTarget: entry.canonicalTarget,
          action: entry.action,
          preImageHash: entry.preImageHash,
          resultDigest: result.resultDigest,
        })
      } catch (error) {
        const remaining = actionable.slice(idx + 1).map((item) => item.canonicalTarget)
        const safeErr = safeErrorMessage(error, 'instruction publication failed')
        const failure = Object.assign(
          new Error(safeErr),
          {
            partialResult: {
              ok: false,
              schema: ATELIER_INSTRUCTIONS_RECEIPT_SCHEMA,
              operation,
              planDigest: plan.planDigest,
              applied,
              failed: {
                canonicalTarget: entry.canonicalTarget,
                code: typeof error?.code === 'string' ? error.code : null,
                error: safeErr,
              },
              remaining,
              quarantined,
            },
          },
        )
        throw failure
      }
    }

    return {
      ok: true,
      schema: ATELIER_INSTRUCTIONS_RECEIPT_SCHEMA,
      operation,
      planDigest: plan.planDigest,
      guidanceRev: currentRev,
      applied,
      quarantined,
      hostLoaded: false,
      behaviorVerified: false,
    }
  })
}

export function applyInstructionSync(options = {}) {
  return applyPlan({ ...options, operation: 'sync' })
}

export function applyInstructionRemove(options = {}) {
  return applyPlan({ ...options, operation: 'remove' })
}

const PLACEHOLDER_TOKEN = /^(?:<[^>]+>|\[[^\]]+\]|\.\.\.|[A-Z][A-Z0-9_]{1,}|[a-z]+(?:\|[a-z-]+)+)$/
const SAFE_AUDIT_TOKEN = /^[a-z0-9][a-z0-9:_-]{0,31}$/
const SAFE_AUDIT_FLAG = /^--?[a-z0-9][a-z0-9-]{0,31}$/

function auditCommandText(snippet, file, lineNumber, findings) {
  const regex = /(?:^|[;&|(\s])(?:npx\s+--no-install\s+)?(atelier|mnstry-atelier)(?:\s+([^\n`;&|)]+))?/g
  let match
  while ((match = regex.exec(snippet)) !== null) {
    const rest = (match[2] || '').trim()
    if (!rest) continue
    const rawTokens = rest.split(/\s+/).filter(Boolean)
    const first = rawTokens[0]
    if (!first || PLACEHOLDER_TOKEN.test(first)) continue
    if (['--help', '-h', '--version', '-v', 'version'].includes(first)) continue
    if (first.startsWith('-')) {
      findings.push({
        severity: 'warning',
        code: 'unknown-atelier-flag',
        file,
        line: lineNumber,
        message: SAFE_AUDIT_FLAG.test(first) ? `unrecognized leading atelier option "${first}"` : 'unrecognized leading atelier option',
      })
      continue
    }
    const second = rawTokens[1] && !rawTokens[1].startsWith('-') && !PLACEHOLDER_TOKEN.test(rawTokens[1])
      ? rawTokens[1]
      : null
    const colonForm = second ? `${first}:${second}` : null
    if (!commandMap.has(first) && !(colonForm && commandMap.has(colonForm))) {
      findings.push({
        severity: 'warning',
        code: 'unknown-atelier-command',
        file,
        line: lineNumber,
        message: SAFE_AUDIT_TOKEN.test(first) ? `unknown atelier command "${first}"` : 'unknown atelier command',
      })
      continue
    }
    const allowedSubs = KNOWN_SUBCOMMANDS[first]
    if (allowedSubs && second && !allowedSubs.has(second) && !(colonForm && commandMap.has(colonForm))) {
      findings.push({
        severity: 'warning',
        code: 'unknown-atelier-subcommand',
        file,
        line: lineNumber,
        message: SAFE_AUDIT_TOKEN.test(second)
          ? `unknown subcommand "${second}" for "atelier ${first}"`
          : `unknown subcommand for "atelier ${first}"`,
      })
    }
  }
}

function isLocalRelativeLinkTarget(rawTarget) {
  if (!rawTarget) return false
  if (rawTarget.startsWith('#') || rawTarget.startsWith('<') || rawTarget.includes('{')) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)) return false
  return true
}

/**
 * Stateless health audit for root or explicit user instruction files.
 * Never acquires write locks, modifies files, or creates `.atelier-local/`.
 */
export function auditInstructions({
  workspaceRoot: inputRoot = process.cwd(),
  targets: explicitTargets = [],
  currentRev = CURRENT_TOOLING_REV,
  revLedger = TOOLING_REV_LEDGER,
} = {}) {
  const root = resolveReadOnlyRoot(inputRoot)
  const realRoot = fs.realpathSync(root)
  const storedRoot = realPathAsStored(realRoot)
  const hasExplicit = Array.isArray(explicitTargets) && explicitTargets.length > 0

  let candidateAliases
  if (hasExplicit) {
    candidateAliases = dedupeExplicitInstructionTargets(explicitTargets)
  } else {
    const rootEntries = new Set(fs.readdirSync(storedRoot))
    candidateAliases = ROOT_INSTRUCTION_NAMES.filter((name) => rootEntries.has(name))
  }

  const findings = []
  const files = []
  const seenCanonicals = new Map()

  for (const alias of candidateAliases) {
    const res = resolveInstructionPath(realRoot, storedRoot, alias)
    if (res.error) {
      findings.push({
        severity: 'error',
        code: 'invalid-instruction-target',
        file: res.alias,
        line: null,
        message: res.error,
      })
      continue
    }
    if (!res.exists || res.missing) {
      if (hasExplicit) {
        findings.push({
          severity: 'error',
          code: 'missing-instruction-target',
          file: res.alias,
          line: null,
          message: `instruction file ${res.alias} does not exist`,
        })
      }
      continue
    }
    if (seenCanonicals.has(res.canonicalTarget)) continue

    let parsed
    try {
      parsed = parseToolingBlock(res.buffer, { currentRev, revLedger })
    } catch (error) {
      findings.push({
        severity: 'error',
        code: 'unreadable-instruction-file',
        file: res.canonicalTarget,
        line: null,
        message: error.message,
      })
      continue
    }

    seenCanonicals.set(res.canonicalTarget, { res, parsed, unitScan: null })

    const basename = path.posix.basename(res.canonicalTarget)
    const budget = HOST_SIZE_BUDGET_BYTES[basename] ?? 40960
    const directives = basename === 'CLAUDE.md' ? detectClaudeImportDirectives(res.buffer) : []
    const unitScan = parseGovernedUnits(res.buffer, { toolingParsed: parsed })
    seenCanonicals.get(res.canonicalTarget).unitScan = unitScan
    seenCanonicals.get(res.canonicalTarget).directives = directives

    files.push({
      alias,
      canonicalTarget: res.canonicalTarget,
      bytes: res.buffer.length,
      budgetBytes: budget,
      state: parsed.state,
      marker: parsed.marker,
      importDirectives: directives,
      governedUnits: unitScan.units,
    })

    if (parsed.state === 'malformed') {
      findings.push({
        severity: 'error',
        code: 'malformed-tooling-markers',
        file: res.canonicalTarget,
        line: parsed.malformedLines[0] ?? null,
        message: parsed.reason,
      })
    }

    for (const unitErr of unitScan.errors) {
      findings.push({
        severity: 'error',
        code: unitErr.code,
        file: res.canonicalTarget,
        line: unitErr.line,
        message: unitErr.message,
      })
    }
    for (const unitWarn of unitScan.warnings) {
      findings.push({
        severity: 'warning',
        code: unitWarn.code,
        file: res.canonicalTarget,
        line: unitWarn.line,
        message: unitWarn.message,
      })
    }

    if (res.buffer.length > budget) {
      findings.push({
        severity: 'warning',
        code: 'size-budget-exceeded',
        file: res.canonicalTarget,
        line: null,
        message: `${res.canonicalTarget} is ${res.buffer.length} bytes, exceeding the ${budget}-byte advisory host budget`,
      })
    }

    // Scan lines for CLI commands in code spans / fenced blocks, and relative links in prose.
    const scan = scanMarkdownLines(res.buffer)
    const fileDir = path.dirname(path.join(storedRoot, res.canonicalTarget))
    for (const line of scan.lines) {
      if (line.inFence) {
        if (!line.isFenceDelimiter && !/^\s*(?:#|\/\/|<!--)/.test(line.text)) {
          auditCommandText(line.text, res.canonicalTarget, line.lineNumber, findings)
        }
        continue
      }

      for (const span of extractInlineCodeSpans(line.text)) {
        auditCommandText(span, res.canonicalTarget, line.lineNumber, findings)
      }

      const proseOnly = stripInlineCodeSpans(line.text)
      const linkRegex = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
      let linkMatch
      while ((linkMatch = linkRegex.exec(proseOnly)) !== null) {
        const rawTarget = linkMatch[1]
        if (!isLocalRelativeLinkTarget(rawTarget)) continue
        const cleanTarget = rawTarget.split(/[?#]/, 1)[0]
        if (!cleanTarget) continue
        let decodedTarget = cleanTarget
        try {
          decodedTarget = decodeURIComponent(cleanTarget)
        } catch {
          decodedTarget = cleanTarget
        }
        const candidatePath = decodedTarget.startsWith('/')
          ? path.resolve(storedRoot, decodedTarget.slice(1))
          : path.resolve(fileDir, decodedTarget)
        const safeLinkLabel = (
          !cleanTarget.startsWith('/')
          && !decodedTarget.startsWith('/')
          && !cleanTarget.startsWith('~')
          && !decodedTarget.startsWith('~')
          && !path.posix.isAbsolute(cleanTarget)
          && !path.posix.isAbsolute(decodedTarget)
          && !path.win32.isAbsolute(cleanTarget)
          && !path.win32.isAbsolute(decodedTarget)
          && !/^[A-Za-z]:/.test(cleanTarget)
          && !/^[A-Za-z]:/.test(decodedTarget)
          && !cleanTarget.includes(':')
          && !decodedTarget.includes(':')
          && !cleanTarget.includes('\\')
          && !decodedTarget.includes('\\')
          && !cleanTarget.split('/').some((seg) => seg === '..')
          && !decodedTarget.split('/').some((seg) => seg === '..')
          && !/%(?:2f|5c|3a)/i.test(cleanTarget)
          && /^[A-Za-z0-9_./%+-]{1,128}$/.test(cleanTarget)
        ) ? cleanTarget : null
        if (escapes(storedRoot, candidatePath)) {
          findings.push({
            severity: 'warning',
            code: 'link-escapes-repo',
            file: res.canonicalTarget,
            line: line.lineNumber,
            message: 'relative link escapes repository root',
          })
          continue
        }
        let realTarget
        try {
          realTarget = fs.realpathSync(candidatePath)
        } catch {
          findings.push({
            severity: 'warning',
            code: 'broken-relative-link',
            file: res.canonicalTarget,
            line: line.lineNumber,
            message: safeLinkLabel
              ? `relative link target "${safeLinkLabel}" does not exist`
              : 'relative link target does not exist',
          })
          continue
        }
        if (escapes(realRoot, realTarget)) {
          findings.push({
            severity: 'warning',
            code: 'link-escapes-repo',
            file: res.canonicalTarget,
            line: line.lineNumber,
            message: safeLinkLabel
              ? `relative link "${safeLinkLabel}" escapes repository root`
              : 'relative link escapes repository root',
          })
        }
      }
    }

    if (directives.length > 0) {
      const imported = resolveInstructionPath(realRoot, storedRoot, 'AGENTS.md')
      if (!imported.exists || imported.error) {
        findings.push({
          severity: 'warning',
          code: 'broken-import-target',
          file: res.canonicalTarget,
          line: directives[0].lineNumber,
          message: `${res.canonicalTarget} imports @AGENTS.md, which does not exist`,
        })
      } else {
        if (imported.canonicalTarget === res.canonicalTarget) {
          findings.push({
            severity: 'warning',
            code: 'circular-import-stub',
            file: res.canonicalTarget,
            line: directives[0].lineNumber,
            message: `${res.canonicalTarget} circularly resolves to itself via @AGENTS.md`,
          })
        } else {
          const importedScan = scanMarkdownLines(imported.buffer)
          const importedBack = importedScan.lines.some(
            (l) => !l.inFence && /^@(?:\.\/)?CLAUDE\.md$/.test(l.text.trim()),
          )
          if (importedBack) {
            findings.push({
              severity: 'warning',
              code: 'circular-import-stub',
              file: res.canonicalTarget,
              line: directives[0].lineNumber,
              message: `${res.canonicalTarget} and ${imported.canonicalTarget} circularly import each other`,
            })
          }
          const importedParsed = parseToolingBlock(imported.buffer, { currentRev, revLedger })
          if (parsed.state !== 'absent' && importedParsed.state !== 'absent') {
            findings.push({
              severity: 'warning',
              code: 'double-load-risk',
              file: res.canonicalTarget,
              line: parsed.startLine?.lineNumber ?? directives[0].lineNumber,
              message: `both ${res.canonicalTarget} and imported ${imported.canonicalTarget} contain tooling blocks`,
            })
          }
        }
      }
    }
  }

  // Cross-host parity checks across two or more distinct canonical instruction files.
  if (seenCanonicals.size >= 2) {
    const entries = [...seenCanonicals.entries()].map(([canonicalTarget, info]) => ({
      canonicalTarget,
      basename: path.posix.basename(canonicalTarget),
      ...info,
    }))

    // 1. Cross-host tooling block consistency (excluding @AGENTS.md stubs when AGENTS.md is present).
    const independent = entries.filter(
      (item) => !(item.basename === 'CLAUDE.md' && item.directives?.some((d) => d.target === 'AGENTS.md') && seenCanonicals.has('AGENTS.md')),
    )
    if (independent.length >= 2) {
      const present = independent.filter((item) => item.parsed.state !== 'absent')
      const absent = independent.filter((item) => item.parsed.state === 'absent')
      const revs = [...new Set(present.map((item) => item.parsed.marker?.rev).filter((rev) => rev != null))]
      if (present.length > 0 && absent.length > 0) {
        findings.push({
          severity: 'warning',
          code: 'cross-host-tooling-mismatch',
          file: absent[0].canonicalTarget,
          line: null,
          message: `${absent[0].canonicalTarget} lacks a tooling block while ${present[0].canonicalTarget} carries one`,
        })
      } else if (revs.length > 1) {
        findings.push({
          severity: 'warning',
          code: 'cross-host-tooling-mismatch',
          file: present[0].canonicalTarget,
          line: present[0].parsed.startLine?.lineNumber ?? null,
          message: `tooling block revisions differ across instruction files (${present.map((p) => `${p.canonicalTarget}:rev=${p.parsed.marker?.rev}`).join(', ')})`,
        })
      }
    }

    // 2. Cross-host section drift (same explicit section ID with differing digests; host-specific sections stay silent).
    const sectionsById = new Map()
    for (const item of entries) {
      for (const unit of item.unitScan?.units ?? []) {
        if (unit.kind !== 'section') continue
        const list = sectionsById.get(unit.id) ?? []
        list.push({ canonicalTarget: item.canonicalTarget, unit })
        sectionsById.set(unit.id, list)
      }
    }
    for (const [id, occurrences] of [...sectionsById.entries()].sort(([a], [b]) => stableCompare(a, b))) {
      if (occurrences.length < 2) continue
      const distinctDigests = new Set(occurrences.map((o) => o.unit.bodyDigest))
      if (distinctDigests.size > 1) {
        const second = occurrences[1]
        findings.push({
          severity: 'warning',
          code: 'cross-host-section-drift',
          file: second.canonicalTarget,
          line: second.unit.startLine,
          message: `governed section "${id}" differs across instruction files (${occurrences.map((o) => o.canonicalTarget).join(', ')})`,
        })
      }
    }

    // 3. Duplicated full host files (byte-identical distinct non-symlink files).
    const byDigest = new Map()
    for (const item of entries) {
      if (item.res.sawSymlink || item.res.buffer.length === 0) continue
      const fileDigest = digest(item.res.buffer)
      const group = byDigest.get(fileDigest) ?? []
      group.push(item.canonicalTarget)
      byDigest.set(fileDigest, group)
    }
    for (const filesGroup of byDigest.values()) {
      if (filesGroup.length >= 2) {
        findings.push({
          severity: 'warning',
          code: 'duplicated-host-file',
          file: filesGroup[1],
          line: null,
          message: `${filesGroup.join(' and ')} are byte-identical; prefer @AGENTS.md imports or a symlink instead of duplicating full files`,
        })
      }
    }
  }

  const errors = findings.filter((f) => f.severity === 'error').length
  const warnings = findings.filter((f) => f.severity === 'warning').length

  return {
    schema: ATELIER_INSTRUCTIONS_AUDIT_SCHEMA,
    ok: errors === 0,
    guidanceRev: currentRev,
    summary: {
      files: files.length,
      errors,
      warnings,
    },
    files,
    findings,
  }
}

/**
 * Safe read-only advisory summary for `adopt`, `doctor`, and `upgrade`.
 * Works even when `rootDir` is not yet a git repository, never mutates disk,
 * and never emits `PLAN_DIGEST` or file prose.
 */
export function summarizeInstructionsAdvisory(rootDir) {
  try {
    if (!rootDir || !lstatIfPresent(rootDir)) {
      return {
        detected: [],
        states: {},
        absentCount: 0,
        staleCount: 0,
        driftedCount: 0,
        malformedCount: 0,
        auditErrors: 0,
        auditWarnings: 0,
        suggestedCommand: null,
      }
    }
    const status = inspectInstructionStatus({ workspaceRoot: rootDir })
    const audit = auditInstructions({ workspaceRoot: rootDir })
    const states = Object.fromEntries(status.files.map((f) => [f.canonicalTarget, f.state]))
    const needsSync = status.files.some((f) => f.needsSync)
    const absentCount = status.files.filter((f) => f.state === 'absent').length
    const staleCount = status.files.filter((f) => ['stale', 'marker-repair'].includes(f.state)).length
    const driftedCount = status.files.filter((f) => f.state === 'drifted').length
    const malformedCount = status.files.filter((f) => f.state === 'malformed').length

    return {
      detected: status.files.map((f) => f.canonicalTarget),
      states,
      absentCount,
      staleCount,
      driftedCount,
      malformedCount,
      skippedImports: status.skippedImports.map((item) => ({ alias: item.alias, imports: item.imports })),
      auditErrors: audit.summary.errors,
      auditWarnings: audit.summary.warnings,
      suggestedCommand: needsSync ? 'atelier instructions sync' : null,
    }
  } catch (error) {
    return {
      detected: [],
      states: {},
      absentCount: 0,
      staleCount: 0,
      driftedCount: 0,
      malformedCount: 0,
      auditErrors: 0,
      auditWarnings: 0,
      suggestedCommand: null,
      error: safeErrorMessage(error, 'instructions-advisory-unavailable'),
    }
  }
}
