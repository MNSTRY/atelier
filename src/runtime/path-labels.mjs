// Replace absolute machine paths in a message with short labels (RFC-0001
// phase 3: edit-time output may be handed to a hosted model).
//
// A root is replaced only where it ends: at the end of the text, or before a
// character that cannot continue a path segment. `/x/proj` is relabelled in
// `/x/proj/a.md`, `C:\x\proj\a.md`, `/x/proj.` and `'/x/proj'`, but not in
// `/x/proj2` or `/x/proj.git`. Longer roots are replaced first.

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// A name character, or a dot followed by one, continues the segment.
const CONTINUES = '(?!\\.?[\\p{L}\\p{N}_~-])'

/** labels: [[absoluteRoot, label], ...]. Returns message => redacted message. */
export function pathRedactor(labels) {
  const patterns = labels
    .filter(([from, to]) => typeof from === 'string' && from.length > 1 && typeof to === 'string')
    .sort((a, b) => b[0].length - a[0].length)
    .map(([from, to]) => [new RegExp(`${escape(from)}${CONTINUES}`, 'gu'), to])
  return (message) => patterns.reduce((text, [pattern, to]) => text.replace(pattern, () => to), String(message))
}
