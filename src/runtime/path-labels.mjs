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
