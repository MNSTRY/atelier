// One private review per audience. Preparing a note has no delivery authority.
// Only the caller can verify a recipient and obtain the person's current choice.
import { digest } from '../knowledge/plan.mjs'
import { scanFeedbackReport } from '../support/feedback-report.mjs'

const subjects = { program: 'Program feedback', atelier: 'Atelier feedback' }
const keys = ['audience', 'message', 'recipient', 'metrics', 'confirm']

function mailbox(value) {
  // One plain address. Never interpret display names, headers, groups or URLs.
  if (typeof value !== 'string' || value.length > 254 || /[^a-z0-9@._+-]/i.test(value)) return false
  const parts = value.split('@')
  if (parts.length !== 2 || !parts[0] || parts[0].length > 64 || parts[0].split('.').includes('')) return false
  const labels = parts[1].split('.')
  return labels.length >= 2 && /^[a-z]{2,63}$/i.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

export function feedbackNote(input, projectMetrics) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !keys.includes(key))) throw new Error('Expected a single feedback note')
  const { audience, message, recipient, metrics, confirm } = input
  if (typeof audience !== 'string' || !Object.hasOwn(subjects, audience)) throw new Error('Choose program or atelier')
  if (recipient !== undefined && !mailbox(recipient)) throw new Error('Use a single verified mailbox or omit the recipient')
  if (typeof message !== 'string' || !message.trim() || message.length > 1000 || !message.isWellFormed() ||
      /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(message) || scanFeedbackReport({ message }).length) {
    throw new Error('Use one short, general observation without sensitive details')
  }
  if (metrics !== undefined && audience !== 'atelier') throw new Error('A program note cannot include Atelier metrics')
  // Never interpolate caller-supplied data directly. Recompute the closed projection
  // against its current workspace snapshot, even on a second call after review.
  const summary = metrics === undefined ? '' : '\n\n' + JSON.stringify(projectMetrics(metrics))
  const preview = { audience, recipient: recipient ?? null, subject: subjects[audience], body: message.trim() + summary }
  const reviewDigest = digest(JSON.stringify(preview))
  let compose = null
  if (confirm !== undefined) {
    if (!recipient || confirm !== reviewDigest) throw new Error('Review the current note and its destination separately')
    // Only return a compose link. No opening a client, creating a remote draft or sending.
    const address = recipient.replaceAll('+', '%2B')
    const body = encodeURIComponent(preview.body.replaceAll('\n', '\r\n'))
    compose = 'mailto:' + address + '?subject=' + encodeURIComponent(preview.subject) + '&body=' + body
  }
  return { preview, reviewDigest, compose, saved: false, sent: false }
}
