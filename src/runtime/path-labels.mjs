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
const WINDOWS_RESERVED_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

function isWindowsDrivePath(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value ?? ''))
}

function isWindowsUncPath(value) {
  return /^\\\\[^\\/]+\\[^\\/]+/.test(String(value ?? ''))
}

function isAbsoluteRoot(value) {
  const s = String(value ?? '')
  return s.startsWith('/') || isWindowsDrivePath(s) || isWindowsUncPath(s)
}

function normalizePathForMatch(value, windows) {
  const s = String(value ?? '')
  if (isWindowsUncPath(s)) {
    return '//' + s.slice(2).replace(/\\/g, '/').replace(/\/+$/, '')
  }
  if (!windows && s.includes('\\')) {
    throw new Error('POSIX localPath must not contain literal backslashes')
  }
  const norm = (windows ? s.replace(/\\/g, '/') : s).replace(/\/+$/, '')
  return norm || (s.startsWith('/') ? '/' : '')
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
 * (e.g. { vault: '/srv/studio/vault', repo: 'D:\\Work\\Repos' }).
 * Preserves exact path bytes without trimming and fails closed on relative roots,
 * reserved URI schemes, dot/traversal segments, POSIX literal backslashes,
 * Windows-illegal or reserved device segments, and unknown or unallowed aliases.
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
    const rootBody = normalized.startsWith('//')
      ? normalized.slice(2)
      : windows
        ? normalized.slice(3)
        : normalized.replace(/^\/+/, '')
    if (rootBody) validateRelativeSegments(rootBody.split('/'), `mount "${alias}"`, { windows })
    entries.push({
      alias,
      rawRoot,
      normalized,
      unc,
      windows,
      comparePrefix: windows ? normalized.toLowerCase() : normalized,
    })
  }
  entries.sort((a, b) => b.normalized.length - a.normalized.length || (a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : 0))
  const byAlias = new Map(entries.map((entry) => [entry.alias, entry]))

  return Object.freeze({
    toPortableUri(localPath) {
      if (typeof localPath !== 'string' || !localPath) {
        throw new Error('localPath must be a non-empty string')
      }
      if (!isAbsoluteRoot(localPath)) {
        throw new Error('localPath must be an absolute path')
      }
      const pathIsWindows = isWindowsDrivePath(localPath) || isWindowsUncPath(localPath)
      const norm = normalizePathForMatch(localPath, pathIsWindows)
      const bodyForCheck = norm.startsWith('//')
        ? norm.slice(2)
        : pathIsWindows
          ? norm.slice(3)
          : norm.replace(/^\/+/, '')
      if (bodyForCheck) validateRelativeSegments(bodyForCheck.split('/'), 'localPath', { windows: pathIsWindows })
      for (const entry of entries) {
        if (entry.windows !== pathIsWindows) continue
        const candidate = entry.windows ? norm.toLowerCase() : norm
        if (candidate === entry.comparePrefix) return `${entry.alias}://`
        const prefix = entry.comparePrefix === '/' ? '/' : `${entry.comparePrefix}/`
        if (candidate.startsWith(prefix)) {
          const rest = norm.slice(entry.normalized === '/' ? 1 : entry.normalized.length + 1)
          if (rest) validateRelativeSegments(rest.split('/'), 'localPath', { windows: entry.windows })
          return `${entry.alias}://${rest}`
        }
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
      if (!rel) return entry.rawRoot
      const parts = rel.split('/')
      validateRelativeSegments(parts, 'portable URI path', { windows: entry.windows })
      const sep = entry.windows ? '\\' : '/'
      const base = entry.rawRoot.replace(/[\\/]+$/, '')
      return `${base}${sep}${parts.join(sep)}`
    },
  })
}
