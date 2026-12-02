import path from 'node:path'
import { relativeFile } from '../capabilities/files.mjs'
import { hashBlockBody } from './tooling-block.mjs'

export const UNIT_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/
export const INSTRUCTION_TARGET_BASENAME_RE = /^(?:AGENTS|CLAUDE|GEMINI)\.md$/
export const MAX_INSTRUCTION_TARGET_BYTES = 256
export const MAX_INSTRUCTION_TARGET_SEGMENTS = 16

function assertValidUtf8(buffer) {
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer)
  } catch {
    throw new Error('instruction file is not valid UTF-8 text')
  }
}

/**
 * Normalize and syntactically validate a repository-relative instruction file
 * target with zero disk I/O. Strips repeated leading `./` segments while
 * enforcing UTF-8 byte ceiling (256), depth ceiling (16 segments), portable
 * path rules, and allowed basenames (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`).
 */
export function normalizeSyntacticInstructionTarget(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('instruction target must be a non-empty relative path')
  }
  if (raw.includes('\\') || path.isAbsolute(raw)) {
    throw new Error('instruction target must be a repository-relative POSIX path')
  }
  const normalized = raw.replace(/^(?:\.\/)+/, '')
  if (!normalized) {
    throw new Error('instruction target must be a non-empty relative path')
  }
  if (Buffer.byteLength(normalized, 'utf8') > MAX_INSTRUCTION_TARGET_BYTES) {
    throw new Error(`instruction target exceeds ${MAX_INSTRUCTION_TARGET_BYTES} UTF-8 bytes`)
  }
  if (normalized.split('/').length > MAX_INSTRUCTION_TARGET_SEGMENTS) {
    throw new Error(`instruction target exceeds ${MAX_INSTRUCTION_TARGET_SEGMENTS} path segments`)
  }
  relativeFile(normalized)
  const base = path.posix.basename(normalized)
  if (!INSTRUCTION_TARGET_BASENAME_RE.test(base)) {
    throw new Error('instruction target must name AGENTS.md, CLAUDE.md, or GEMINI.md')
  }
  return normalized
}

function isFenceOpenLine(text) {
  const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text)
  if (!open) return null
  const fence = open[1]
  const info = open[2]
  const char = fence[0]
  if (char === '~' || !info.includes('`')) {
    return { char, length: fence.length }
  }
  return null
}

function isLookaheadStopLine(text) {
  return (
    text.trim() === ''
    || isFenceOpenLine(text) !== null
    || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(text)
    || /^ {0,3}>/.test(text)
    || /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(text)
    || /^<!-- atelier:(?:section|practice|tooling):/.test(text)
  )
}

function paragraphHasClosingBackticks(rawLines, startIdx, tickLen) {
  for (let idx = startIdx; idx < rawLines.length; idx += 1) {
    const t = rawLines[idx].text
    if (isLookaheadStopLine(t)) return false
    if (findClosingBackticks(t, 0, tickLen) !== -1) return true
  }
  return false
}

function scanLineInlineBackticks(text, openTickLen, rawLines, nextIdx) {
  let i = 0
  let tick = openTickLen
  if (tick !== null) {
    const closeIdx = findClosingBackticks(text, 0, tick)
    if (closeIdx === -1) return tick
    i = closeIdx + tick
    tick = null
  }
  while (i < text.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 2
      continue
    }
    if (text[i] === '`') {
      let run = 0
      while (i + run < text.length && text[i + run] === '`') run += 1
      const closeIdx = findClosingBackticks(text, i + run, run)
      if (closeIdx !== -1) {
        i = closeIdx + run
        continue
      }
      if (paragraphHasClosingBackticks(rawLines, nextIdx, run)) {
        return run
      }
      i += run
      continue
    }
    i += 1
  }
  return null
}

/**
 * Scan raw UTF-8 bytes into line records with exact byte offsets and fence state.
 * Preserves UTF-8 BOM at bytes 0..3 by starting line 1 at byte offset 3 when present.
 */
export function scanMarkdownLines(inputBuffer) {
  const buffer = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer)
  assertValidUtf8(buffer)
  const hasBom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
  const rawLines = []
  let pos = hasBom ? 3 : 0

  while (pos < buffer.length) {
    const startByte = pos
    let i = pos
    while (i < buffer.length && buffer[i] !== 0x0a && buffer[i] !== 0x0d) {
      i += 1
    }
    const contentEndByte = i
    let eol = ''
    let endByte = i
    if (i < buffer.length && buffer[i] === 0x0d) {
      if (i + 1 < buffer.length && buffer[i + 1] === 0x0a) {
        eol = '\r\n'
        endByte = i + 2
      } else {
        eol = '\r'
        endByte = i + 1
      }
    } else if (i < buffer.length && buffer[i] === 0x0a) {
      eol = '\n'
      endByte = i + 1
    }
    rawLines.push({
      lineNumber: rawLines.length + 1,
      startByte,
      contentEndByte,
      endByte,
      eol,
      text: buffer.subarray(startByte, contentEndByte).toString('utf8'),
    })
    pos = endByte
  }

  const lines = []
  let activeFence = null
  let activeHtmlComment = false
  let paraOpenTick = null

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const raw = rawLines[idx]
    const text = raw.text
    let inFence = false
    let isFenceDelimiter = false
    let inHtmlComment = false
    let afterHtmlCommentText = ''

    if (activeFence) {
      inFence = true
      paraOpenTick = null
      const close = /^ {0,3}(`+|~+)[ \t]*$/.exec(text)
      if (close && close[1][0] === activeFence.char && close[1].length >= activeFence.length) {
        activeFence = null
        isFenceDelimiter = true
      }
    } else if (activeHtmlComment) {
      inHtmlComment = true
      paraOpenTick = null
      const closeIdx = text.indexOf('-->')
      if (closeIdx !== -1) {
        activeHtmlComment = false
        afterHtmlCommentText = text.slice(closeIdx + 3)
      }
    } else {
      if (isLookaheadStopLine(text)) {
        paraOpenTick = null
      }
      const fenceOpen = paraOpenTick === null ? isFenceOpenLine(text) : null
      if (fenceOpen) {
        activeFence = { ...fenceOpen, startLine: raw.lineNumber }
        inFence = true
        isFenceDelimiter = true
      } else if (paraOpenTick === null && /^ {0,3}<!--(?!-?>)/.test(text)) {
        const openPos = text.indexOf('<!--')
        if (text.indexOf('-->', openPos + 4) === -1) {
          activeHtmlComment = true
        }
      } else {
        paraOpenTick = scanLineInlineBackticks(text, paraOpenTick, rawLines, idx + 1)
      }
    }

    lines.push({
      ...raw,
      inFence,
      isFenceDelimiter,
      inHtmlComment,
      afterHtmlCommentText,
    })
  }

  return {
    hasBom,
    lines,
    unclosedFenceAtEof: activeFence !== null,
    unclosedFenceStartLine: activeFence?.startLine ?? null,
  }
}

export function findClosingBackticks(text, startIndex, tickLen) {
  let i = startIndex
  while (i < text.length) {
    if (text[i] === '`') {
      let run = 0
      while (i + run < text.length && text[i + run] === '`') run += 1
      if (run === tickLen) return i
      i += run
    } else {
      i += 1
    }
  }
  return -1
}

export function stripInlineCodeSpans(lineText) {
  let out = ''
  let i = 0
  while (i < lineText.length) {
    if (lineText[i] === '\\' && i + 1 < lineText.length) {
      out += lineText.slice(i, i + 2)
      i += 2
      continue
    }
    if (lineText[i] !== '`') {
      out += lineText[i]
      i += 1
      continue
    }
    let tickLen = 0
    while (i + tickLen < lineText.length && lineText[i + tickLen] === '`') tickLen += 1
    const closeIdx = findClosingBackticks(lineText, i + tickLen, tickLen)
    if (closeIdx === -1) {
      out += lineText.slice(i, i + tickLen)
      i += tickLen
    } else {
      out += ' '.repeat(closeIdx + tickLen - i)
      i = closeIdx + tickLen
    }
  }
  return out
}

export function extractInlineCodeSpans(lineText) {
  const spans = []
  let i = 0
  while (i < lineText.length) {
    if (lineText[i] === '\\' && i + 1 < lineText.length) {
      i += 2
      continue
    }
    if (lineText[i] !== '`') {
      i += 1
      continue
    }
    let tickLen = 0
    while (i + tickLen < lineText.length && lineText[i + tickLen] === '`') tickLen += 1
    const closeIdx = findClosingBackticks(lineText, i + tickLen, tickLen)
    if (closeIdx === -1) {
      i += tickLen
    } else {
      spans.push(lineText.slice(i + tickLen, closeIdx))
      i = closeIdx + tickLen
    }
  }
  return spans
}

/**
 * Strip single-line and multi-line paragraph inline code spans while preserving
 * exact line breaks. Whole-line HTML comments (`<!-- ...`), headings, blockquotes,
 * fences, and list item boundaries terminate the previous paragraph so an
 * unclosed backtick never swallows subsequent markers.
 */
export function stripInlineCodeSpansAcrossParagraphs(lines) {
  const stripped = new Array(lines.length).fill('')
  let paraIndices = []

  const flushParagraph = () => {
    if (paraIndices.length === 0) return
    const joined = paraIndices.map((idx) => lines[idx].text).join('\n')
    let masked = ''
    let i = 0
    while (i < joined.length) {
      if (joined[i] === '\\' && i + 1 < joined.length) {
        masked += joined.slice(i, i + 2)
        i += 2
        continue
      }
      if (joined[i] !== '`') {
        masked += joined[i]
        i += 1
        continue
      }
      let tickLen = 0
      while (i + tickLen < joined.length && joined[i + tickLen] === '`') tickLen += 1
      const closeIdx = findClosingBackticks(joined, i + tickLen, tickLen)
      if (closeIdx === -1) {
        masked += joined.slice(i, i + tickLen)
        i += tickLen
      } else {
        for (let k = i; k < closeIdx + tickLen; k += 1) {
          masked += joined[k] === '\n' ? '\n' : ' '
        }
        i = closeIdx + tickLen
      }
    }
    const parts = masked.split('\n')
    for (let k = 0; k < paraIndices.length; k += 1) {
      stripped[paraIndices[k]] = parts[k] ?? ''
    }
    paraIndices = []
  }

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]
    if (line.inFence) {
      flushParagraph()
      stripped[idx] = ''
      continue
    }
    if (line.inHtmlComment) {
      flushParagraph()
      stripped[idx] = line.afterHtmlCommentText ? stripInlineCodeSpans(line.afterHtmlCommentText) : ''
      continue
    }
    if (
      line.text.trim() === ''
      || /^<!--/.test(line.text)
      || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line.text)
      || /^ {0,3}>/.test(line.text)
    ) {
      flushParagraph()
      stripped[idx] = stripInlineCodeSpans(line.text)
      continue
    }
    if (/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(line.text)) {
      flushParagraph()
    }
    paraIndices.push(idx)
  }
  flushParagraph()
  return stripped
}

function findConflictStanzas(lines) {
  const stanzas = []
  for (let i = 0; i < lines.length; i += 1) {
    const startLine = lines[i]
    if (startLine.inFence || !/^<{7}(?: |\t|$)/.test(startLine.text)) continue
    let eqIdx = -1
    let endIdx = -1
    for (let j = i + 1; j < lines.length; j += 1) {
      const cur = lines[j]
      if (cur.inFence) continue
      if (/^<{7}(?: |\t|$)/.test(cur.text)) break
      if (/^={7}[ \t]*$/.test(cur.text)) {
        if (eqIdx === -1) eqIdx = j
        continue
      }
      if (/^>{7}(?: |\t|$)/.test(cur.text)) {
        if (eqIdx !== -1) endIdx = j
        break
      }
    }
    if (endIdx !== -1) {
      stanzas.push({ startIdx: i, eqIdx, endIdx, startLineNumber: lines[i].lineNumber })
      i = endIdx
    }
  }
  return stanzas
}

function lineInStanzas(idx, stanzas) {
  return stanzas.find((stanza) => idx >= stanza.startIdx && idx <= stanza.endIdx) ?? null
}

function overlapsRange(aStart, aEnd, bStart, bEnd) {
  return aStart <= bEnd && bStart <= aEnd
}

function checkPracticeBlockOfDivergence({ rawText, unitId, parsedUnit, unitsHaveErrors }) {
  const startMarker = `<!-- atelier:practice:${unitId}:start -->`
  const endMarker = `<!-- atelier:practice:${unitId}:end -->`
  const a = rawText.indexOf(startMarker)
  const b = rawText.indexOf(endMarker)
  let rawState = 'absent'
  let rawSlice = null
  if (a !== -1 || b !== -1) {
    if (
      a === -1
      || b === -1
      || b < a
      || rawText.indexOf(startMarker, a + 1) !== -1
      || rawText.indexOf(endMarker, b + 1) !== -1
    ) {
      rawState = 'ambiguous'
    } else {
      rawState = 'single'
      rawSlice = rawText.slice(a, b + endMarker.length)
    }
  }

  if (parsedUnit) {
    const normalizedParsed = parsedUnit._rawSlice.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
    const normalizedRaw = rawSlice !== null ? rawSlice.replaceAll('\r\n', '\n').replaceAll('\r', '\n') : null
    if (rawState !== 'single' || normalizedRaw !== normalizedParsed) {
      return {
        code: 'practice-blockof-divergence',
        line: parsedUnit.startLine,
        message: `practice slot "${unitId}" raw blockOf match disagrees with fence-aware Markdown parsing`,
      }
    }
    return null
  }

  if (!unitsHaveErrors && rawState !== 'absent') {
    const offset = a !== -1 ? a : b
    const lineNum = rawText.slice(0, offset).split(/\r\n|\r|\n/).length
    return {
      code: 'practice-blockof-divergence',
      line: lineNum,
      message: `practice slot "${unitId}" contains raw markers (for example inside code fences) that diverge from fence-aware parsing`,
    }
  }
  return null
}

/**
 * Parse opt-in `<!-- atelier:section:<id>:start|end -->` units and existing
 * `<!-- atelier:practice:<id>:start|end -->` slots from raw instruction bytes.
 * Never returns unit prose — metadata and SHA-256 digests only.
 */
export function parseGovernedUnits(inputBuffer, { toolingParsed = null } = {}) {
  const buffer = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer)
  const scan = scanMarkdownLines(buffer)
  if (scan.unclosedFenceAtEof) {
    return {
      ok: true,
      units: [],
      errors: [],
      warnings: [],
      skippedDueToUnclosedFence: true,
    }
  }

  const lines = scan.lines
  const strippedByLine = stripInlineCodeSpansAcrossParagraphs(lines)
  const conflictStanzas = findConflictStanzas(lines)

  const errors = []
  const warnings = []
  const pushFinding = (severity, code, line, message) => {
    const target = severity === 'error' ? errors : warnings
    target.push({ code, line, message })
  }

  const markers = []
  const strayMarkers = []
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]
    if (line.inFence) continue
    const insideConflict = lineInStanzas(idx, conflictStanzas)
    if (!line.inHtmlComment) {
      const trimmedRight = line.text.replace(/[ \t]+$/, '')
      const exact = /^<!-- atelier:(section|practice):([a-z][a-z0-9-]{0,63}):(start|end) -->$/.exec(trimmedRight)
      if (exact) {
        markers.push({
          idx,
          line,
          kind: exact[1],
          id: exact[2],
          role: exact[3],
          conflictStanza: insideConflict,
        })
        continue
      }
    }
    const stripped = strippedByLine[idx]
    for (const stray of stripped.matchAll(/<!--\s*atelier:(section|practice)\b/g)) {
      strayMarkers.push({
        idx,
        lineNumber: line.lineNumber,
        kind: stray[1],
        conflictStanza: insideConflict,
      })
    }
  }

  // Determine which conflict stanzas intersect governed units (either a marker
  // inside the stanza, or an enclosing start..end pair spanning across it).
  const consumedMarkerIdxs = new Set()
  const activeStackBeforeStanza = []
  const stanzaTouchesSection = new Set()
  const stanzaTouchesPractice = new Set()

  for (const m of markers) {
    if (m.conflictStanza) {
      consumedMarkerIdxs.add(m.idx)
      if (m.kind === 'section') stanzaTouchesSection.add(m.conflictStanza)
      else stanzaTouchesPractice.add(m.conflictStanza)
    }
  }
  for (const s of strayMarkers) {
    if (s.conflictStanza) {
      if (s.kind === 'section') stanzaTouchesSection.add(s.conflictStanza)
      else stanzaTouchesPractice.add(s.conflictStanza)
    }
  }

  // Also detect well-formed enclosing markers around a conflict stanza (e.g.
  // start before conflict, conflict lines inside, matching end after conflict).
  if (conflictStanzas.length > 0 && markers.length > 0) {
    const cleanStack = []
    for (const m of markers) {
      if (m.role === 'start') {
        cleanStack.push(m)
      } else if (m.role === 'end') {
        const matchPos = cleanStack.findLastIndex((open) => open.kind === m.kind && open.id === m.id)
        if (matchPos !== -1) {
          const open = cleanStack[matchPos]
          cleanStack.splice(matchPos, 1)
          for (const stanza of conflictStanzas) {
            if (overlapsRange(open.idx, m.idx, stanza.startIdx, stanza.endIdx)) {
              consumedMarkerIdxs.add(open.idx)
              consumedMarkerIdxs.add(m.idx)
              if (open.kind === 'section') stanzaTouchesSection.add(stanza)
              else stanzaTouchesPractice.add(stanza)
            }
          }
        }
      }
    }
    for (const leftover of cleanStack) {
      activeStackBeforeStanza.push(leftover)
    }
    for (const open of activeStackBeforeStanza) {
      for (const stanza of conflictStanzas) {
        if (open.idx < stanza.startIdx) {
          consumedMarkerIdxs.add(open.idx)
          if (open.kind === 'section') stanzaTouchesSection.add(stanza)
          else stanzaTouchesPractice.add(stanza)
        }
      }
    }
  }

  for (const stanza of conflictStanzas) {
    if (stanzaTouchesSection.has(stanza)) {
      pushFinding('error', 'conflict-marker-in-unit', stanza.startLineNumber, 'unresolved merge conflict marker intersects governed section')
    } else if (stanzaTouchesPractice.has(stanza)) {
      pushFinding('warning', 'practice-slot-unparseable', stanza.startLineNumber, 'unresolved merge conflict marker intersects practice slot')
    }
  }

  for (const stray of strayMarkers) {
    if (stray.conflictStanza) continue
    if (stray.kind === 'section') {
      pushFinding('error', 'malformed-unit-marker', stray.lineNumber, `invalid atelier:section marker at line ${stray.lineNumber}`)
    } else {
      pushFinding('warning', 'practice-slot-unparseable', stray.lineNumber, `invalid atelier:practice marker at line ${stray.lineNumber}`)
    }
  }

  const toolingStart = toolingParsed?.startIdx ?? null
  const toolingEnd = toolingParsed?.endIdx ?? null
  const hasToolingSpan = toolingStart !== null && toolingEnd !== null

  const stack = []
  const units = []
  const seenIds = new Map()
  const practiceIdsWithIssues = new Set()

  for (const marker of markers) {
    if (consumedMarkerIdxs.has(marker.idx)) {
      if (marker.kind === 'practice') practiceIdsWithIssues.add(marker.id)
      continue
    }

    if (marker.role === 'start') {
      if (hasToolingSpan && marker.idx >= toolingStart && marker.idx <= toolingEnd) {
        if (marker.kind === 'section') {
          pushFinding('error', 'overlapping-atelier-markers', marker.line.lineNumber, `section "${marker.id}" overlaps managed tooling block at line ${marker.line.lineNumber}`)
        } else {
          practiceIdsWithIssues.add(marker.id)
          pushFinding('warning', 'practice-slot-unparseable', marker.line.lineNumber, `practice slot "${marker.id}" overlaps managed tooling block at line ${marker.line.lineNumber}`)
        }
      }
      if (stack.length > 0) {
        const outer = stack.at(-1)
        if (outer.kind === 'section' || marker.kind === 'section') {
          pushFinding('error', 'overlapping-atelier-markers', marker.line.lineNumber, `overlapping markers: "${marker.kind}:${marker.id}" inside "${outer.kind}:${outer.id}"`)
        } else {
          practiceIdsWithIssues.add(outer.id)
          practiceIdsWithIssues.add(marker.id)
          pushFinding('warning', 'practice-slot-unparseable', marker.line.lineNumber, `nested practice slot "${marker.id}" at line ${marker.line.lineNumber}`)
        }
      }
      stack.push(marker)
      continue
    }

    // End marker
    const top = stack.at(-1)
    if (!top) {
      if (marker.kind === 'section') {
        pushFinding('error', 'malformed-unit-marker', marker.line.lineNumber, `orphan end marker for section "${marker.id}" at line ${marker.line.lineNumber}`)
      } else {
        practiceIdsWithIssues.add(marker.id)
        pushFinding('warning', 'practice-slot-unparseable', marker.line.lineNumber, `orphan end marker for practice slot "${marker.id}" at line ${marker.line.lineNumber}`)
      }
      continue
    }

    if (top.kind !== marker.kind || top.id !== marker.id) {
      const matchPos = stack.findLastIndex((open) => open.kind === marker.kind && open.id === marker.id)
      if (matchPos === -1) {
        if (marker.kind === 'section' || top.kind === 'section') {
          pushFinding('error', 'malformed-unit-marker', marker.line.lineNumber, `mismatched end marker "${marker.kind}:${marker.id}" at line ${marker.line.lineNumber}`)
        } else {
          practiceIdsWithIssues.add(marker.id)
          practiceIdsWithIssues.add(top.id)
          pushFinding('warning', 'practice-slot-unparseable', marker.line.lineNumber, `mismatched practice end marker "${marker.id}" at line ${marker.line.lineNumber}`)
        }
        continue
      }
      while (stack.length - 1 > matchPos) {
        const unclosed = stack.pop()
        if (unclosed.kind === 'section') {
          pushFinding('error', 'malformed-unit-marker', unclosed.line.lineNumber, `unclosed section "${unclosed.id}" at line ${unclosed.line.lineNumber}`)
        } else {
          practiceIdsWithIssues.add(unclosed.id)
          pushFinding('warning', 'practice-slot-unparseable', unclosed.line.lineNumber, `unclosed practice slot "${unclosed.id}" at line ${unclosed.line.lineNumber}`)
        }
      }
    }

    const startMarker = stack.pop()
    if (hasToolingSpan && overlapsRange(startMarker.idx, marker.idx, toolingStart, toolingEnd)) {
      if (!(startMarker.idx >= toolingStart && startMarker.idx <= toolingEnd)) {
        if (marker.kind === 'section') {
          pushFinding('error', 'overlapping-atelier-markers', startMarker.line.lineNumber, `section "${marker.id}" overlaps managed tooling block`)
        } else {
          practiceIdsWithIssues.add(marker.id)
          pushFinding('warning', 'practice-slot-unparseable', startMarker.line.lineNumber, `practice slot "${marker.id}" overlaps managed tooling block`)
        }
      }
    }

    const existing = seenIds.get(marker.id)
    if (existing) {
      if (existing.kind === 'practice' || marker.kind === 'practice') {
        practiceIdsWithIssues.add(marker.id)
      }
      if (existing.kind === 'section' || marker.kind === 'section') {
        pushFinding('error', 'duplicate-unit-id', startMarker.line.lineNumber, `duplicate governed unit id "${marker.id}" at line ${startMarker.line.lineNumber}`)
      } else {
        pushFinding('warning', 'practice-slot-unparseable', startMarker.line.lineNumber, `duplicate practice slot "${marker.id}" at line ${startMarker.line.lineNumber}`)
      }
      continue
    }

    const bodyLines = lines.slice(startMarker.idx + 1, marker.idx)
    const rawBodyText = bodyLines.map((l) => l.text).join('\n')
    const bodyHash = `sha256:${hashBlockBody(rawBodyText)}`
    const bodyStartByte = startMarker.line.endByte
    const bodyEndByte = marker.line.startByte
    const bytes = Math.max(0, bodyEndByte - bodyStartByte)
    const rawSlice = buffer.subarray(startMarker.line.startByte, marker.line.startByte + marker.line.text.replace(/[ \t]+$/, '').length).toString('utf8')
    const unitRecord = {
      kind: marker.kind,
      id: marker.id,
      startLine: startMarker.line.lineNumber,
      endLine: marker.line.lineNumber,
      bodyDigest: bodyHash,
      bytes,
      _rawSlice: rawSlice,
    }
    seenIds.set(marker.id, unitRecord)
    units.push(unitRecord)
  }

  for (const leftover of stack) {
    if (leftover.kind === 'section') {
      pushFinding('error', 'malformed-unit-marker', leftover.line.lineNumber, `orphan start marker for section "${leftover.id}" at line ${leftover.line.lineNumber}`)
    } else {
      practiceIdsWithIssues.add(leftover.id)
      pushFinding('warning', 'practice-slot-unparseable', leftover.line.lineNumber, `orphan start marker for practice slot "${leftover.id}" at line ${leftover.line.lineNumber}`)
    }
  }

  // Raw blockOf compatibility check for atelier practice slots.
  const rawText = buffer.subarray(scan.hasBom ? 3 : 0).toString('utf8')
  const rawPracticeIds = new Set(units.filter((u) => u.kind === 'practice').map((u) => u.id))
  for (const match of rawText.matchAll(/<!-- atelier:practice:([a-z][a-z0-9-]{0,63}):(?:start|end) -->/g)) {
    rawPracticeIds.add(match[1])
  }
  const parsedPracticeById = new Map(units.filter((u) => u.kind === 'practice').map((u) => [u.id, u]))
  for (const practiceId of [...rawPracticeIds].sort()) {
    const div = checkPracticeBlockOfDivergence({
      rawText,
      unitId: practiceId,
      parsedUnit: parsedPracticeById.get(practiceId) ?? null,
      unitsHaveErrors: practiceIdsWithIssues.has(practiceId),
    })
    if (div) warnings.push(div)
  }

  const publicUnits = units
    .map(({ _rawSlice, ...rest }) => rest)
    .sort((left, right) => left.startLine - right.startLine)

  return {
    ok: errors.length === 0,
    units: publicUnits,
    errors,
    warnings,
    skippedDueToUnclosedFence: false,
  }
}
