import {
  applyInstructionRemove as applyInstructionRemoveRaw,
  applyInstructionSync as applyInstructionSyncRaw,
} from './steward.mjs'

export {
  ATELIER_INSTRUCTIONS_AUDIT_SCHEMA,
  ATELIER_INSTRUCTIONS_PLAN_SCHEMA,
  ATELIER_INSTRUCTIONS_RECEIPT_SCHEMA,
  ATELIER_INSTRUCTIONS_STATUS_SCHEMA,
  HOST_SIZE_BUDGET_BYTES,
  ROOT_INSTRUCTION_NAMES,
  auditInstructions,
  computeRemovedBytes,
  computeSyncedBytes,
  detectClaudeImportDirectives,
  inspectInstructionStatus,
  parseToolingBlock,
  planInstructionRemove,
  planInstructionSync,
  summarizeInstructionsAdvisory,
} from './steward.mjs'

export {
  UNIT_ID_PATTERN,
  parseGovernedUnits,
  scanMarkdownLines,
} from './units.mjs'

export {
  CURRENT_TOOLING_REV,
  CURRENT_TOOLING_SHA256,
  TOOLING_BLOCK_BODY,
  TOOLING_REV_LEDGER,
  hashBlockBody,
  normalizeBlockBody,
  renderToolingBlock,
} from './tooling-block.mjs'

export {
  ATELIER_INSTRUCTIONS_BASELINE_REVIEW_SCHEMA,
  ATELIER_INSTRUCTIONS_BASELINE_SCHEMA,
  ATELIER_INSTRUCTIONS_BASELINE_STATUS_SCHEMA,
  ATELIER_INSTRUCTIONS_CANDIDATES_SCHEMA,
  ATELIER_INSTRUCTIONS_OBSERVATION_RECEIPT_SCHEMA,
  BASELINE_FILE_REL,
  INSTRUCTION_HOSTS,
  INSTRUCTION_OBSERVATION_OUTCOMES,
  INSTRUCTION_OBSERVATION_SIGNALS,
  OBSERVATION_LEDGER_REL,
  buildInstructionCandidates,
  inspectInstructionBaseline,
  parseAndValidateObservationLedger,
  recordInstructionBaseline,
  recordInstructionObservation,
  validateInstructionStewardDocument,
} from './governance.mjs'

/**
 * Public entrypoint for applying a confirmed tooling sync plan without
 * exposing internal test hooks.
 */
export function applyInstructionSync({
  beforeExchangeHook: _ignoredExchangeHook,
  beforeRollbackExchangeHook: _ignoredRollbackHook,
  ...options
} = {}) {
  return applyInstructionSyncRaw(options)
}

/**
 * Public entrypoint for applying a confirmed tooling removal plan without
 * exposing internal test hooks.
 */
export function applyInstructionRemove({
  beforeExchangeHook: _ignoredExchangeHook,
  beforeRollbackExchangeHook: _ignoredRollbackHook,
  ...options
} = {}) {
  return applyInstructionRemoveRaw(options)
}
