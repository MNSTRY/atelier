import fs from 'node:fs'

const routes = {
  unclassified: 'Ask what the person was trying to do. Separate local setup, a broken guarantee and an unmet need.',
  setup: 'Compare the supported version, project selection and activation steps locally. Offer a reversible check, not a request for logs.',
  product: 'Reproduce on a supported version with an invented fixture. Keep a failing regression case and confirm the correction against it.',
  opportunity: 'Describe the desired outcome, current workaround and trade-off. Agree on an observable example before considering implementation.',
}

const milestones = {
  received: ['Acknowledge the goal, check for related issues and confirm the route.',
    'Thanks for raising this. Is there a small invented example that shows what you wanted to do?'],
  'needs-example': ['Ask only for the missing step, version or observable difference. Leave room for a description without data.',
    'Could you give the shortest invented steps, expected result and observed result? Please leave out real files and logs.'],
  reproduced: ['Link the fictional steps and failing check. Decide how to address the difference.',
    'The example shows the difference on [version] with [steps]. Expected [result]; observed [difference].'],
  answered: ['Give the setup check and its undo. Ask whether the task now works; reclassify if it still fails.',
    'Try [reversible check]. Expect [result]; undo with [step]. Did that let you finish the task?'],
  duplicate: ['Compare the examples, link both issues and carry distinct evidence to the canonical issue before closing.',
    'This appears to match [canonical issue] because [shared behavior]. Please tell us if the cases differ.'],
  accepted: ['State the scope, rationale and acceptance check. Link the work when it exists.',
    'The proposed scope is [change] because [reason]. We would check it with [example]. No release date is implied.'],
  deferred: ['Explain the constraint and the condition for reconsideration.',
    'We are deferring this because [reason]. We can revisit if [condition].'],
  declined: ['Explain the boundary and any available alternative. Say what new evidence could change the decision.',
    'We are not taking this on because [reason]. An alternative is [option]. Please add new evidence if [condition].'],
  merged: ['Confirm the merged change and regression check. Keep the issue linked for a separate publication check.',
    'The change merged in [change link]. A merge is not a release. Check the published version before trying it.'],
  released: ['Separately verify publication, the issue-specific change and migration guidance before sharing an exact version and retry steps.',
    'Please check [published release link] and [upgrade guidance] before retrying [example] on [version]. Did [expected result] hold?'],
  validated: ['Record who checked which example on which version, with permission. Distinguish maintainer checks from reporter confirmation.',
    'Thanks for checking [example] on [version]. If it returns, please add a fresh invented example here or link a new issue.'],
  reopened: ['Link the prior decision and compare the last working and failing versions. Reclassify and repeat the check.',
    'Thanks for the update. What changed between the working and failing cases? Please use only invented steps.'],
}

function issueNumber(value) {
  const number = typeof value === 'string'
    ? Number(/^(?:#|https:\/\/github\.com\/MNSTRY\/atelier\/issues\/)([1-9]\d*)$/i.exec(value)?.[1]) : value
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Expected a positive Atelier issue number, #number or public issue URL')
  return number
}

function isVersion(value) {
  return typeof value === 'string' && value.length <= 80 &&
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(value)
}

function changelogEvidence(issue, version) {
  const { version: installedVersion } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  const evidence = { installedVersion, version: version ?? installedVersion, status: 'unavailable', lines: [] }
  let text
  try {
    text = fs.readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8')
  } catch {
    return evidence
  }
  const reference = new RegExp(`(?:^|[\\s(\\[])(?:#${issue}|https://github\\.com/MNSTRY/atelier/issues/${issue})(?=$|[\\s.,;:!?)\\]])`, 'i')
  let inSection = false
  let sections = 0
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (/^#{1,2}\s/.test(line)) {
      inSection = line.trimEnd() === `## ${evidence.version}`
      if (inSection) sections++
    } else if (inSection && reference.test(line)) evidence.lines.push(index + 1)
  }
  if (sections !== 1) evidence.lines = []
  evidence.status = sections > 1 ? 'ambiguous' : !sections ? 'version-not-found' : evidence.lines.length ? 'referenced' : 'not-referenced'
  return evidence
}

export function followUpFeedback(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(input, 'issue') ||
      Object.keys(input).some(key => !['issue', 'kind', 'milestone', 'duplicateOf', 'version'].includes(key))) {
    throw new Error('Supply a public issue reference and only structured follow-up fields')
  }
  const issue = issueNumber(input.issue)
  const { kind = 'unclassified', milestone = 'received', version } = input
  if (typeof kind !== 'string' || !Object.hasOwn(routes, kind) || typeof milestone !== 'string' || !Object.hasOwn(milestones, milestone)) {
    throw new Error('Unknown feedback kind or milestone')
  }
  if ((milestone === 'duplicate') !== Object.hasOwn(input, 'duplicateOf')) throw new Error('Only a duplicate requires duplicateOf')
  const duplicateOf = milestone === 'duplicate' ? issueNumber(input.duplicateOf) : null
  if (duplicateOf === issue) throw new Error('A duplicate must refer to another issue')
  if ((milestone === 'released' || Object.hasOwn(input, 'version')) && !isVersion(version)) {
    throw new Error('Use an exact package version; released requires version')
  }
  const [next, template] = milestones[milestone]
  const changelog = changelogEvidence(duplicateOf ?? issue, version)
  return {
    issue, kind, milestone, duplicateOf, route: routes[kind], next,
    replyDraft: template.replace('[canonical issue]', `#${duplicateOf}`).replace('[version]', version ?? '[version]'),
    changelog: { issue: duplicateOf ?? issue, ...changelog },
    publication: 'unverified', saved: false, sent: false,
    scope: 'The milestone is supplied, not verified. A changelog reference proves neither a fix nor publication. Check the public issue and review every reply manually.',
  }
}
