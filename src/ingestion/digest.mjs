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
