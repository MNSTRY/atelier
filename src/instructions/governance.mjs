import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

import { canonicalize } from '../attestation/jcs.mjs'
import { validateCollaborationEvent, ATELIER_COLLABORATION_EVENT_SCHEMA } from '../collaboration/event-ledger.mjs'
import { digest, objectDigest } from '../capabilities/files.mjs'
import { packageRootFrom } from '../project/package-root.mjs'
import { withPrivateLock } from '../project/durable-state.mjs'
import {
  atomicReplacePrivateText,
  ensureContainedPrivateDirectory,
  openRegularFileNoFollow,
  realPathAsStored,
} from '../project/private-state.mjs'
import { inspectPendingPracticeTransaction, withInstructionOperationLock } from './region-writer.mjs'
import {
  CURRENT_TOOLING_REV,
  TOOLING_REV_LEDGER,
} from './tooling-block.mjs'
import {
  UNIT_ID_PATTERN,
  normalizeSyntacticInstructionTarget,
  parseGovernedUnits,
} from './units.mjs'
import {
  computeRemovedBytes,
  dedupeExplicitInstructionTargets,
  parseToolingBlock,
  resolveInstructionPath,
  resolveInstructionTargets,
  resolveReadOnlyRoot,
  sanitizeDiagnosticTarget,
} from './steward.mjs'

export const ATELIER_INSTRUCTIONS_OBSERVATION_RECEIPT_SCHEMA = 'mnstry.atelier-instructions-observation-receipt@v1'
export const ATELIER_INSTRUCTIONS_CANDIDATES_SCHEMA = 'mnstry.atelier-instructions-candidates@v1'
export const ATELIER_INSTRUCTIONS_BASELINE_SCHEMA = 'mnstry.atelier-instructions-baseline@v1'
export const ATELIER_INSTRUCTIONS_BASELINE_STATUS_SCHEMA = 'mnstry.atelier-instructions-baseline-status@v1'
export const ATELIER_INSTRUCTIONS_BASELINE_REVIEW_SCHEMA = 'mnstry.atelier-instructions-baseline-review@v1'

export const INSTRUCTION_OBSERVATION_SIGNALS = Object.freeze([
  'repeated-correction',
  'missing-guidance',
  'stale-guidance',
  'contradictory-guidance',
  'host-drift',
  'rule-ignored',
  'tool-adoption-miss',
  'successful-follow',
  'unused-section',
  'superseded-section',
])

export const INSTRUCTION_OBSERVATION_OUTCOMES = Object.freeze([
  'success',
  'failure',
  'corrected',
  'missing',
  'unknown',
])

export const INSTRUCTION_HOSTS = Object.freeze([
  'codex',
  'claude',
  'gemini',
  'other',
])

export const OBSERVATION_LEDGER_REL = '.atelier-local/instruction-steward/observations.ndjson'
export const BASELINE_FILE_REL = '.atelier-local/instruction-steward/baseline.json'

const OBSERVATION_ACTOR = 'atelier-instructions-steward'
const WORKFLOW_KEY_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/
const ISO_UTC_CAPTURE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/
const GIT_OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const MAX_LEDGER_LINE_BYTES = 256 * 1024
const MAX_LEDGER_BYTES = 16 * 1024 * 1024
const MAX_LEDGER_EVENTS = 10_000
const MAX_LEDGER_DIAGNOSTICS = 50
const MAX_BASELINE_BYTES = 1024 * 1024
const MAX_JSON_DEPTH = 24
const LOCK_RETRY_ATTEMPTS = 3
const LOCK_RETRY_MS = 20

const ENVELOPE_KEYS = Object.freeze(['schema', 'id', 'aggregateId', 'version', 'type', 'actor', 'at', 'payload'])
const PAYLOAD_KEYS = Object.freeze(['signal', 'target', 'section', 'host', 'outcome'])

const packageRoot = packageRootFrom(import.meta.url)
const stewardSchema = JSON.parse(
  fs.readFileSync(path.join(packageRoot, 'contracts', 'atelier-instructions-steward.v1.schema.json'), 'utf8'),
)

const stableCompare = (left, right) => String(left).localeCompare(String(right), 'en')
const portablePath = (value) => String(value).split(path.sep).join('/')
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

const compiledValidators = new Map()
function getSchemaValidator(pointer) {
  const key = pointer || '__root__'
  if (!compiledValidators.has(key)) {
    const ajv = new Ajv2020({ allErrors: true, strict: false })
    addFormats(ajv)
    const schema = pointer
      ? { $schema: stewardSchema.$schema, $defs: stewardSchema.$defs, $ref: pointer }
      : stewardSchema
    compiledValidators.set(key, ajv.compile(schema))
  }
  return compiledValidators.get(key)
}

export function isValidIsoUtc(rawAt) {
  if (typeof rawAt !== 'string') return false
  const m = ISO_UTC_CAPTURE.exec(rawAt)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const h = Number(m[4])
  const mi = Number(m[5])
  const s = Number(m[6])
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return false
  const dt = new Date(0)
  dt.setUTCFullYear(y, mo - 1, d)
  dt.setUTCHours(h, mi, s, ms)
  return (
    dt.getUTCFullYear() === y
    && dt.getUTCMonth() === mo - 1
    && dt.getUTCDate() === d
    && dt.getUTCHours() === h
    && dt.getUTCMinutes() === mi
    && dt.getUTCSeconds() === s
    && dt.getUTCMilliseconds() === ms
  )
}

/**
 * Strict RFC-8259 JSON parser that rejects duplicate object keys at any depth.
 */
export function parseJsonStrictNoDuplicateKeys(text) {
  if (typeof text !== 'string') throw new Error('JSON input must be a string')
  let pos = 0
  const len = text.length

  const skipWs = () => {
    while (pos < len) {
      const ch = text[pos]
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') pos += 1
      else break
    }
  }

  const parseString = () => {
    const start = pos
    pos += 1
    while (pos < len) {
      const ch = text[pos]
      if (ch === '\\') {
        pos += 2
        continue
      }
      if (ch === '"') {
        pos += 1
        return JSON.parse(text.slice(start, pos))
      }
      if (ch.charCodeAt(0) < 0x20) {
        throw new Error('unescaped control character in JSON string')
      }
      pos += 1
    }
    throw new Error('unterminated JSON string')
  }

  const parseNumber = () => {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(pos))
    if (!m) throw new Error('invalid JSON number')
    const raw = m[0]
    pos += raw.length
    const num = JSON.parse(raw)
    if (!Number.isFinite(num)) throw new Error('JSON number out of finite range')
    return num
  }

  const parseValue = (depth) => {
    if (depth > MAX_JSON_DEPTH) throw new Error('JSON nesting depth limit exceeded')
    skipWs()
    if (pos >= len) throw new Error('unexpected end of JSON input')
    const ch = text[pos]
    if (ch === '"') return parseString()
    if (ch === '{') {
      pos += 1
      skipWs()
      const obj = {}
      if (text[pos] === '}') {
        pos += 1
        return obj
      }
      const seen = new Set()
      while (true) {
        skipWs()
        if (text[pos] !== '"') throw new Error('expected JSON object key')
        const key = parseString()
        if (seen.has(key)) throw new Error('duplicate JSON object key')
        seen.add(key)
        skipWs()
        if (text[pos] !== ':') throw new Error('expected colon in JSON object')
        pos += 1
        const val = parseValue(depth + 1)
        Object.defineProperty(obj, key, { value: val, enumerable: true, writable: true, configurable: true })
        skipWs()
        if (text[pos] === '}') {
          pos += 1
          return obj
        }
        if (text[pos] !== ',') throw new Error('expected comma or closing brace in JSON object')
        pos += 1
      }
    }
    if (ch === '[') {
      pos += 1
      skipWs()
      const arr = []
      if (text[pos] === ']') {
        pos += 1
        return arr
      }
      while (true) {
        arr.push(parseValue(depth + 1))
        skipWs()
        if (text[pos] === ']') {
          pos += 1
          return arr
        }
        if (text[pos] !== ',') throw new Error('expected comma or closing bracket in JSON array')
        pos += 1
      }
    }
    if (ch === 't' && text.startsWith('true', pos)) { pos += 4; return true }
    if (ch === 'f' && text.startsWith('false', pos)) { pos += 5; return false }
    if (ch === 'n' && text.startsWith('null', pos)) { pos += 4; return null }
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber()
    throw new Error('unexpected JSON token')
  }

  const result = parseValue(0)
  skipWs()
  if (pos !== len) throw new Error('unexpected trailing tokens in JSON input')
  return result
}

function checkPortableTarget(target, errors, label) {
  try {
    if (normalizeSyntacticInstructionTarget(target) !== target) {
      errors.push(`${label} must be normalized without leading ./`)
    }
  } catch (error) {
    errors.push(`${label}: ${error.message}`)
  }
}

function validateBaselineSemantics(doc) {
  const errors = []
  if (!isPlainObject(doc)) return errors
  if (doc.schema === ATELIER_INSTRUCTIONS_BASELINE_SCHEMA) {
    if (!isValidIsoUtc(doc.recordedAt)) errors.push('baseline recordedAt is not a valid calendar UTC timestamp')
    const fileKeys = new Set()
    for (const file of doc.files ?? []) {
      checkPortableTarget(file.canonicalTarget, errors, 'baseline canonicalTarget')
      if (!isValidIsoUtc(file.recordedAt)) errors.push(`invalid recordedAt for baseline file ${file.canonicalTarget}`)
      if (fileKeys.has(file.canonicalTarget)) errors.push(`duplicate baseline file entry: ${file.canonicalTarget}`)
      fileKeys.add(file.canonicalTarget)
      const unitKeys = new Set()
      for (const unit of file.units ?? []) {
        if (unitKeys.has(unit.id)) errors.push(`duplicate unit id in baseline file ${file.canonicalTarget}: ${unit.id}`)
        unitKeys.add(unit.id)
      }
    }
    const aliasKeys = new Set()
    for (const alias of doc.aliases ?? []) {
      checkPortableTarget(alias.alias, errors, 'baseline alias')
      checkPortableTarget(alias.canonicalTarget, errors, 'baseline alias canonicalTarget')
      if (aliasKeys.has(alias.alias)) errors.push(`duplicate baseline alias entry: ${alias.alias}`)
      aliasKeys.add(alias.alias)
      if (!fileKeys.has(alias.canonicalTarget)) {
        errors.push(`baseline alias ${alias.alias} references absent file ${alias.canonicalTarget}`)
      }
    }
    for (const target of doc.explicitTargets ?? []) {
      checkPortableTarget(target, errors, 'baseline explicitTarget')
    }
    if (doc.scope === 'root' && (doc.explicitTargets?.length ?? 0) > 0) {
      errors.push('root-scope baseline must not carry explicitTargets')
    }
    if (doc.scope === 'explicit' && (doc.explicitTargets?.length ?? 0) === 0) {
      errors.push('explicit-scope baseline requires non-empty explicitTargets')
    }
  } else if (doc.schema === ATELIER_INSTRUCTIONS_BASELINE_STATUS_SCHEMA) {
    if (!isValidIsoUtc(doc.generatedAt)) errors.push('status generatedAt is not a valid calendar UTC timestamp')
    if (doc.recordedAt != null && !isValidIsoUtc(doc.recordedAt)) errors.push('status recordedAt is not a valid calendar UTC timestamp')
    const fileKeys = new Set()
    for (const file of doc.files ?? []) {
      checkPortableTarget(file.canonicalTarget, errors, 'status canonicalTarget')
      if (file.recordedAt != null && !isValidIsoUtc(file.recordedAt)) errors.push(`invalid status file recordedAt for ${file.canonicalTarget}`)
      if (fileKeys.has(file.canonicalTarget)) errors.push(`duplicate status file entry: ${file.canonicalTarget}`)
      fileKeys.add(file.canonicalTarget)
    }
    const aliasKeys = new Set()
    for (const alias of doc.aliases ?? []) {
      if (alias.status !== 'invalid') checkPortableTarget(alias.alias, errors, 'status alias')
      if (alias.canonicalTarget != null) checkPortableTarget(alias.canonicalTarget, errors, 'status alias canonicalTarget')
      if (alias.previousCanonicalTarget != null) checkPortableTarget(alias.previousCanonicalTarget, errors, 'status alias previousCanonicalTarget')
      if (aliasKeys.has(alias.alias)) errors.push(`duplicate status alias entry: ${alias.alias}`)
      aliasKeys.add(alias.alias)
    }
    for (const target of doc.removedFromBaseline?.aliases ?? []) {
      checkPortableTarget(target, errors, 'removedFromBaseline alias')
    }
    for (const target of doc.removedFromBaseline?.files ?? []) {
      checkPortableTarget(target, errors, 'removedFromBaseline file')
    }
    if (doc.scope === 'root' && (doc.explicitTargets?.length ?? 0) > 0) {
      errors.push('root-scope baseline status must not carry explicitTargets')
    }
    if (doc.scope === 'explicit' && (doc.explicitTargets?.length ?? 0) === 0) {
      errors.push('explicit-scope baseline status requires non-empty explicitTargets')
    }
  } else if (doc.schema === ATELIER_INSTRUCTIONS_OBSERVATION_RECEIPT_SCHEMA) {
    const obs = doc.observation
    if (obs && !isValidIsoUtc(obs.observedAt)) errors.push('observation observedAt is not a valid calendar UTC timestamp')
    if (obs) {
      errors.push(...validateObservationFields({
        workflowKey: obs.workflowKey,
        signal: obs.signal,
        target: obs.target,
        section: obs.section,
        host: obs.host,
        outcome: obs.outcome,
      }))
    }
  } else if (doc.schema === ATELIER_INSTRUCTIONS_CANDIDATES_SCHEMA) {
    if (!isValidIsoUtc(doc.generatedAt)) errors.push('candidate report generatedAt is not a valid calendar UTC timestamp')
    for (const [k, ts] of Object.entries(doc.window?.cutoffs ?? {})) {
      checkPortableTarget(k, errors, 'candidate cutoff key')
      if (!isValidIsoUtc(ts)) errors.push(`candidate cutoff timestamp for ${k} is invalid`)
    }
    for (const cand of doc.candidates ?? []) {
      if (cand.target != null) checkPortableTarget(cand.target, errors, 'candidate target')
      for (const alias of cand.aliases ?? []) {
        checkPortableTarget(alias, errors, 'candidate alias')
      }
      if (!isValidIsoUtc(cand.lastObservedAt)) errors.push('candidate lastObservedAt is not a valid calendar UTC timestamp')
    }
  }
  return errors
}

/**
 * Validate any document defined in `contracts/atelier-instructions-steward.v1.schema.json`.
 */
export function validateInstructionStewardDocument(document, pointer = null) {
  const validate = getSchemaValidator(pointer)
  const valid = validate(document)
  if (!valid) {
    return (validate.errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message}`)
  }
  return validateBaselineSemantics(document)
}

function lstatIfPresent(file) {
  try {
    return fs.lstatSync(file)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function sanitizedGitEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')),
  )
  env.GIT_OPTIONAL_LOCKS = '0'
  return env
}

function gitSpawn(root, args) {
  return spawnSync('git', ['-C', root, ...args], {
    env: sanitizedGitEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function sameDirectoryIdentity(leftPath, rightPath) {
  if (leftPath === rightPath) return true
  const leftStat = fs.statSync(leftPath, { bigint: true })
  const rightStat = fs.statSync(rightPath, { bigint: true })
  return (
    leftStat.isDirectory()
    && rightStat.isDirectory()
    && leftStat.ino !== 0n
    && leftStat.dev === rightStat.dev
    && leftStat.ino === rightStat.ino
  )
}

function assertExistingDirsReal(root, segments) {
  let current = root
  for (const segment of segments) {
    current = path.join(current, segment)
    const entry = lstatIfPresent(current)
    if (!entry) return
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new Error('private state directory contains a redirected or non-directory component')
    }
  }
}

function assertExistingLockPathsReal(lockPath) {
  const lockStat = lstatIfPresent(lockPath)
  if (lockStat && (lockStat.isSymbolicLink() || !lockStat.isFile())) {
    throw new Error('private state lock file must be a regular non-symlink file')
  }
  const ownersDirStat = lstatIfPresent(`${lockPath}.owners`)
  if (ownersDirStat && (ownersDirStat.isSymbolicLink() || !ownersDirStat.isDirectory())) {
    throw new Error('private state lock owners directory contains a redirected or non-directory component')
  }
}

function requiredLockPathsForLeaf(relativeLeafPath) {
  if (relativeLeafPath === OBSERVATION_LEDGER_REL) {
    return [
      '.atelier-local/instruction-steward/',
      `${OBSERVATION_LEDGER_REL}.lock`,
      `${OBSERVATION_LEDGER_REL}.lock.owners/`,
    ]
  }
  return [
    '.atelier-local/instruction-steward/',
    '.atelier-local/capabilities/instructions/',
    '.atelier-local/capabilities/instructions/operation.lock',
    '.atelier-local/capabilities/instructions/operation.lock.owners/',
  ]
}

function assertPrivateStateUntracked(root) {
  const tracked = gitSpawn(root, ['ls-files', '-z', '--', ':(icase).atelier-local'])
  if (tracked.status !== 0) {
    throw new Error('unable to verify tracked state of .atelier-local')
  }
  if (tracked.stdout) {
    throw new Error('tracked private .atelier-local state is refused')
  }
}

/**
 * Verify that `inputRoot` is a Git repository top-level, `.atelier-local` has no
 * tracked files (case-insensitively), and `relativeLeafPath` plus its lock paths
 * are explicitly covered by `.gitignore`.
 */
export function requireInstructionPrivatePlacement(inputRoot, relativeLeafPath = OBSERVATION_LEDGER_REL) {
  const root = realPathAsStored(path.resolve(inputRoot))
  const topRes = gitSpawn(root, ['rev-parse', '--show-toplevel'])
  if (topRes.status !== 0 || !topRes.stdout.trim()) {
    throw new Error('instruction stewardship requires a Git workspace')
  }
  const topStored = realPathAsStored(topRes.stdout.trim())
  if (!sameDirectoryIdentity(root, topStored)) {
    throw new Error('instruction stewardship workspace must be the Git repository root')
  }
  assertPrivateStateUntracked(root)
  for (const checkPath of [relativeLeafPath, ...requiredLockPathsForLeaf(relativeLeafPath)]) {
    const ignore = gitSpawn(root, ['check-ignore', '--quiet', '--', checkPath])
    if (ignore.status === 0) continue
    if (ignore.status === 1) {
      throw new Error(`instruction stewardship requires git-ignored ${checkPath}`)
    }
    throw new Error('unable to verify git-ignore coverage for .atelier-local private state')
  }
  return root
}

/**
 * Strictly read-only private leaf reader. Walks each path segment with `lstatSync`,
 * verifies untracked state when inside a Git repo, returns `{ exists: false }`
 * at the first genuinely missing directory/leaf without creating directories or
 * calling `chmodSync`, and validates placement + `nlink === 1` when the leaf exists.
 */
function readPrivateLeafReadOnly(inputRoot, segments, { maxBytes, streamHashOnOversize = false }) {
  const root = resolveReadOnlyRoot(inputRoot)
  let current = root
  for (const dirSeg of segments.slice(0, -1)) {
    current = path.join(current, dirSeg)
    const entry = lstatIfPresent(current)
    if (!entry) {
      if (lstatIfPresent(path.join(root, '.git'))) assertPrivateStateUntracked(root)
      return { exists: false, root, bytes: null, oversized: false, oversizedDigest: null }
    }
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new Error('private state directory contains a redirected or non-directory component')
    }
  }
  const leafPath = path.join(current, segments.at(-1))
  const leafStat = lstatIfPresent(leafPath)
  if (!leafStat) {
    if (lstatIfPresent(path.join(root, '.git'))) assertPrivateStateUntracked(root)
    return { exists: false, root, bytes: null, oversized: false, oversizedDigest: null }
  }
  if (leafStat.isSymbolicLink() || !leafStat.isFile()) {
    throw new Error('private state leaf must be a regular non-symlink file')
  }

  const verifiedRoot = requireInstructionPrivatePlacement(root, segments.join('/'))
  const fd = openRegularFileNoFollow(leafPath, fs.constants.O_RDONLY)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) throw new Error('private state leaf is not a regular file')
    if (stat.nlink !== 1) throw new Error('hard-linked private state leaf is refused')
    if (stat.size > maxBytes) {
      if (!streamHashOnOversize) {
        throw new Error(`private state leaf exceeds ${maxBytes} byte ceiling`)
      }
      const hash = crypto.createHash('sha256')
      const chunk = Buffer.allocUnsafe(64 * 1024)
      let bytesRead
      while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
        hash.update(chunk.subarray(0, bytesRead))
      }
      return {
        exists: true,
        root: verifiedRoot,
        bytes: null,
        oversized: true,
        oversizedDigest: `sha256:${hash.digest('hex')}`,
      }
    }
    const bytes = fs.readFileSync(fd)
    if (bytes.length > maxBytes) throw new Error(`private state leaf exceeds ${maxBytes} byte ceiling`)
    return { exists: true, root: verifiedRoot, bytes, oversized: false, oversizedDigest: null }
  } finally {
    fs.closeSync(fd)
  }
}

function hasExactKeys(obj, expectedKeys) {
  const keys = Object.keys(obj)
  return keys.length === expectedKeys.length && expectedKeys.every((key) => Object.hasOwn(obj, key))
}

function normalizeIsoUtc(rawAt, label = 'observation timestamp') {
  if (!isValidIsoUtc(rawAt)) {
    throw new Error(`${label} must be a valid calendar ISO-8601 UTC string`)
  }
  return new Date(Date.parse(rawAt)).toISOString()
}

export function validateObservationFields({
  workflowKey,
  signal,
  target = null,
  section = null,
  host = null,
  outcome = 'unknown',
}) {
  const errors = []
  if (typeof workflowKey !== 'string' || !WORKFLOW_KEY_PATTERN.test(workflowKey)) {
    errors.push('workflowKey is invalid')
  }
  if (!INSTRUCTION_OBSERVATION_SIGNALS.includes(signal)) {
    errors.push(`signal must be one of ${INSTRUCTION_OBSERVATION_SIGNALS.join(', ')}`)
  }
  if (target != null) {
    try {
      const normalizedTarget = normalizeSyntacticInstructionTarget(target)
      if (normalizedTarget !== target) errors.push('target must be normalized without leading ./')
    } catch (error) {
      errors.push(error.message)
    }
  }
  if (section != null) {
    if (typeof section !== 'string' || !UNIT_ID_PATTERN.test(section)) {
      errors.push('section must be lowercase kebab-case and at most 64 characters')
    }
    if (target == null) {
      errors.push('section observation requires target')
    }
  }
  if ((signal === 'unused-section' || signal === 'superseded-section') && section == null) {
    errors.push(`${signal} requires section and target`)
  }
  if (host != null && !INSTRUCTION_HOSTS.includes(host)) {
    errors.push(`host must be one of ${INSTRUCTION_HOSTS.join(', ')}`)
  }
  if (!INSTRUCTION_OBSERVATION_OUTCOMES.includes(outcome)) {
    errors.push(`outcome must be one of ${INSTRUCTION_OBSERVATION_OUTCOMES.join(', ')}`)
  }
  return errors
}

/**
 * Strict, fail-closed observation ledger parser and validator shared between
 * `observe` (pre-append check inside lock) and `candidates` (read-only analysis).
 * Diagnostics return ONLY line numbers and error codes — never raw prose.
 */
export function parseAndValidateObservationLedger(bytesInput) {
  const bytes = Buffer.isBuffer(bytesInput) ? bytesInput : Buffer.from(bytesInput)
  if (bytes.length > MAX_LEDGER_BYTES) {
    return { ok: false, events: [], versions: new Map(), diagnostics: [{ line: 0, code: 'ledger-byte-limit' }] }
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return { ok: false, events: [], versions: new Map(), diagnostics: [{ line: 0, code: 'ledger-invalid-utf8' }] }
  }

  const diagnostics = []
  const events = []
  const seenIds = new Set()
  const versions = new Map()
  const lines = text.split('\n')

  const pushDiag = (lineNumber, code) => {
    if (diagnostics.length >= MAX_LEDGER_DIAGNOSTICS) {
      diagnostics.push({ line: lineNumber, code: 'ledger-diagnostics-truncated' })
      return false
    }
    diagnostics.push({ line: lineNumber, code })
    return true
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line) continue
    const lineNumber = index + 1
    if (Buffer.byteLength(line, 'utf8') > MAX_LEDGER_LINE_BYTES) {
      if (!pushDiag(lineNumber, 'ledger-line-limit')) break
      continue
    }
    if (events.length >= MAX_LEDGER_EVENTS) {
      pushDiag(lineNumber, 'ledger-event-limit')
      break
    }
    let event
    try {
      event = parseJsonStrictNoDuplicateKeys(line)
    } catch {
      if (!pushDiag(lineNumber, 'ledger-json-invalid')) break
      continue
    }
    if (!isPlainObject(event) || !hasExactKeys(event, ENVELOPE_KEYS)) {
      if (!pushDiag(lineNumber, 'ledger-envelope-keys')) break
      continue
    }
    const baseCheck = validateCollaborationEvent(event)
    if (!baseCheck.ok) {
      if (!pushDiag(lineNumber, 'ledger-event-invalid')) break
      continue
    }
    if (event.actor !== OBSERVATION_ACTOR) {
      if (!pushDiag(lineNumber, 'ledger-actor-invalid')) break
      continue
    }
    if (seenIds.has(event.id)) {
      if (!pushDiag(lineNumber, 'ledger-event-duplicate')) break
      continue
    }
    if (!isValidIsoUtc(event.at)) {
      if (!pushDiag(lineNumber, 'ledger-timestamp-invalid')) break
      continue
    }
    if (!isPlainObject(event.payload) || !hasExactKeys(event.payload, PAYLOAD_KEYS)) {
      if (!pushDiag(lineNumber, 'ledger-payload-keys')) break
      continue
    }
    if (validateObservationFields({ workflowKey: event.aggregateId, ...event.payload }).length > 0) {
      if (!pushDiag(lineNumber, 'ledger-payload-invalid')) break
      continue
    }
    if (event.type !== `instruction-observation.${event.payload.signal}`) {
      if (!pushDiag(lineNumber, 'ledger-type-mismatch')) break
      continue
    }
    const expectedVersion = (versions.get(event.aggregateId) ?? 0) + 1
    if (event.version !== expectedVersion) {
      if (!pushDiag(lineNumber, 'ledger-version-gap')) break
      continue
    }
    seenIds.add(event.id)
    versions.set(event.aggregateId, expectedVersion)
    events.push(event)
  }

  return {
    ok: diagnostics.length === 0,
    events: diagnostics.length === 0 ? events : [],
    versions: diagnostics.length === 0 ? versions : new Map(),
    diagnostics,
  }
}

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4))
function pauseMs(ms) {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms)
}

function withBoundedPrivateLock(lockPath, operation) {
  let lastError = null
  for (let attempt = 0; attempt < LOCK_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return withPrivateLock(lockPath, operation)
    } catch (error) {
      lastError = error
      if (error?.code !== 'EEXIST' || attempt === LOCK_RETRY_ATTEMPTS - 1) throw error
      pauseMs(LOCK_RETRY_MS)
    }
  }
  throw lastError
}

function buildObservationEvent({ aggregateId, version, signal, at, payload }) {
  const core = {
    schema: ATELIER_COLLABORATION_EVENT_SCHEMA,
    aggregateId,
    version,
    type: `instruction-observation.${signal}`,
    actor: OBSERVATION_ACTOR,
    at,
    payload,
  }
  const idDigest = crypto.createHash('sha256').update(canonicalize(core)).digest('hex').slice(0, 32)
  const event = { ...core, id: `event-${idDigest}` }
  const check = validateCollaborationEvent(event)
  if (!check.ok) throw new Error(`observation event failed validation: ${check.issues.join('; ')}`)
  return event
}

function prepareObservationLedgerAppend({
  ledgerAbs,
  workflowKey,
  signal,
  normalizedAt,
  normalizedTarget,
  section,
  host,
  outcome,
}) {
  let existingBytes = Buffer.alloc(0)
  const leafStat = lstatIfPresent(ledgerAbs)
  if (leafStat) {
    if (leafStat.isSymbolicLink() || !leafStat.isFile()) {
      throw new Error('private state leaf must be a regular non-symlink file')
    }
    const fd = openRegularFileNoFollow(ledgerAbs, fs.constants.O_RDONLY)
    try {
      const openedStat = fs.fstatSync(fd)
      if (!openedStat.isFile()) throw new Error('observation ledger is not a regular file')
      if (openedStat.nlink !== 1) throw new Error('hard-linked observation ledger is refused')
      if (openedStat.size > MAX_LEDGER_BYTES) {
        throw new Error(`observation ledger exceeds ${MAX_LEDGER_BYTES} byte hard ceiling`)
      }
      existingBytes = fs.readFileSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  }

  const parsed = parseAndValidateObservationLedger(existingBytes)
  if (!parsed.ok) {
    const first = parsed.diagnostics[0]
    throw Object.assign(
      new Error(`observation ledger is invalid (${first.code} at line ${first.line}); existing file left untouched`),
      { code: 'observation-ledger-invalid', diagnostics: parsed.diagnostics },
    )
  }
  if (parsed.events.length >= MAX_LEDGER_EVENTS) {
    throw new Error(`observation ledger reached ${MAX_LEDGER_EVENTS} event hard ceiling; remove or archive ${OBSERVATION_LEDGER_REL} before recording`)
  }

  const nextVersion = (parsed.versions.get(workflowKey) ?? 0) + 1
  const event = buildObservationEvent({
    aggregateId: workflowKey,
    version: nextVersion,
    signal,
    at: normalizedAt,
    payload: { signal, target: normalizedTarget, section, host, outcome },
  })
  const line = `${JSON.stringify(event)}\n`
  if (Buffer.byteLength(line, 'utf8') > MAX_LEDGER_LINE_BYTES) {
    throw new Error(`observation event exceeds ${MAX_LEDGER_LINE_BYTES} byte line ceiling`)
  }
  const existingText = existingBytes.toString('utf8')
  const separator = existingText.length > 0 && !existingText.endsWith('\n') ? '\n' : ''
  const nextText = `${existingText}${separator}${line}`
  if (Buffer.byteLength(nextText, 'utf8') > MAX_LEDGER_BYTES) {
    throw new Error(`observation ledger would exceed ${MAX_LEDGER_BYTES} byte hard ceiling`)
  }
  return { event, nextText }
}

/**
 * Append one content-free observation to `.atelier-local/instruction-steward/observations.ndjson`.
 */
export function recordInstructionObservation({
  workspaceRoot = process.cwd(),
  workflowKey,
  signal,
  target = null,
  section = null,
  host = null,
  outcome = 'unknown',
  at = new Date().toISOString(),
  ...unknown
} = {}) {
  if (Object.keys(unknown).length > 0) {
    throw new Error('unknown instruction observation fields refused')
  }
  const normalizedAt = normalizeIsoUtc(at, 'observation timestamp')
  const normalizedTarget = target == null ? null : normalizeSyntacticInstructionTarget(target)
  const validationErrors = validateObservationFields({
    workflowKey,
    signal,
    target: normalizedTarget,
    section,
    host,
    outcome,
  })
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.join('; '))
  }

  const root = requireInstructionPrivatePlacement(workspaceRoot, OBSERVATION_LEDGER_REL)
  assertExistingDirsReal(root, ['.atelier-local', 'instruction-steward'])
  const ledgerAbs = path.join(root, OBSERVATION_LEDGER_REL)
  const lockPath = path.join(root, '.atelier-local', 'instruction-steward', 'observations.ndjson.lock')
  assertExistingLockPathsReal(lockPath)

  // Strictly read-only preflight before creating directories, changing permissions,
  // or touching lock-owner files.
  prepareObservationLedgerAppend({
    ledgerAbs,
    workflowKey,
    signal,
    normalizedAt,
    normalizedTarget,
    section,
    host,
    outcome,
  })

  ensureContainedPrivateDirectory({
    workspaceRoot: root,
    directory: path.join(root, '.atelier-local', 'instruction-steward'),
    label: 'instruction steward private state',
  })

  const recordedEvent = withBoundedPrivateLock(lockPath, () => {
    requireInstructionPrivatePlacement(root, OBSERVATION_LEDGER_REL)
    assertExistingDirsReal(root, ['.atelier-local', 'instruction-steward'])
    assertExistingLockPathsReal(lockPath)

    const { event, nextText } = prepareObservationLedgerAppend({
      ledgerAbs,
      workflowKey,
      signal,
      normalizedAt,
      normalizedTarget,
      section,
      host,
      outcome,
    })
    atomicReplacePrivateText(ledgerAbs, nextText, 0o600)
    return event
  })

  const receipt = {
    ok: true,
    schema: ATELIER_INSTRUCTIONS_OBSERVATION_RECEIPT_SCHEMA,
    observation: {
      id: recordedEvent.id,
      workflowKey,
      version: recordedEvent.version,
      signal,
      target: normalizedTarget,
      section,
      host,
      outcome,
      observedAt: recordedEvent.at,
    },
    storage: OBSERVATION_LEDGER_REL,
    authority: { telemetry: false, egress: false, promptCapture: false },
  }
  const contractErrors = validateInstructionStewardDocument(receipt, '#/$defs/observationReceipt')
  if (contractErrors.length > 0) {
    throw new Error(`generated observation receipt violates contract: ${contractErrors.join('; ')}`)
  }
  return receipt
}

function readAndValidateBaselineReadOnly(inputRoot, expectedWorkspaceDigest) {
  const leaf = readPrivateLeafReadOnly(inputRoot, BASELINE_FILE_REL.split('/'), { maxBytes: MAX_BASELINE_BYTES })
  if (!leaf.exists) return { exists: false, root: leaf.root, baseline: null, baselineDigest: null }
  let baseline
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(leaf.bytes)
    baseline = parseJsonStrictNoDuplicateKeys(text)
  } catch {
    throw new Error('stored instruction baseline is corrupt JSON or invalid UTF-8')
  }
  const errors = validateInstructionStewardDocument(baseline, '#/$defs/baselineDocument')
  if (errors.length > 0) {
    throw new Error(`stored instruction baseline violates contract: ${errors.slice(0, 3).join('; ')}`)
  }
  const workspaceDigest = expectedWorkspaceDigest ?? digest(leaf.root)
  if (baseline.workspaceDigest !== workspaceDigest) {
    return {
      exists: true,
      workspaceMismatch: true,
      root: leaf.root,
      baseline,
      baselineDigest: objectDigest(baseline),
    }
  }
  return {
    exists: true,
    workspaceMismatch: false,
    root: leaf.root,
    baseline,
    baselineDigest: objectDigest(baseline),
  }
}

function emptySignalCounts() {
  return Object.fromEntries(INSTRUCTION_OBSERVATION_SIGNALS.map((signal) => [signal, 0]))
}

function latestIsoTimestamp(events) {
  let best = events[0].at
  let bestMs = Date.parse(best)
  for (let i = 1; i < events.length; i += 1) {
    const ms = Date.parse(events[i].at)
    if (ms > bestMs || (ms === bestMs && events[i].at > best)) {
      best = events[i].at
      bestMs = ms
    }
  }
  return best
}

function evaluateWorkflowGroup(workflowKey, target, section, groupEvents, meta) {
  const counts = emptySignalCounts()
  const daysBySignal = Object.fromEntries(INSTRUCTION_OBSERVATION_SIGNALS.map((signal) => [signal, new Set()]))
  const driftHosts = new Set()
  const hostsSet = new Set()

  for (const event of groupEvents) {
    const { signal, host } = event.payload
    counts[signal] += 1
    daysBySignal[signal].add(event.at.slice(0, 10))
    if (host) hostsSet.add(host)
    if (signal === 'host-drift' && host) driftHosts.add(host)
  }

  const unionDays = (...signals) => {
    const days = new Set()
    for (const sig of signals) {
      for (const day of daysBySignal[sig]) days.add(day)
    }
    return days.size
  }

  const eligible = []

  // 1. reconcile
  const contradictoryDays = daysBySignal['contradictory-guidance'].size
  const hostDriftDays = daysBySignal['host-drift'].size
  const crossReconcile = counts['contradictory-guidance'] >= 1
    && counts['host-drift'] >= 1
    && unionDays('contradictory-guidance', 'host-drift') >= 2
  const reconcileSources = []
  if (contradictoryDays >= 2) reconcileSources.push('contradictory-guidance')
  if (hostDriftDays >= 2 && driftHosts.size >= 2) reconcileSources.push('host-drift')
  if (crossReconcile) {
    reconcileSources.push('contradictory-guidance', 'host-drift')
  }
  if (reconcileSources.length > 0) {
    eligible.push({ kind: 'reconcile', qualifyingDays: unionDays(...reconcileSources) })
  }

  // 2. improve
  if (target !== null) {
    const corrDays = daysBySignal['repeated-correction'].size
    const improveBundleSignals = section !== null
      ? ['repeated-correction', 'stale-guidance', 'rule-ignored', 'tool-adoption-miss', 'missing-guidance']
      : ['repeated-correction', 'stale-guidance', 'rule-ignored', 'tool-adoption-miss']
    const bundleDays = unionDays(...improveBundleSignals)
    if (corrDays >= 2 || bundleDays >= 3) {
      const qDays = corrDays >= 2 && bundleDays >= 3 ? bundleDays : corrDays >= 2 ? corrDays : bundleDays
      eligible.push({ kind: 'improve', qualifyingDays: qDays })
    }
  }

  // 3. create
  if (section === null) {
    const createSignals = target !== null
      ? ['missing-guidance']
      : ['missing-guidance', 'repeated-correction', 'stale-guidance', 'rule-ignored', 'tool-adoption-miss']
    const createDays = unionDays(...createSignals)
    if (createDays >= 3) {
      eligible.push({ kind: 'create', qualifyingDays: createDays })
    }
  }

  const primary = eligible[0] ?? { kind: 'observe', qualifyingDays: 0 }
  return {
    scope: 'workflow',
    workflowKey,
    workflows: [workflowKey],
    kind: primary.kind,
    status: eligible.length > 0 ? 'eligible' : 'insufficient-evidence',
    alsoEligible: eligible.slice(1).map((item) => item.kind),
    target,
    aliases: [...meta.aliases].sort(stableCompare),
    section,
    targetPresent: meta.targetPresent,
    sectionPresent: meta.sectionPresent,
    hosts: [...hostsSet].sort(stableCompare),
    evidenceCount: groupEvents.length,
    qualifyingDays: primary.qualifyingDays,
    signals: counts,
    lastObservedAt: latestIsoTimestamp(groupEvents),
  }
}

function evaluateSectionRetireGroup(target, section, groupEvents, meta) {
  const counts = emptySignalCounts()
  const supersededDays = new Set()
  const unusedDays = new Set()
  const hostsSet = new Set()
  const workflowsSet = new Set()
  let hasSuccessfulFollow = false

  for (const event of groupEvents) {
    const { signal, host } = event.payload
    counts[signal] += 1
    workflowsSet.add(event.aggregateId)
    if (host) hostsSet.add(host)
    if (signal === 'successful-follow') hasSuccessfulFollow = true
    if (signal === 'superseded-section') supersededDays.add(event.at.slice(0, 10))
    if (signal === 'unused-section') unusedDays.add(event.at.slice(0, 10))
  }

  if (hasSuccessfulFollow) return null
  const bySuperseded = supersededDays.size >= 2
  const byUnused = unusedDays.size >= 3
  if (!bySuperseded && !byUnused) return null

  const qualifyingSet = new Set([
    ...(bySuperseded ? supersededDays : []),
    ...(byUnused ? unusedDays : []),
  ])

  return {
    scope: 'section',
    workflowKey: null,
    workflows: [...workflowsSet].sort(stableCompare),
    kind: 'retire',
    status: 'eligible',
    alsoEligible: [],
    target,
    aliases: [...meta.aliases].sort(stableCompare),
    section,
    targetPresent: meta.targetPresent,
    sectionPresent: meta.sectionPresent,
    hosts: [...hostsSet].sort(stableCompare),
    evidenceCount: groupEvents.length,
    qualifyingDays: qualifyingSet.size,
    signals: counts,
    lastObservedAt: latestIsoTimestamp(groupEvents),
  }
}

/**
 * Aggregate local instruction observations into evidence-thresholded candidates
 * using per-target since-baseline cutoffs, cross-workflow retirement veto, and
 * distinct-UTC-day anti-burst rules. Read-only; never creates `.atelier-local/`.
 */
export function buildInstructionCandidates({
  workspaceRoot = process.cwd(),
  includeInsufficient = false,
  allHistory = false,
  clock = () => new Date().toISOString(),
} = {}) {
  const ledgerLeaf = readPrivateLeafReadOnly(workspaceRoot, OBSERVATION_LEDGER_REL.split('/'), { maxBytes: MAX_LEDGER_BYTES })
  const root = ledgerLeaf.root
  const currentWorkspaceDigest = digest(root)
  const baselineRead = allHistory
    ? { exists: false, workspaceMismatch: false, root, baseline: null, baselineDigest: null }
    : readAndValidateBaselineReadOnly(root, currentWorkspaceDigest)
  if (baselineRead.exists && baselineRead.workspaceMismatch && !allHistory) {
    throw Object.assign(
      new Error('recorded baseline belongs to a different workspace path; pass --all-history or refresh baseline'),
      { code: 'baseline-workspace-mismatch' },
    )
  }

  const cutoffs = {}
  const baselineAliasMap = new Map()
  if (!allHistory && baselineRead.exists && !baselineRead.workspaceMismatch) {
    for (const file of [...baselineRead.baseline.files].sort((a, b) => stableCompare(a.canonicalTarget, b.canonicalTarget))) {
      cutoffs[file.canonicalTarget] = file.recordedAt
    }
    for (const alias of baselineRead.baseline.aliases) {
      baselineAliasMap.set(alias.alias, alias.canonicalTarget)
    }
  }
  const window = {
    mode: !allHistory && baselineRead.exists && !baselineRead.workspaceMismatch ? 'since-baseline' : 'all',
    cutoffs,
  }

  const makeEmptyReport = () => ({
    schema: ATELIER_INSTRUCTIONS_CANDIDATES_SCHEMA,
    generatedAt: normalizeIsoUtc(clock(), 'candidate report clock'),
    ok: true,
    window,
    candidates: [],
    observationCount: 0,
    includedObservationCount: 0,
    diagnostics: [],
    authority: {
      telemetry: false,
      egress: false,
      promptCapture: false,
      sourceMutation: false,
      runtimeMutation: false,
      applyEndpoint: null,
    },
  })

  if (!ledgerLeaf.exists) {
    const report = makeEmptyReport()
    const errs = validateInstructionStewardDocument(report, '#/$defs/candidateReport')
    if (errs.length) throw new Error(`generated candidate report violates contract: ${errs.join('; ')}`)
    return report
  }

  const parsed = parseAndValidateObservationLedger(ledgerLeaf.bytes)
  if (!parsed.ok) {
    const preview = parsed.diagnostics.slice(0, 10).map((d) => `${d.code}@${d.line}`).join(', ')
    const extra = parsed.diagnostics.length > 10 ? `, ... (+${parsed.diagnostics.length - 10} more)` : ''
    throw Object.assign(
      new Error(`observation ledger validation failed (${preview}${extra})`),
      {
        code: 'observation-ledger-invalid',
        failureReport: {
          ok: false,
          error: 'observation-ledger-invalid',
          candidates: [],
          diagnostics: parsed.diagnostics,
        },
      },
    )
  }

  const realRoot = fs.realpathSync(root)
  const targetResolutionCache = new Map()
  const unitSetCache = new Map()
  const resolveTargetAtRead = (rawTarget) => {
    if (rawTarget === null) return { resolvedTarget: null, cutoffTarget: null, targetPresent: null, sectionSet: null }
    if (targetResolutionCache.has(rawTarget)) return targetResolutionCache.get(rawTarget)
    const res = resolveInstructionPath(realRoot, root, rawTarget)
    let entry
    if (res.exists && !res.error) {
      let sectionSet = unitSetCache.get(res.canonicalTarget)
      if (!sectionSet) {
        const parsedTooling = parseToolingBlock(res.buffer)
        const parsedUnits = parseGovernedUnits(res.buffer, { toolingParsed: parsedTooling })
        sectionSet = new Set(parsedUnits.units.filter((u) => u.kind === 'section').map((u) => u.id))
        unitSetCache.set(res.canonicalTarget, sectionSet)
      }
      entry = { resolvedTarget: res.canonicalTarget, cutoffTarget: res.canonicalTarget, targetPresent: true, sectionSet }
    } else {
      const priorCanonical = baselineAliasMap.get(rawTarget) ?? rawTarget
      entry = { resolvedTarget: rawTarget, cutoffTarget: priorCanonical, targetPresent: false, sectionSet: null }
    }
    targetResolutionCache.set(rawTarget, entry)
    return entry
  }

  const retained = []
  for (const event of parsed.events) {
    const resolved = resolveTargetAtRead(event.payload.target)
    if (window.mode === 'since-baseline' && resolved.cutoffTarget !== null && Object.hasOwn(cutoffs, resolved.cutoffTarget)) {
      if (Date.parse(event.at) <= Date.parse(cutoffs[resolved.cutoffTarget])) continue
    }
    retained.push({ event, resolved })
  }

  const metaForGroup = (resolvedTarget, section, items) => {
    const aliases = new Set()
    let targetPresent = null
    let sectionPresent = null
    for (const item of items) {
      if (item.event.payload.target !== null) aliases.add(item.event.payload.target)
      if (item.resolved.resolvedTarget !== null) {
        targetPresent = item.resolved.targetPresent
        if (section !== null) {
          sectionPresent = item.resolved.targetPresent ? item.resolved.sectionSet.has(section) : false
        }
      }
    }
    return { aliases, targetPresent, sectionPresent }
  }

  const sectionGroups = new Map()
  const workflowGroups = new Map()
  for (const item of retained) {
    const { event, resolved } = item
    const targetKey = resolved.resolvedTarget ?? null
    const sectionKey = event.payload.section ?? null
    if (sectionKey !== null && targetKey !== null) {
      const sKey = JSON.stringify([targetKey, sectionKey])
      const sList = sectionGroups.get(sKey) ?? []
      sList.push(item)
      sectionGroups.set(sKey, sList)
    }
    const wKey = JSON.stringify([event.aggregateId, targetKey, sectionKey])
    const wList = workflowGroups.get(wKey) ?? []
    wList.push(item)
    workflowGroups.set(wKey, wList)
  }

  const candidates = []
  for (const [key, items] of [...sectionGroups.entries()].sort(([a], [b]) => stableCompare(a, b))) {
    const [target, section] = JSON.parse(key)
    const meta = metaForGroup(target, section, items)
    const retireCandidate = evaluateSectionRetireGroup(target, section, items.map((i) => i.event), meta)
    if (retireCandidate) candidates.push(retireCandidate)
  }

  for (const [key, items] of [...workflowGroups.entries()].sort(([a], [b]) => stableCompare(a, b))) {
    const [workflowKey, target, section] = JSON.parse(key)
    const meta = metaForGroup(target, section, items)
    const candidate = evaluateWorkflowGroup(workflowKey, target, section, items.map((i) => i.event), meta)
    if (candidate.status === 'eligible' || includeInsufficient) {
      candidates.push(candidate)
    }
  }

  candidates.sort((left, right) => stableCompare(
    `${left.scope}:${left.workflowKey ?? ''}:${left.target ?? ''}:${left.section ?? ''}:${left.kind}`,
    `${right.scope}:${right.workflowKey ?? ''}:${right.target ?? ''}:${right.section ?? ''}:${right.kind}`,
  ))

  const report = {
    schema: ATELIER_INSTRUCTIONS_CANDIDATES_SCHEMA,
    generatedAt: normalizeIsoUtc(clock(), 'candidate report clock'),
    ok: true,
    window,
    candidates,
    observationCount: parsed.events.length,
    includedObservationCount: retained.length,
    diagnostics: [],
    authority: {
      telemetry: false,
      egress: false,
      promptCapture: false,
      sourceMutation: false,
      runtimeMutation: false,
      applyEndpoint: null,
    },
  }
  const validation = validateInstructionStewardDocument(report, '#/$defs/candidateReport')
  if (validation.length > 0) {
    throw new Error(`generated candidate report violates contract: ${validation.join('; ')}`)
  }
  return report
}

function isRecognizedToolingBody(parsed, revLedger) {
  if (parsed.state === 'absent') return true
  if (parsed.state === 'malformed' || parsed.state === 'older-cli' || parsed.state === 'drifted') return false
  if (!parsed.marker || !Object.hasOwn(revLedger, parsed.marker.rev)) return false
  return parsed.bodyHash === revLedger[parsed.marker.rev]
}

function computeExpectedInsertPrefix(buffer, parsed) {
  const eolBytes = Buffer.from(parsed.eol || '\n', 'utf8')
  if (parsed.lines.length === 0) return buffer
  const last = parsed.lines.at(-1)
  if (last.eol === '') return Buffer.concat([buffer, eolBytes, eolBytes])
  if (last.text === '') return buffer
  return Buffer.concat([buffer, eolBytes])
}

function isToolingAtEof(parsed) {
  if (!parsed || parsed.state === 'absent' || parsed.state === 'malformed' || parsed.endIdx === null) return false
  for (let i = parsed.endIdx + 1; i < parsed.lines.length; i += 1) {
    if (parsed.lines[i].text !== '') return false
  }
  return true
}

function computeFileBaselineSnapshot(item, { recordedAt, revLedger }) {
  const buf = item.buffer
  const parsed = item.parsed
  const unitScan = parseGovernedUnits(buf, { toolingParsed: parsed })
  const recognized = isRecognizedToolingBody(parsed, revLedger)
  const hasTooling = parsed.state !== 'absent' && parsed.state !== 'malformed'

  let surroundingPartsDigest = null
  let eofTrimmedUserDigest = null
  let livePrefixDigest = null
  let liveCleanEofAfterBlock = false
  if (recognized) {
    if (hasTooling) {
      surroundingPartsDigest = objectDigest({
        hasBom: parsed.hasBom,
        prefixDigest: digest(buf.subarray(0, parsed.startLine.startByte)),
        suffixDigest: digest(buf.subarray(parsed.endLine.contentEndByte)),
      })
      eofTrimmedUserDigest = digest(computeRemovedBytes(buf, parsed))
      livePrefixDigest = digest(buf.subarray(0, parsed.startLine.startByte))
      liveCleanEofAfterBlock = parsed.endIdx === parsed.lines.length - 1
        && parsed.endLine.eol === (parsed.eol || '\n')
    } else {
      eofTrimmedUserDigest = digest(computeExpectedInsertPrefix(buf, parsed))
    }
  }

  return {
    unitScan,
    liveMeta: { livePrefixDigest, liveCleanEofAfterBlock },
    snapshot: {
      canonicalTarget: item.canonicalTarget,
      recordedAt,
      fileDigest: digest(buf),
      bytes: buf.length,
      toolingState: parsed.state,
      toolingRev: parsed.marker?.rev ?? null,
      toolingBodySha256: parsed.bodyHash ?? null,
      toolingAtEof: recognized && hasTooling ? isToolingAtEof(parsed) : false,
      surroundingPartsDigest,
      eofTrimmedUserDigest,
      units: unitScan.units
        .map(({ kind, id, bodyDigest, bytes }) => ({ kind, id, bodyDigest, bytes }))
        .sort((a, b) => stableCompare(a.id, b.id)),
    },
  }
}

function isToolingOnlyChange(baseFile, liveSnap, liveMeta, revLedger) {
  if (!baseFile || !liveSnap) return false
  if (baseFile.fileDigest === liveSnap.fileDigest) return false
  const baseRecognized = baseFile.toolingState === 'absent'
    || (baseFile.toolingRev !== null
      && ['current', 'stale', 'marker-repair'].includes(baseFile.toolingState)
      && Object.hasOwn(revLedger, baseFile.toolingRev)
      && baseFile.toolingBodySha256 === revLedger[baseFile.toolingRev])
  const liveRecognized = liveSnap.toolingState === 'absent'
    || (liveSnap.toolingRev !== null
      && ['current', 'stale', 'marker-repair'].includes(liveSnap.toolingState)
      && Object.hasOwn(revLedger, liveSnap.toolingRev)
      && liveSnap.toolingBodySha256 === revLedger[liveSnap.toolingRev])
  if (!baseRecognized || !liveRecognized) return false

  const baseHasTooling = baseFile.toolingState !== 'absent'
  const liveHasTooling = liveSnap.toolingState !== 'absent'
  if (!baseHasTooling && !liveHasTooling) return false

  const metaChanged = baseFile.toolingState !== liveSnap.toolingState
    || baseFile.toolingRev !== liveSnap.toolingRev
    || baseFile.toolingBodySha256 !== liveSnap.toolingBodySha256
  if (!metaChanged) return false

  if (baseHasTooling && liveHasTooling) {
    return baseFile.surroundingPartsDigest !== null
      && baseFile.surroundingPartsDigest === liveSnap.surroundingPartsDigest
  }
  if (!baseHasTooling && liveHasTooling) {
    return liveSnap.toolingAtEof === true
      && liveMeta?.liveCleanEofAfterBlock === true
      && baseFile.eofTrimmedUserDigest !== null
      && baseFile.eofTrimmedUserDigest === liveMeta.livePrefixDigest
  }
  return baseFile.toolingAtEof === true
    && baseFile.eofTrimmedUserDigest !== null
    && baseFile.eofTrimmedUserDigest === liveSnap.fileDigest
}

function clampText(text, max = 512) {
  if (typeof text !== 'string' || text.length <= max) return text
  return `${text.slice(0, max - 3)}...`
}

function diffUnits(baseUnits = [], liveUnits = []) {
  const baseMap = new Map(baseUnits.map((u) => [u.id, u]))
  const liveMap = new Map(liveUnits.map((u) => [u.id, u]))
  const added = []
  const removed = []
  const modified = []
  const unchanged = []
  const allIds = [...new Set([...baseMap.keys(), ...liveMap.keys()])].sort(stableCompare)
  for (const id of allIds) {
    const b = baseMap.get(id)
    const l = liveMap.get(id)
    if (!b) added.push(id)
    else if (!l) removed.push(id)
    else if (b.kind !== l.kind || b.bodyDigest !== l.bodyDigest) modified.push(id)
    else unchanged.push(id)
  }
  return { added, removed, modified, unchanged }
}

function readGitHeadInfo(root) {
  const topRes = gitSpawn(root, ['rev-parse', '--is-inside-work-tree'])
  if (topRes.status !== 0 || topRes.stdout.trim() !== 'true') {
    return { isGit: false, gitHead: null }
  }
  const headRes = gitSpawn(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (headRes.status === 0) {
    const oid = headRes.stdout.trim().toLowerCase()
    if (!GIT_OID_PATTERN.test(oid)) {
      throw new Error('unexpected git HEAD object identifier format')
    }
    return { isGit: true, gitHead: oid }
  }
  // Distinguish an unborn branch (HEAD -> refs/heads/... with no ref entry yet)
  // from a corrupted ref pointing at a nonexistent commit object.
  const sym = gitSpawn(root, ['symbolic-ref', '--quiet', 'HEAD'])
  const symRef = sym.status === 0 ? sym.stdout.trim() : ''
  if (symRef.startsWith('refs/')) {
    const refExists = gitSpawn(root, ['show-ref', '--verify', '--quiet', symRef])
    if (refExists.status === 1 && !refExists.stderr) {
      return { isGit: true, gitHead: null }
    }
  }
  throw new Error('unable to inspect git HEAD commit state')
}

function reportAuthority() {
  return {
    telemetry: false,
    egress: false,
    promptCapture: false,
    sourceMutation: false,
    runtimeMutation: false,
    applyEndpoint: null,
  }
}

function buildBaselineInspectionInternal({
  workspaceRoot: inputRoot = process.cwd(),
  targets: explicitTargets = [],
  replace = false,
  currentRev = CURRENT_TOOLING_REV,
  revLedger = TOOLING_REV_LEDGER,
  clock = () => new Date().toISOString(),
} = {}) {
  const now = normalizeIsoUtc(clock(), 'baseline status clock')
  const baselineLeaf = readPrivateLeafReadOnly(inputRoot, BASELINE_FILE_REL.split('/'), {
    maxBytes: MAX_BASELINE_BYTES,
    streamHashOnOversize: replace,
  })
  const root = baselineLeaf.root
  const currentWorkspaceDigest = digest(root)
  const dedupedExplicitInput = Array.isArray(explicitTargets) && explicitTargets.length > 0
    ? dedupeExplicitInstructionTargets(explicitTargets)
    : []
  const reportedExplicitTargets = [...new Set(dedupedExplicitInput.map((t) => sanitizeDiagnosticTarget(t)))].sort(stableCompare)

  const warnings = []
  const errors = []
  let baseline = null
  let previousBaselineDigest = null
  let replacingInvalidBaseline = false
  let replacingMismatchedBaseline = false

  if (baselineLeaf.exists) {
    if (baselineLeaf.oversized) {
      previousBaselineDigest = baselineLeaf.oversizedDigest
      baseline = null
      replacingInvalidBaseline = true
      warnings.push({
        code: 'replacing-corrupt-baseline',
        file: null,
        message: 'stored instruction baseline exceeds byte ceiling and will be replaced on --replace confirmation',
      })
    } else {
      let parsedJson = null
      let parseErr = null
      try {
        parsedJson = parseJsonStrictNoDuplicateKeys(new TextDecoder('utf-8', { fatal: true }).decode(baselineLeaf.bytes))
      } catch {
        parseErr = 'stored instruction baseline is corrupt JSON or invalid UTF-8'
      }
      if (!parseErr) {
        const docErrors = validateInstructionStewardDocument(parsedJson, '#/$defs/baselineDocument')
        if (docErrors.length > 0) {
          parseErr = `stored instruction baseline violates contract: ${docErrors.slice(0, 3).join('; ')}`
        }
      }
      if (parseErr) {
        if (!replace) throw new Error(parseErr)
        previousBaselineDigest = digest(baselineLeaf.bytes)
        baseline = null
        replacingInvalidBaseline = true
        warnings.push({
          code: 'replacing-corrupt-baseline',
          file: null,
          message: 'stored instruction baseline is corrupt and will be replaced on --replace confirmation',
        })
      } else {
        baseline = parsedJson
        previousBaselineDigest = digest(baselineLeaf.bytes)
        if (baseline.workspaceDigest !== currentWorkspaceDigest) {
          if (!replace) {
            const report = {
              schema: ATELIER_INSTRUCTIONS_BASELINE_STATUS_SCHEMA,
              generatedAt: now,
              ok: false,
              status: 'workspace-mismatch',
              baselinePresent: true,
              needsReview: true,
              mode: 'merge',
              scope: reportedExplicitTargets.length > 0 ? 'explicit' : 'root',
              explicitTargets: reportedExplicitTargets,
              recordedAt: baseline.recordedAt,
              gitHead: baseline.gitHead,
              reviewDigest: null,
              summary: {
                files: 0,
                unchanged: 0,
                toolingOnlyChanged: 0,
                changed: 0,
                added: 0,
                removed: 0,
                malformed: 0,
                aliasRetargeted: 0,
                aliasAdded: 0,
                aliasRemoved: 0,
                aliasInvalid: 0,
              },
              aliases: [],
              files: [],
              removedFromBaseline: { aliases: [], files: [] },
              warnings: [],
              errors: [
                {
                  code: 'baseline-workspace-mismatch',
                  file: null,
                  message: 'recorded baseline belongs to a different workspace path; run baseline status --replace and baseline record --replace --confirm REVIEW_DIGEST',
                },
              ],
              authority: reportAuthority(),
            }
            return { report, nextBaseline: null, root, baseline, previousBaselineDigest }
          }
          replacingMismatchedBaseline = true
          warnings.push({
            code: 'replacing-mismatched-baseline',
            file: null,
            message: 'replacing baseline recorded for a different workspace path',
          })
        }
      }
    }
  }

  const hasExplicitInput = dedupedExplicitInput.length > 0
  const effectiveMode = replace || !baseline ? 'replace' : 'merge'
  const effectiveScope = hasExplicitInput
    ? 'explicit'
    : (!replace && baseline?.scope === 'explicit' ? 'explicit' : 'root')
  const selectedExplicitTargets = hasExplicitInput
    ? [...dedupedExplicitInput].sort(stableCompare)
    : effectiveScope === 'explicit'
      ? [...baseline.explicitTargets].sort(stableCompare)
      : []
  const selectedReportedExplicitTargets = [...new Set(selectedExplicitTargets.map((t) => sanitizeDiagnosticTarget(t)))].sort(stableCompare)
  const extraAliases = !hasExplicitInput && effectiveScope === 'root' && effectiveMode === 'merge' && baseline
    ? baseline.aliases.filter((a) => a.alias.includes('/')).map((a) => a.alias)
    : []

  const resolved = resolveInstructionTargets(root, {
    explicitTargets: selectedExplicitTargets,
    extraAliases,
    currentRev,
    revLedger,
    includeImportStubs: true,
  })

  const baseFileMap = new Map((baseline?.files ?? []).map((f) => [f.canonicalTarget, f]))
  const baseAliasMap = new Map((baseline?.aliases ?? []).map((a) => [a.alias, a]))
  const inScopeBaselineFileSet = new Set()
  const inScopeBaselineAliasSet = new Set()
  if (baseline) {
    if (effectiveScope === 'root' || effectiveMode === 'replace') {
      for (const f of baseline.files) inScopeBaselineFileSet.add(f.canonicalTarget)
      for (const a of baseline.aliases) inScopeBaselineAliasSet.add(a.alias)
    } else {
      const missingSet = new Set(resolved.missingTargets.map((m) => m.alias.replace(/^(?:\.\/)+/, '')))
      for (const alias of selectedExplicitTargets) {
        const norm = sanitizeDiagnosticTarget(alias)
        if (norm === '<invalid-target>') continue
        const baseAlias = baseAliasMap.get(norm)
        if (baseAlias) {
          inScopeBaselineAliasSet.add(baseAlias.alias)
          const hasOtherAlias = baseline.aliases.some(
            (other) => other.alias !== baseAlias.alias && other.canonicalTarget === baseAlias.canonicalTarget,
          )
          if (norm === baseAlias.canonicalTarget || (!hasOtherAlias && missingSet.has(norm))) {
            inScopeBaselineFileSet.add(baseAlias.canonicalTarget)
          }
        }
        if (baseFileMap.has(norm)) inScopeBaselineFileSet.add(norm)
      }
    }
  }

  const aliasStatuses = []
  const liveAliasSnapshots = []
  const seenInvalidAliases = new Set()
  const liveCanonicalTargetSet = new Set(resolved.targets.map((t) => t.canonicalTarget))

  for (const invalid of resolved.invalidTargets) {
    const safeAlias = sanitizeDiagnosticTarget(invalid.alias)
    const prevAlias = baseAliasMap.get(safeAlias)
    errors.push({ code: 'invalid-instruction-target', file: safeAlias, message: invalid.error })
    if (!seenInvalidAliases.has(safeAlias)) {
      seenInvalidAliases.add(safeAlias)
      aliasStatuses.push({
        alias: safeAlias,
        canonicalTarget: null,
        previousCanonicalTarget: prevAlias?.canonicalTarget ?? null,
        isSymlink: false,
        status: 'invalid',
        reason: invalid.error,
      })
    }
  }

  for (const missing of resolved.missingTargets) {
    const norm = missing.alias.replace(/^(?:\.\/)+/, '')
    const prevAlias = baseAliasMap.get(norm)
    if (prevAlias) {
      aliasStatuses.push({
        alias: prevAlias.alias,
        canonicalTarget: null,
        previousCanonicalTarget: prevAlias.canonicalTarget,
        isSymlink: prevAlias.isSymlink,
        status: 'removed',
        reason: 'previously baselined instruction path no longer exists on disk',
      })
    } else {
      errors.push({
        code: 'missing-instruction-target',
        file: missing.alias,
        message: `instruction target ${missing.alias} does not exist`,
      })
      aliasStatuses.push({
        alias: missing.alias,
        canonicalTarget: null,
        previousCanonicalTarget: null,
        isSymlink: false,
        status: 'invalid',
        reason: 'target instruction file does not exist',
      })
    }
  }

  for (const liveAlias of resolved.aliases) {
    liveAliasSnapshots.push(liveAlias)
    const prevAlias = baseAliasMap.get(liveAlias.alias)
    if (!baseline) {
      aliasStatuses.push({
        alias: liveAlias.alias,
        canonicalTarget: liveAlias.canonicalTarget,
        previousCanonicalTarget: null,
        isSymlink: liveAlias.isSymlink,
        status: 'added',
        reason: null,
      })
    } else if (!prevAlias) {
      aliasStatuses.push({
        alias: liveAlias.alias,
        canonicalTarget: liveAlias.canonicalTarget,
        previousCanonicalTarget: null,
        isSymlink: liveAlias.isSymlink,
        status: 'added',
        reason: null,
      })
    } else if (prevAlias.canonicalTarget !== liveAlias.canonicalTarget || prevAlias.isSymlink !== liveAlias.isSymlink) {
      aliasStatuses.push({
        alias: liveAlias.alias,
        canonicalTarget: liveAlias.canonicalTarget,
        previousCanonicalTarget: prevAlias.canonicalTarget,
        isSymlink: liveAlias.isSymlink,
        status: 'retargeted',
        reason: `alias target changed (${prevAlias.canonicalTarget} -> ${liveAlias.canonicalTarget})`,
      })
    } else {
      aliasStatuses.push({
        alias: liveAlias.alias,
        canonicalTarget: liveAlias.canonicalTarget,
        previousCanonicalTarget: prevAlias.canonicalTarget,
        isSymlink: liveAlias.isSymlink,
        status: 'unchanged',
        reason: null,
      })
    }
  }

  const seenAliasNames = new Set(aliasStatuses.map((a) => a.alias))
  const removedAliasesList = []
  for (const aliasName of [...inScopeBaselineAliasSet].sort(stableCompare)) {
    const prevAlias = baseAliasMap.get(aliasName)
    if (seenAliasNames.has(aliasName)) continue
    removedAliasesList.push(aliasName)
    aliasStatuses.push({
      alias: aliasName,
      canonicalTarget: null,
      previousCanonicalTarget: prevAlias.canonicalTarget,
      isSymlink: prevAlias.isSymlink,
      status: 'removed',
      reason: effectiveMode === 'replace' && effectiveScope === 'explicit'
        ? 'alias removed from explicit baseline scope'
        : 'previously baselined instruction alias no longer exists',
    })
  }
  for (const a of aliasStatuses) {
    if (a.status === 'removed' && !removedAliasesList.includes(a.alias)) {
      removedAliasesList.push(a.alias)
    }
  }
  removedAliasesList.sort(stableCompare)
  aliasStatuses.sort((a, b) => stableCompare(a.alias, b.alias))

  const fileStatuses = []
  const liveSnapshotsByTarget = new Map()
  const liveMetaByTarget = new Map()
  const removedFilesList = []

  for (const item of resolved.targets) {
    if (item.parsed.state === 'malformed') {
      const safeReason = clampText(item.parsed.reason)
      errors.push({ code: 'malformed-tooling-markers', file: item.canonicalTarget, message: safeReason })
      const baseFile = baseFileMap.get(item.canonicalTarget) ?? null
      fileStatuses.push({
        canonicalTarget: item.canonicalTarget,
        status: 'malformed',
        recordedAt: baseFile?.recordedAt ?? null,
        fileDigest: digest(item.buffer),
        previousFileDigest: baseFile?.fileDigest ?? null,
        bytes: item.buffer.length,
        byteDelta: baseFile ? item.buffer.length - baseFile.bytes : null,
        toolingState: null,
        toolingRev: null,
        unitChanges: null,
        reason: safeReason,
      })
      continue
    }

    const { unitScan, liveMeta, snapshot } = computeFileBaselineSnapshot(item, { recordedAt: now, revLedger })
    if (!unitScan.ok) {
      const firstErr = unitScan.errors[0]
      const safeReason = clampText(firstErr.message)
      errors.push({ code: firstErr.code, file: item.canonicalTarget, message: safeReason })
      const baseFile = baseFileMap.get(item.canonicalTarget) ?? null
      fileStatuses.push({
        canonicalTarget: item.canonicalTarget,
        status: 'malformed',
        recordedAt: baseFile?.recordedAt ?? null,
        fileDigest: snapshot.fileDigest,
        previousFileDigest: baseFile?.fileDigest ?? null,
        bytes: snapshot.bytes,
        byteDelta: baseFile ? snapshot.bytes - baseFile.bytes : null,
        toolingState: snapshot.toolingState,
        toolingRev: snapshot.toolingRev,
        unitChanges: null,
        reason: safeReason,
      })
      continue
    }

    for (const uWarn of unitScan.warnings) {
      warnings.push({ code: uWarn.code, file: item.canonicalTarget, message: uWarn.message })
    }

    liveSnapshotsByTarget.set(item.canonicalTarget, snapshot)
    liveMetaByTarget.set(item.canonicalTarget, liveMeta)
    const baseFile = baseFileMap.get(item.canonicalTarget) ?? null
    if (!baseline || !baseFile) {
      fileStatuses.push({
        canonicalTarget: item.canonicalTarget,
        status: 'added',
        recordedAt: null,
        fileDigest: snapshot.fileDigest,
        previousFileDigest: null,
        bytes: snapshot.bytes,
        byteDelta: null,
        toolingState: snapshot.toolingState,
        toolingRev: snapshot.toolingRev,
        unitChanges: null,
        reason: null,
      })
      continue
    }

    if (snapshot.fileDigest === baseFile.fileDigest) {
      fileStatuses.push({
        canonicalTarget: item.canonicalTarget,
        status: 'unchanged',
        recordedAt: baseFile.recordedAt,
        fileDigest: snapshot.fileDigest,
        previousFileDigest: baseFile.fileDigest,
        bytes: snapshot.bytes,
        byteDelta: 0,
        toolingState: snapshot.toolingState,
        toolingRev: snapshot.toolingRev,
        unitChanges: diffUnits(baseFile.units, snapshot.units),
        reason: null,
      })
      continue
    }

    if (isToolingOnlyChange(baseFile, snapshot, liveMeta, revLedger)) {
      fileStatuses.push({
        canonicalTarget: item.canonicalTarget,
        status: 'tooling-only-changed',
        recordedAt: baseFile.recordedAt,
        fileDigest: snapshot.fileDigest,
        previousFileDigest: baseFile.fileDigest,
        bytes: snapshot.bytes,
        byteDelta: snapshot.bytes - baseFile.bytes,
        toolingState: snapshot.toolingState,
        toolingRev: snapshot.toolingRev,
        unitChanges: diffUnits(baseFile.units, snapshot.units),
        reason: 'only the recognized Atelier tooling block changed',
      })
      continue
    }

    fileStatuses.push({
      canonicalTarget: item.canonicalTarget,
      status: 'changed',
      recordedAt: baseFile.recordedAt,
      fileDigest: snapshot.fileDigest,
      previousFileDigest: baseFile.fileDigest,
      bytes: snapshot.bytes,
      byteDelta: snapshot.bytes - baseFile.bytes,
      toolingState: snapshot.toolingState,
      toolingRev: snapshot.toolingRev,
      unitChanges: diffUnits(baseFile.units, snapshot.units),
      reason: 'instruction content changed since recorded baseline',
    })
  }

  for (const prevCanonical of [...inScopeBaselineFileSet].sort(stableCompare)) {
    if (liveCanonicalTargetSet.has(prevCanonical)) continue
    const baseFile = baseFileMap.get(prevCanonical)
    removedFilesList.push(prevCanonical)
    fileStatuses.push({
      canonicalTarget: prevCanonical,
      status: 'removed',
      recordedAt: baseFile?.recordedAt ?? null,
      fileDigest: null,
      previousFileDigest: baseFile?.fileDigest ?? null,
      bytes: null,
      byteDelta: null,
      toolingState: null,
      toolingRev: null,
      unitChanges: null,
      reason: effectiveMode === 'replace'
        ? 'file dropped from baseline replacement scope'
        : 'previously baselined instruction file no longer exists on disk',
    })
  }

  // In merge mode, reconcile any remaining baseline aliases that still reference
  // a removed file so partial removals cannot leave dangling/stranded aliases.
  if (effectiveMode === 'merge' && baseline && removedFilesList.length > 0) {
    const removedFileSet = new Set(removedFilesList)
    const coveredAliases = new Set(aliasStatuses.map((a) => a.alias))
    const realRoot = fs.realpathSync(root)
    const storedRoot = realPathAsStored(realRoot)
    for (const baseAlias of baseline.aliases) {
      if (!removedFileSet.has(baseAlias.canonicalTarget)) continue
      if (coveredAliases.has(baseAlias.alias)) continue
      coveredAliases.add(baseAlias.alias)
      const checkRes = resolveInstructionPath(realRoot, storedRoot, baseAlias.alias)
      if (checkRes.error) {
        errors.push({ code: 'invalid-instruction-target', file: baseAlias.alias, message: checkRes.error })
        aliasStatuses.push({
          alias: baseAlias.alias,
          canonicalTarget: null,
          previousCanonicalTarget: baseAlias.canonicalTarget,
          isSymlink: baseAlias.isSymlink,
          status: 'invalid',
          reason: checkRes.error,
        })
      } else if (!checkRes.exists || checkRes.missing) {
        removedAliasesList.push(baseAlias.alias)
        aliasStatuses.push({
          alias: baseAlias.alias,
          canonicalTarget: null,
          previousCanonicalTarget: baseAlias.canonicalTarget,
          isSymlink: baseAlias.isSymlink,
          status: 'removed',
          reason: 'previously baselined instruction alias no longer exists',
        })
      } else {
        const msg = `previously baselined alias ${baseAlias.alias} retargeted to ${checkRes.canonicalTarget}; review it together with ${checkRes.canonicalTarget}`
        errors.push({ code: 'alias-retarget-unreviewed', file: baseAlias.alias, message: msg })
        aliasStatuses.push({
          alias: baseAlias.alias,
          canonicalTarget: checkRes.canonicalTarget,
          previousCanonicalTarget: baseAlias.canonicalTarget,
          isSymlink: baseAlias.isSymlink,
          status: 'retargeted',
          reason: msg,
        })
      }
    }
    removedAliasesList.sort(stableCompare)
    aliasStatuses.sort((a, b) => stableCompare(a.alias, b.alias))
  }

  removedFilesList.sort(stableCompare)
  fileStatuses.sort((a, b) => stableCompare(a.canonicalTarget, b.canonicalTarget))

  const countFiles = (st) => fileStatuses.filter((f) => f.status === st).length
  const countAliases = (st) => aliasStatuses.filter((a) => a.status === st).length
  const summary = {
    files: fileStatuses.length,
    unchanged: countFiles('unchanged'),
    toolingOnlyChanged: countFiles('tooling-only-changed'),
    changed: countFiles('changed'),
    added: countFiles('added'),
    removed: countFiles('removed'),
    malformed: countFiles('malformed'),
    aliasRetargeted: countAliases('retargeted'),
    aliasAdded: countAliases('added'),
    aliasRemoved: countAliases('removed'),
    aliasInvalid: countAliases('invalid'),
  }

  const hasFileReview = summary.changed > 0 || summary.added > 0 || summary.removed > 0 || summary.malformed > 0
  const hasAliasReview = summary.aliasRetargeted > 0 || summary.aliasAdded > 0 || summary.aliasRemoved > 0 || summary.aliasInvalid > 0
  const needsReview = !baseline ? replacingInvalidBaseline : (replacingMismatchedBaseline || hasFileReview || hasAliasReview)

  let gitHead = baseline?.gitHead ?? null
  let gitError = null
  try {
    gitHead = readGitHeadInfo(root).gitHead
  } catch (error) {
    gitError = error.message
  }
  if (gitError) {
    errors.push({ code: 'git-head-unreadable', file: null, message: gitError })
  }

  let nextFiles = []
  let nextAliases = []
  let nextScope = effectiveScope
  let nextExplicitTargets = selectedReportedExplicitTargets.filter((t) => t !== '<invalid-target>')
  if (effectiveMode === 'merge' && baseline) {
    const mergedFiles = new Map(baseline.files.map((f) => [f.canonicalTarget, f]))
    for (const rem of removedFilesList) mergedFiles.delete(rem)
    for (const [k, snap] of liveSnapshotsByTarget.entries()) mergedFiles.set(k, snap)
    nextFiles = [...mergedFiles.values()].sort((a, b) => stableCompare(a.canonicalTarget, b.canonicalTarget))

    const mergedAliases = new Map(baseline.aliases.map((a) => [a.alias, a]))
    for (const rem of removedAliasesList) mergedAliases.delete(rem)
    for (const al of liveAliasSnapshots) {
      if (mergedFiles.has(al.canonicalTarget)) mergedAliases.set(al.alias, al)
    }
    nextAliases = [...mergedAliases.values()].sort((a, b) => stableCompare(a.alias, b.alias))

    if (baseline.scope === 'root') {
      nextScope = 'root'
      nextExplicitTargets = []
    } else {
      nextScope = 'explicit'
      nextExplicitTargets = [...new Set([...(baseline.explicitTargets ?? []), ...selectedExplicitTargets])]
        .map((t) => sanitizeDiagnosticTarget(t))
        .filter((t) => t !== '<invalid-target>' && (mergedFiles.has(t) || mergedAliases.has(t)))
        .sort(stableCompare)
    }
  } else {
    nextFiles = [...liveSnapshotsByTarget.values()].sort((a, b) => stableCompare(a.canonicalTarget, b.canonicalTarget))
    nextAliases = [...liveAliasSnapshots].sort((a, b) => stableCompare(a.alias, b.alias))
  }

  let candidateBaseline = null
  if (errors.length === 0 && nextFiles.length === 0 && baseline) {
    warnings.push({
      code: 'baseline-scope-empty',
      file: null,
      message: 'no instruction files remain in baseline scope; run baseline status --replace with another target or remove baseline.json',
    })
  } else if (errors.length === 0 && nextFiles.length > 0) {
    candidateBaseline = {
      schema: ATELIER_INSTRUCTIONS_BASELINE_SCHEMA,
      recordedAt: now,
      workspaceDigest: currentWorkspaceDigest,
      gitHead,
      scope: nextScope,
      explicitTargets: nextExplicitTargets,
      aliases: nextAliases,
      files: nextFiles,
      authority: {
        telemetry: false,
        egress: false,
        promptCapture: false,
        sourceMutation: false,
        runtimeMutation: false,
      },
    }
    const baseErrs = validateInstructionStewardDocument(candidateBaseline, '#/$defs/baselineDocument')
    if (baseErrs.length > 0) {
      errors.push({
        code: 'baseline-contract-invalid',
        file: null,
        message: `proposed baseline violates contract: ${baseErrs.slice(0, 3).join('; ')}`,
      })
      candidateBaseline = null
    } else {
      const serialized = `${JSON.stringify(candidateBaseline, null, 2)}\n`
      if (Buffer.byteLength(serialized, 'utf8') > MAX_BASELINE_BYTES) {
        errors.push({
          code: 'baseline-byte-limit',
          file: null,
          message: `proposed baseline exceeds ${MAX_BASELINE_BYTES} byte hard ceiling`,
        })
        candidateBaseline = null
      }
    }
  }

  const hasErrors = errors.length > 0
  let overallStatus
  if (hasErrors) overallStatus = 'error'
  else if (!baseline && !replacingInvalidBaseline) overallStatus = 'no-baseline'
  else if (needsReview) overallStatus = 'review-recommended'
  else overallStatus = 'clean'

  const canConfirm = !hasErrors && candidateBaseline !== null
  const reviewDigest = canConfirm
    ? objectDigest({
        schema: ATELIER_INSTRUCTIONS_BASELINE_REVIEW_SCHEMA,
        workspaceDigest: currentWorkspaceDigest,
        mode: effectiveMode,
        previousBaselineDigest,
        requestScope: hasExplicitInput ? 'explicit' : effectiveScope,
        requestExplicitTargets: hasExplicitInput ? reportedExplicitTargets : [],
        reviewedTargets: [...liveSnapshotsByTarget.keys()].sort(stableCompare),
        scope: nextScope,
        explicitTargets: nextExplicitTargets,
        removedFromBaseline: { aliases: removedAliasesList, files: removedFilesList },
        aliases: nextAliases,
        files: nextFiles.map(({ recordedAt: _ignoredTs, ...rest }) => rest),
      })
    : null

  const nextBaseline = canConfirm ? candidateBaseline : null

  const report = {
    schema: ATELIER_INSTRUCTIONS_BASELINE_STATUS_SCHEMA,
    generatedAt: now,
    ok: !hasErrors,
    status: overallStatus,
    baselinePresent: Boolean(baseline) || replacingInvalidBaseline,
    needsReview,
    mode: effectiveMode,
    scope: effectiveScope,
    explicitTargets: selectedReportedExplicitTargets,
    recordedAt: baseline?.recordedAt ?? null,
    gitHead,
    reviewDigest,
    summary,
    aliases: aliasStatuses,
    files: fileStatuses,
    removedFromBaseline: {
      aliases: removedAliasesList,
      files: removedFilesList,
    },
    warnings,
    errors,
    authority: reportAuthority(),
  }

  const statusValidation = validateInstructionStewardDocument(report, '#/$defs/baselineStatus')
  if (statusValidation.length > 0) {
    throw new Error(`generated baseline status violates contract: ${statusValidation.join('; ')}`)
  }
  return { report, nextBaseline, root, baseline, previousBaselineDigest }
}

/**
 * Inspect machine-local reviewed baseline status for instruction files.
 * Strictly read-only: never creates `.atelier-local/` or acquires locks.
 */
export function inspectInstructionBaseline(options = {}) {
  return buildBaselineInspectionInternal(options).report
}

function validateAndBuildBaselineForRecord({
  root,
  targets,
  confirm,
  replace,
  currentRev,
  revLedger,
  clock,
}) {
  requireInstructionPrivatePlacement(root, BASELINE_FILE_REL)
  assertExistingDirsReal(root, ['.atelier-local', 'instruction-steward'])
  assertExistingDirsReal(root, ['.atelier-local', 'capabilities', 'instructions'])
  assertExistingLockPathsReal(path.join(root, '.atelier-local', 'capabilities', 'instructions', 'operation.lock'))
  const pendingPractice = inspectPendingPracticeTransaction(root)
  if (pendingPractice.pending) {
    throw new Error(pendingPractice.error)
  }

  const baselineAbs = path.join(root, BASELINE_FILE_REL)
  const leafStat = lstatIfPresent(baselineAbs)
  if (leafStat) {
    if (leafStat.isSymbolicLink() || !leafStat.isFile()) {
      throw new Error('private state leaf must be a regular non-symlink file')
    }
    const fd = openRegularFileNoFollow(baselineAbs, fs.constants.O_RDONLY)
    try {
      const openedStat = fs.fstatSync(fd)
      if (!openedStat.isFile()) throw new Error('private state leaf is not a regular file')
      if (openedStat.nlink !== 1) throw new Error('hard-linked baseline file is refused')
      if (!replace && openedStat.size > MAX_BASELINE_BYTES) {
        throw new Error(`private state leaf exceeds ${MAX_BASELINE_BYTES} byte ceiling`)
      }
    } finally {
      fs.closeSync(fd)
    }
  }

  const built = buildBaselineInspectionInternal({
    workspaceRoot: root,
    targets,
    replace,
    currentRev,
    revLedger,
    clock,
  })
  if (!built.report.ok || !built.nextBaseline) {
    const msg = built.report.errors.map((e) => e.message).join('; ') || 'no instruction files found to record in baseline'
    throw new Error(msg)
  }
  if (built.report.reviewDigest !== confirm) {
    throw new Error('baseline record requires the exact current reviewDigest from baseline status')
  }
  const serialized = `${JSON.stringify(built.nextBaseline, null, 2)}\n`
  if (Buffer.byteLength(serialized, 'utf8') > MAX_BASELINE_BYTES) {
    throw new Error(`proposed baseline exceeds ${MAX_BASELINE_BYTES} byte hard ceiling`)
  }
  return { baselineAbs, nextBaseline: built.nextBaseline, serialized }
}

/**
 * Record an opt-in machine-local reviewed baseline snapshot in
 * `.atelier-local/instruction-steward/baseline.json` bound to `--confirm REVIEW_DIGEST`.
 */
export function recordInstructionBaseline({
  workspaceRoot = process.cwd(),
  targets = [],
  confirm,
  replace = false,
  currentRev = CURRENT_TOOLING_REV,
  revLedger = TOOLING_REV_LEDGER,
  clock = () => new Date().toISOString(),
} = {}) {
  if (typeof confirm !== 'string' || !DIGEST_PATTERN.test(confirm)) {
    throw new Error('--confirm REVIEW_DIGEST (sha256:<64-hex>) is required; run atelier instructions baseline status first')
  }

  const root = requireInstructionPrivatePlacement(workspaceRoot, BASELINE_FILE_REL)

  // Strictly read-only preflight before creating operation lock directories or changing permissions.
  validateAndBuildBaselineForRecord({
    root,
    targets,
    confirm,
    replace,
    currentRev,
    revLedger,
    clock,
  })

  return withInstructionOperationLock(root, () => {
    const { baselineAbs, nextBaseline, serialized } = validateAndBuildBaselineForRecord({
      root,
      targets,
      confirm,
      replace,
      currentRev,
      revLedger,
      clock,
    })

    ensureContainedPrivateDirectory({
      workspaceRoot: root,
      directory: path.join(root, '.atelier-local', 'instruction-steward'),
      label: 'instruction steward private state',
    })
    atomicReplacePrivateText(baselineAbs, serialized, 0o600)
    return nextBaseline
  })
}
