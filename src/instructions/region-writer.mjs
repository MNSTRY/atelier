import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { bytesAt, digest, stat, within, writeNew } from '../capabilities/files.mjs'
import { safeCommandMessage } from '../cli/command-failure.mjs'
import { syncPrivateDirectory, withPrivateLock } from '../project/durable-state.mjs'
import { exchangeFiles, probeExchange, resolveExchange } from '../projection/obsidian/publication/exchange.mjs'

function sanitizeRegionError(error, fallback) {
  const safe = safeCommandMessage(error)
  if (safe !== null) return safe
  return typeof error?.code === 'string' ? `${fallback} (${error.code})` : fallback
}

export const INSTRUCTION_STATE_BASE = '.atelier-local/capabilities/instructions'
export const INSTRUCTION_ACTIVE_PATH = `${INSTRUCTION_STATE_BASE}/active.json`
export const INSTRUCTION_STEWARD_BASE = '.atelier-local/instruction-steward'
export const INSTRUCTION_QUARANTINE_DIR = `${INSTRUCTION_STEWARD_BASE}/quarantine`
export const INSTRUCTION_STAGING_DIR = `${INSTRUCTION_STEWARD_BASE}/staging`

/**
 * Shared workspace-wide lock used by both `atelier practice` and `atelier instructions`.
 */
export function withInstructionOperationLock(root, operation) {
  within(root, INSTRUCTION_STATE_BASE, { directory: true, create: true })
  return withPrivateLock(within(root, `${INSTRUCTION_STATE_BASE}/operation.lock`), operation)
}

/**
 * Inspect whether a `practice` adoption transaction is unsettled without
 * creating any directories.
 */
export function inspectPendingPracticeTransaction(root) {
  try {
    const entry = stat(within(root, INSTRUCTION_ACTIVE_PATH))
    if (!entry) return { pending: false, error: null }
    return {
      pending: true,
      error: 'pending practice instruction transaction requires recovery via atelier practice',
    }
  } catch (error) {
    return { pending: true, error: sanitizeRegionError(error, 'pending practice state cannot be inspected') }
  }
}

export function hasPendingPracticeTransaction(root) {
  return inspectPendingPracticeTransaction(root).pending
}

/**
 * Persist and fsync exact displaced bytes in ignored quarantine storage.
 */
export function writeQuarantineBytes({ root, canonicalTarget, displacedBytes, tag = 'quarantine' }) {
  const bytes = Buffer.isBuffer(displacedBytes) ? displacedBytes : Buffer.from(displacedBytes)
  const sha = digest(bytes)
  const safeTag = String(tag || 'quarantine').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 48) || 'quarantine'
  const safeTarget = String(canonicalTarget).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64) || 'target'
  const relPath = `${INSTRUCTION_QUARANTINE_DIR}/${safeTag}-${safeTarget}-${sha.slice(7, 19)}.bin`
  within(root, INSTRUCTION_QUARANTINE_DIR, { directory: true, create: true })
  const existing = stat(within(root, relPath))
  if (existing) {
    if (!bytesAt(root, relPath).equals(bytes)) {
      throw new Error('quarantine destination already exists with different bytes')
    }
  } else {
    writeNew(root, relPath, bytes)
  }
  return { path: relPath, digest: sha, bytes: bytes.length }
}

/**
 * Check whether atomic exchange publication is available for `canonicalTarget`.
 * When `createStaging` is false (dry-run), touches no directories on disk.
 */
export function probeInstructionExchange({ root, canonicalTarget, createStaging = false } = {}) {
  if (process.platform === 'win32') {
    return {
      supported: false,
      code: 'exchange-unsupported-platform',
      message: 'instruction writes require a qualified POSIX filesystem',
    }
  }
  try {
    resolveExchange()
  } catch (error) {
    return {
      supported: false,
      code: error.code || 'exchange-unavailable',
      message: error.message,
    }
  }

  let targetAbs
  try {
    targetAbs = within(root, canonicalTarget)
  } catch (error) {
    return { supported: false, code: 'unsafe-target', message: error.message }
  }

  const targetParentStat = stat(path.dirname(targetAbs))
  if (!targetParentStat) {
    return { supported: false, code: 'missing-target-parent', message: 'target directory does not exist' }
  }

  if (!createStaging) {
    const localDir = path.join(root, '.atelier-local')
    const baseStat = stat(localDir) || fs.lstatSync(root)
    if (baseStat.dev !== targetParentStat.dev) {
      return {
        supported: false,
        code: 'exchange-cross-volume',
        message: 'instruction atomic exchange unavailable across volumes',
      }
    }
    return { supported: true, code: null, message: null }
  }

  const stagingAbs = within(root, INSTRUCTION_STAGING_DIR, { directory: true, create: true })
  const stagingStat = fs.statSync(stagingAbs)
  if (stagingStat.dev !== targetParentStat.dev) {
    return {
      supported: false,
      code: 'exchange-cross-volume',
      message: 'instruction atomic exchange unavailable on this volume',
    }
  }
  const probe = probeExchange({ directory: stagingAbs })
  if (!probe.supported) {
    return {
      supported: false,
      code: probe.code || 'exchange-unsupported-filesystem',
      message: probe.message || 'instruction atomic exchange unavailable on this volume',
    }
  }
  return { supported: true, code: null, message: null }
}

/**
 * Atomically replace an existing regular, non-hard-linked file via `exchangeFiles`,
 * verifying the displaced bytes against `expectedPreImageBytes` so concurrent user
 * edits are never silently overwritten.
 */
export function publishExistingFileAtomically({
  root,
  canonicalTarget,
  expectedPreImageBytes,
  nextBytes,
  runTag = randomUUID().slice(0, 12),
  beforeExchangeHook = null,
  beforeRollbackExchangeHook = null,
}) {
  const expected = Buffer.isBuffer(expectedPreImageBytes) ? expectedPreImageBytes : Buffer.from(expectedPreImageBytes)
  const candidate = Buffer.isBuffer(nextBytes) ? nextBytes : Buffer.from(nextBytes)

  const targetAbs = within(root, canonicalTarget)
  const targetStat = fs.lstatSync(targetAbs)
  if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
    throw new Error('instruction target must be a canonical regular file')
  }
  if (targetStat.nlink !== 1) {
    throw new Error('hard-linked instruction destination refused')
  }

  const currentBytes = bytesAt(root, canonicalTarget)
  if (!currentBytes.equals(expected)) {
    throw new Error('instruction destination changed before write')
  }

  const probe = probeInstructionExchange({ root, canonicalTarget, createStaging: true })
  if (!probe.supported) {
    throw new Error(probe.message || 'instruction atomic exchange unavailable on this volume')
  }

  const attemptId = `${String(runTag).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 32)}-${randomUUID().slice(0, 8)}`
  const stagingRelDir = `${INSTRUCTION_STAGING_DIR}/${attemptId}`
  const stagingAbsDir = within(root, stagingRelDir, { directory: true, create: true })
  const candidateRel = `${stagingRelDir}/candidate.bin`
  const candidateAbs = within(root, candidateRel)

  writeNew(root, candidateRel, candidate)
  fs.chmodSync(candidateAbs, targetStat.mode & 0o777)

  if (typeof beforeExchangeHook === 'function') {
    beforeExchangeHook({ root, canonicalTarget, targetAbs, candidateAbs })
  }

  exchangeFiles(candidateAbs, targetAbs)
  syncPrivateDirectory(stagingAbsDir)
  syncPrivateDirectory(path.dirname(targetAbs))

  const displacedBytes = bytesAt(root, candidateRel)
  if (!displacedBytes.equals(expected)) {
    const retained = writeQuarantineBytes({
      root,
      canonicalTarget,
      displacedBytes,
      tag: `${attemptId}-concurrent`,
    })
    let rollbackClean = false
    const concurrentArtifacts = [retained.path]
    try {
      if (bytesAt(root, canonicalTarget).equals(candidate)) {
        if (typeof beforeRollbackExchangeHook === 'function') {
          beforeRollbackExchangeHook({ root, canonicalTarget, targetAbs, candidateAbs })
        }
        exchangeFiles(candidateAbs, targetAbs)
        syncPrivateDirectory(stagingAbsDir)
        syncPrivateDirectory(path.dirname(targetAbs))
        const rollbackDisplaced = bytesAt(root, candidateRel)
        if (!rollbackDisplaced.equals(candidate)) {
          const rollbackRetained = writeQuarantineBytes({
            root,
            canonicalTarget,
            displacedBytes: rollbackDisplaced,
            tag: `${attemptId}-concurrent-rollback`,
          })
          concurrentArtifacts.push(rollbackRetained.path)
        } else {
          rollbackClean = bytesAt(root, canonicalTarget).equals(displacedBytes)
        }
      }
    } catch {
      // Displaced bytes are already fsynced in quarantine; keep staging artifacts too.
    }
    if (rollbackClean) {
      fs.rmSync(stagingAbsDir, { recursive: true, force: true })
      syncPrivateDirectory(path.dirname(stagingAbsDir))
    }
    throw new Error(`concurrent instruction writer; retained bytes require reconciliation (quarantine: ${concurrentArtifacts.join(', ')})`)
  }

  if (!bytesAt(root, canonicalTarget).equals(candidate)) {
    fs.rmSync(stagingAbsDir, { recursive: true, force: true })
    syncPrivateDirectory(path.dirname(stagingAbsDir))
    throw new Error('instruction target changed immediately after publication; verify current contents')
  }

  fs.rmSync(stagingAbsDir, { recursive: true, force: true })
  syncPrivateDirectory(path.dirname(stagingAbsDir))

  return {
    canonicalTarget,
    resultDigest: digest(candidate),
  }
}
