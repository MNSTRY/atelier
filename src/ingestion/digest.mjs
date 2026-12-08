// Shared SHA-256 source digest normalization helpers for ingestion and optional triage modules.
const VALID_CONTENT_DIGEST = /^(?:sha256:)?([0-9a-f]{64})$/i;

export function normalizeSha256Digest(rawDigest) {
  if (typeof rawDigest !== 'string') return null;
  const match = VALID_CONTENT_DIGEST.exec(rawDigest.trim());
  return match ? `sha256:${match[1].toLowerCase()}` : null;
}

export function extractSourceDigest(source) {
  const candidate =
    typeof source?.sourceDigest === 'string' && source.sourceDigest.trim()
      ? source.sourceDigest
      : source?.digest;
  return normalizeSha256Digest(candidate);
}

// Shared planner + pre-flight estimator deduplication identity: keys by normalized
// SHA-256 digest plus processor id when present so processor-distinct runs of the
// same source bytes remain distinct in both planning and budget estimation.
export function extractSourceDeduplicationKey(source) {
  const digest = extractSourceDigest(source);
  if (!digest) return null;
  const processorId = typeof source?.processor?.id === 'string' && source.processor.id ? source.processor.id : '';
  return processorId ? `${digest}\u0000${processorId}` : digest;
}
