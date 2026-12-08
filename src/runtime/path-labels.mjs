// Replace absolute machine paths in a message with short labels (RFC-0001
// phase 3: edit-time output may be handed to a hosted model).
//
// A root is replaced only where it ends: at the end of the text, or before a
// character that cannot continue a path segment. `/x/proj` is relabelled in
// `/x/proj/a.md`, `C:\x\proj\a.md`, `/x/proj.` and `'/x/proj'`, but not in
// `/x/proj2` or `/x/proj.git`. Longer roots are replaced first. Any absolute
// path still left (a config file outside every known root, for example) is
// replaced by `<path>`.

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// A name character, or a dot followed by one, continues the segment.
const CONTINUES = '(?!\\.?[\\p{L}\\p{N}_~-])'
// A POSIX or Windows absolute path not glued to a preceding name, label or URL scheme.
const ABSOLUTE = /(?<![\p{L}\p{N}_.~:<>/\\\u0000-])(?:\/|[A-Za-z]:\\)[^\s'"`,;)\]]+/gu

/** labels: [[absoluteRoot, label], ...]. Returns message => redacted message. */
export function pathRedactor(labels) {
  const patterns = labels
    .filter(([from, to]) => typeof from === 'string' && from.length > 1 && typeof to === 'string')
    .sort((a, b) => b[0].length - a[0].length)
    .map(([from, to], index) => [new RegExp(`${escape(from)}${CONTINUES}`, 'gu'), to, `\u0000${index}\u0000`])
  // Roots become placeholders first, so a label can never look like the start
  // of a path; leftover absolute paths are masked; then labels are restored.
  return (message) => {
    let text = String(message).replace(/\u0000/g, '')
    for (const [pattern, , token] of patterns) text = text.replace(pattern, () => token)
    text = text.replace(ABSOLUTE, '<path>')
    for (const [, to, token] of patterns) text = text.split(token).join(to)
    return text
  }
}

const VALID_MOUNT_ALIAS = /^[a-z][a-z0-9-]{0,31}$/
const RESERVED_URI_SCHEMES = new Set([
  'about', 'blob', 'chrome', 'cid', 'data', 'edge', 'file', 'filesystem',
  'ftp', 'ftps', 'git', 'http', 'https', 'javascript', 'ldap', 'ldaps',
  'mailto', 'mid', 'sftp', 'smb', 'ssh', 'tel', 'urn', 'vbscript',
  'view-source', 'ws', 'wss',
])
const WINDOWS_ILLEGAL_SEGMENT = /[:*?"<>|\u0000-\u001f]|[ .]$/
const WINDOWS_RESERVED_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(?:\.|$)/i

function isWindowsDrivePath(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value ?? ''))
}

function isBackslashUncPath(value) {
  return /^\\\\[^\\/]+[\\/][^\\/]+/.test(String(value ?? ''))
}

function isForwardSlashUncPath(value) {
  return /^\/\/[^\\/]+[\\/][^\\/]+/.test(String(value ?? ''))
}

function isWindowsUncPath(value) {
  const s = String(value ?? '')
  return isBackslashUncPath(s) || (isForwardSlashUncPath(s) && s.includes('\\'))
}

function isAbsoluteRoot(value) {
  const s = String(value ?? '')
  return s.startsWith('/') || isWindowsDrivePath(s) || isBackslashUncPath(s)
}

function normalizePathForMatch(value, windows) {
  const s = String(value ?? '')
  if (isBackslashUncPath(s) || (windows && isForwardSlashUncPath(s))) {
    return '//' + s.slice(2).replace(/\\/g, '/').replace(/\/+$/, '')
  }
  if (!windows && s.includes('\\')) {
    throw new Error('POSIX localPath must not contain literal backslashes')
  }
  const norm = (windows ? s.replace(/\\/g, '/') : s).replace(/\/+$/, '')
  return norm || (s.startsWith('/') ? '/' : '')
}

function splitNormalizedPath(normalized, windows) {
  if (normalized.startsWith('//')) {
    const parts = normalized.slice(2).split('/').filter(Boolean)
    return { rootKind: 'unc', rootPrefix: '', segments: parts }
  }
  if (windows) {
    const drive = normalized.slice(0, 2)
    const rest = normalized.slice(3)
    return { rootKind: 'drive', rootPrefix: drive.toLowerCase(), segments: rest ? rest.split('/') : [] }
  }
  const rest = normalized.replace(/^\/+/, '')
  return { rootKind: 'posix', rootPrefix: '/', segments: rest ? rest.split('/') : [] }
}

function validateRelativeSegments(parts, label, { windows = false } = {}) {
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || part.includes('\\') || /[\u0000-\u001f]/.test(part)) {
      throw new Error(`${label} contains invalid or traversal segment`)
    }
    if (windows && (WINDOWS_ILLEGAL_SEGMENT.test(part) || WINDOWS_RESERVED_DEVICE.test(part))) {
      throw new Error(`${label} contains Windows-invalid segment "${part}"`)
    }
  }
}

/**
 * Create a portable cross-OS URI resolver for named absolute local mount roots
 * (e.g. { vault: '/srv/studio/vault', repo: 'D:\\Work\\Repos', share: '\\\\FileServer\\ToolShare' }).
 * Preserves exact path bytes without trimming and fails closed on relative roots,
 * reserved URI schemes, dot/traversal segments, POSIX literal backslashes,
 * Windows-illegal or reserved device segments, overlapping POSIX `//` and Windows
 * UNC mounts, and unknown or unallowed aliases.
 *
 * Mount root OS classification: pure forward-slash `//...` roots (e.g. `//mnt/books`)
 * stay case-sensitive POSIX mounts (`windows = false`) so POSIX double-slash paths
 * are never misclassified as Windows UNC shares; Windows UNC mounts must use at least
 * one backslash (`\\\\Server\\Share`, `\\\\Server/Share`, or `//Server\\Share`) and
 * then match backslash, forward-slash, and mixed-slash UNC spellings case-insensitively.
 */
export function createPortableUriResolver(mounts = {}, { allowedAliases = null } = {}) {
  if (!mounts || typeof mounts !== 'object' || Array.isArray(mounts)) {
    throw new Error('mounts must be a plain object mapping alias names to root paths')
  }
  let allowedSet = null
  if (allowedAliases !== null) {
    if (!Array.isArray(allowedAliases) || !allowedAliases.length) {
      throw new Error('allowedAliases must be a non-empty array when provided')
    }
    allowedSet = new Set()
    for (const candidate of allowedAliases) {
      if (typeof candidate !== 'string' || !VALID_MOUNT_ALIAS.test(candidate) || RESERVED_URI_SCHEMES.has(candidate)) {
        throw new Error(`invalid or reserved allowed mount alias "${candidate}"`)
      }
      allowedSet.add(candidate)
    }
  }
  const entries = []
  for (const [alias, rawRoot] of Object.entries(mounts)) {
    if (!VALID_MOUNT_ALIAS.test(alias) || RESERVED_URI_SCHEMES.has(alias)) {
      throw new Error(`invalid or reserved mount alias "${alias}"`)
    }
    if (allowedSet && !allowedSet.has(alias)) {
      throw new Error(`mount alias "${alias}" is not in allowedAliases`)
    }
    if (typeof rawRoot !== 'string' || !rawRoot) {
      throw new Error(`mount "${alias}" must map to a non-empty root path`)
    }
    if (!isAbsoluteRoot(rawRoot)) {
      throw new Error(`mount "${alias}" must be an absolute root path`)
    }
    const unc = isWindowsUncPath(rawRoot)
    const windows = isWindowsDrivePath(rawRoot) || unc
    const normalized = normalizePathForMatch(rawRoot, windows)
    const parsedRoot = splitNormalizedPath(normalized, windows)
    if (parsedRoot.segments.length) validateRelativeSegments(parsedRoot.segments, `mount "${alias}"`, { windows })
    entries.push({
      alias,
      rawRoot,
      normalized,
      unc,
      windows,
      rootKind: parsedRoot.rootKind,
      rootPrefix: parsedRoot.rootPrefix,
      segments: parsedRoot.segments,
      compareSegments: windows ? parsedRoot.segments.map((s) => s.toLowerCase()) : parsedRoot.segments,
    })
  }
  entries.sort(
    (a, b) =>
      b.segments.length - a.segments.length ||
      b.normalized.length - a.normalized.length ||
      (a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : 0),
  )
  // Refuse overlapping POSIX `//...` and Windows UNC mounts so forward-slash
  // round-trips can never silently resolve under contradictory OS semantics (Sol R19 #8).
  const uncKindEntries = entries.filter((entry) => entry.rootKind === 'unc')
  for (let i = 0; i < uncKindEntries.length; i += 1) {
    for (let j = i + 1; j < uncKindEntries.length; j += 1) {
      const a = uncKindEntries[i]
      const b = uncKindEntries[j]
      if (a.windows === b.windows) continue
      const minLen = Math.min(a.segments.length, b.segments.length)
      let overlap = minLen > 0
      for (let k = 0; k < minLen; k += 1) {
        if (a.segments[k].toLowerCase() !== b.segments[k].toLowerCase()) {
          overlap = false
          break
        }
      }
      if (overlap) {
        throw new Error(`ambiguous overlapping POSIX and Windows UNC mounts "${a.alias}" and "${b.alias}"`)
      }
    }
  }
  const byAlias = new Map(entries.map((entry) => [entry.alias, entry]))

  const matchEntry = (entry, parsedPath, comparePathSegments) => {
    if (entry.rootKind !== parsedPath.rootKind || entry.rootPrefix !== parsedPath.rootPrefix) return null
    if (comparePathSegments.length < entry.compareSegments.length) return null
    for (let i = 0; i < entry.compareSegments.length; i += 1) {
      if (comparePathSegments[i] !== entry.compareSegments[i]) return null
    }
    return parsedPath.segments.slice(entry.segments.length)
  }

  return Object.freeze({
    toPortableUri(localPath) {
      if (typeof localPath !== 'string' || !localPath) {
        throw new Error('localPath must be a non-empty string')
      }
      if (!isAbsoluteRoot(localPath)) {
        throw new Error('localPath must be an absolute path')
      }
      // Classify unambiguous Windows drive/backslash-UNC paths up front. For
      // leading `//` paths (which may name either a POSIX `//mnt/...` root or a
      // forward-/mixed-slash Windows UNC spelling), apply Windows UNC folding and
      // Windows filename rules only after matching a Windows UNC mount entry so
      // unrelated Windows mounts never break POSIX `//` mounts (Sol R18 #7 / Opus R18-6).
      if (isForwardSlashUncPath(localPath)) {
        const hasBackslash = localPath.includes('\\')
        if (hasBackslash) {
          const winNorm = normalizePathForMatch(localPath, true)
          const parsedWin = splitNormalizedPath(winNorm, true)
          const compareWin = parsedWin.segments.map((s) => s.toLowerCase())
          for (const entry of entries) {
            if (!entry.unc) continue
            const restSegments = matchEntry(entry, parsedWin, compareWin)
            if (!restSegments) continue
            if (parsedWin.segments.length) validateRelativeSegments(parsedWin.segments, 'localPath', { windows: true })
            if (!restSegments.length) return `${entry.alias}://`
            return `${entry.alias}://${restSegments.join('/')}`
          }
          throw new Error('POSIX localPath must not contain literal backslashes')
        }
        const posixNorm = normalizePathForMatch(localPath, false)
        const parsedPosix = splitNormalizedPath(posixNorm, false)
        if (parsedPosix.segments.length) validateRelativeSegments(parsedPosix.segments, 'localPath', { windows: false })
        const compareWin = parsedPosix.segments.map((s) => s.toLowerCase())
        for (const entry of entries) {
          if (entry.rootKind !== 'unc') continue
          const restSegments = matchEntry(entry, parsedPosix, entry.windows ? compareWin : parsedPosix.segments)
          if (!restSegments) continue
          if (entry.windows && parsedPosix.segments.length) {
            validateRelativeSegments(parsedPosix.segments, 'localPath', { windows: true })
          }
          if (!restSegments.length) return `${entry.alias}://`
          return `${entry.alias}://${restSegments.join('/')}`
        }
        return null
      }

      const pathIsWindows = isWindowsDrivePath(localPath) || isBackslashUncPath(localPath)
      const norm = normalizePathForMatch(localPath, pathIsWindows)
      const parsedPath = splitNormalizedPath(norm, pathIsWindows)
      if (parsedPath.segments.length) validateRelativeSegments(parsedPath.segments, 'localPath', { windows: pathIsWindows })
      const comparePathSegments = pathIsWindows
        ? parsedPath.segments.map((s) => s.toLowerCase())
        : parsedPath.segments
      for (const entry of entries) {
        if (entry.windows !== pathIsWindows) continue
        const restSegments = matchEntry(entry, parsedPath, comparePathSegments)
        if (!restSegments) continue
        if (!restSegments.length) return `${entry.alias}://`
        validateRelativeSegments(restSegments, 'localPath', { windows: entry.windows })
        return `${entry.alias}://${restSegments.join('/')}`
      }
      return null
    },
    fromPortableUri(uri) {
      if (typeof uri !== 'string' || !uri.includes('://')) {
        throw new Error('portable URI must include an alias:// scheme')
      }
      const [alias, ...restParts] = uri.split('://')
      if (restParts.length !== 1) throw new Error('malformed portable URI')
      const entry = byAlias.get(alias)
      if (!entry) throw new Error(`unknown mount alias "${alias}"`)
      const rel = restParts[0].replace(/^\/+/, '')
      if (!rel) return entry.windows ? entry.rawRoot.replace(/\//g, '\\') : entry.rawRoot
      const parts = rel.split('/')
      validateRelativeSegments(parts, 'portable URI path', { windows: entry.windows })
      const sep = entry.windows ? '\\' : '/'
      const base = (entry.windows ? entry.rawRoot.replace(/\//g, '\\') : entry.rawRoot).replace(/[\\/]+$/, '')
      return `${base}${sep}${parts.join(sep)}`
    },
  })
}
