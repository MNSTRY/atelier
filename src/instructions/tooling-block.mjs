import crypto from 'node:crypto'

export const CURRENT_TOOLING_REV = 1

export const TOOLING_BLOCK_BODY = [
  '## MNSTRY Atelier Tooling',
  '',
  'This repository uses MNSTRY Atelier (`atelier`, or `npx --no-install mnstry-atelier` when not on `PATH`).',
  '',
  '- Check setup and instruction readiness before making structural changes: `atelier doctor`',
  '- Inspect session harness context and workspace metadata: `atelier context`',
  '- Run edit-time graph and constraint validation after modifying tracked docs: `atelier check --changed`',
  '- Verify repository skills and guidance integrity: `atelier skills audit`',
  '- Check or update this managed tooling block without touching surrounding prose: `atelier instructions status` / `atelier instructions sync`',
  '- Discover available subcommands and per-command usage: `atelier --help`',
  '',
  'Keep local machine state inside ignored `.atelier-local/`. Edit your own instructions freely outside these `atelier:tooling` markers.',
].join('\n')

/**
 * Normalize block text before hashing so CRLF and trailing ASCII spaces/tabs
 * never trigger false drift across platforms.
 */
export function normalizeBlockBody(text) {
  return String(text)
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
}

export function hashBlockBody(text) {
  return crypto.createHash('sha256').update(normalizeBlockBody(text), 'utf8').digest('hex')
}

export const TOOLING_REV_LEDGER = Object.freeze({
  1: '7f8524363cc6fc5403b3de21315d8657f6b7d97323a6981fd6c95dfbee4e4077',
})

export const CURRENT_TOOLING_SHA256 = TOOLING_REV_LEDGER[CURRENT_TOOLING_REV]

export function renderToolingBlock({
  rev = CURRENT_TOOLING_REV,
  body = TOOLING_BLOCK_BODY,
  eol = '\n',
} = {}) {
  if (!Number.isInteger(rev) || rev < 1 || rev > 999999) {
    throw new Error('tooling block revision must be a positive integer between 1 and 999999')
  }
  const normalized = normalizeBlockBody(body)
  const sha256 = hashBlockBody(normalized)
  const lines = normalized === '' ? [] : normalized.split('\n')
  const start = `<!-- atelier:tooling:start rev=${rev} sha256=${sha256} -->`
  const end = '<!-- atelier:tooling:end -->'
  return [start, ...lines, end].join(eol)
}
