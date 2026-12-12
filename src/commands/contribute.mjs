import { parseArgs } from 'node:util'
import { reportCommandFailure } from '../cli/command-failure.mjs'
import { readWorkspaceInput } from '../cli/workspace-input.mjs'
import { contribution, feedbackFields } from '../workspace/return.mjs'

const repository = 'https://github.com/MNSTRY/atelier'
const form = `${repository}/issues/new?template=workspace_feedback.yml`
const topics = {
  star: {
    title: 'Star the repository',
    detail: 'If Atelier has been useful, a star can help others find it. On GitHub, choose Star yourself if you want to. Your account may be publicly associated with the project.',
    url: repository,
  },
  share: {
    title: 'Introduce it to someone',
    detail: 'For someone who might benefit, here is a note to edit or discard. No introduction or reply is expected.',
    draft: `I thought this might help you work with an assistant across the files you already have. Atelier is open source and runs locally. ${repository}`,
  },
  feedback: {
    title: 'Tell us what helped or got in the way',
    detail: 'Use the Workspace feedback form for a question, correction or opportunity. A negative result is useful too.',
    fields: feedbackFields,
    url: form,
  },
  discovery: {
    title: 'Share a discovery',
    detail: 'Choose the opportunity option in the Workspace feedback form. Describe the problem and approach under what you tried, the goal under expected, the result under observed and the limits under recovery.',
    fields: ['problem', 'approach', 'result', 'limits'],
    url: form,
  },
  improve: {
    title: 'Improve the project',
    detail: 'Suggest a correction, test or improvement in a public issue. Use an invented example. Outside pull requests are not open. Read the agreement before offering material for Apache-2.0 reuse. Report security concerns privately using SECURITY.md.',
    url: `${repository}/blob/main/CONTRIBUTING.md`,
  },
}

function argumentsForCommand() {
  let parsed
  try {
    parsed = parseArgs({ allowPositionals: true, tokens: true, options: { stdin: { type: 'boolean' }, json: { type: 'boolean' } } })
  } catch {
    throw new Error('Invalid contribution arguments; see contribute --help')
  }
  const { positionals, values, tokens } = parsed
  const [topic] = positionals
  if (positionals.length > 1 || (topic !== undefined && !Object.hasOwn(topics, topic)) ||
      tokens.filter(item => item.kind === 'option').length !== Object.keys(values).length ||
      (values.stdin && !topics[topic]?.fields)) throw new Error('Choose one contribution topic; only feedback and discovery accept --stdin')
  return { topic, ...values }
}

try {
  const { topic, json, stdin } = argumentsForCommand()
  const invitation = 'Participation is optional. Using Atelier and getting help do not depend on it.'
  const privacy = 'This command does not inspect your project, save, open links, or send anything.'
  const item = topics[topic]
  const lines = [invitation]
  const report = { schema: 'atelier-contribute/experimental-v1', topic: topic ?? null, invitation, privacy, saved: false, sent: false }
  if (!item) {
    report.options = Object.entries(topics).map(([id, { title }]) => ({ id, title }))
    report.alternative = 'You can also help someone learn without telling us or using GitHub.'
    lines.push(...report.options.map(option => `atelier contribute ${option.id} — ${option.title}`), report.alternative)
  } else {
    Object.assign(report, item)
    lines.push(item.title, item.detail)
    if (item.draft) lines.push(item.draft)
    if (item.fields) {
      report.notice = 'GitHub issues are public and permanent, not anonymous. Invent the example and its structure. Never include private material, logs or credentials. For security concerns see SECURITY.md instead.'
      lines.push(report.notice, `For an optional --stdin preview, supply all fields as single-line JSON strings: ${item.fields.join(', ')}`)
      if (stdin) {
        const { preview, next } = contribution(await readWorkspaceInput(), item.fields)
        Object.assign(report, { preview, next })
        lines.push('Local preview:', preview.message, next)
      }
    }
    if (item.url) lines.push(item.url)
  }
  lines.push(privacy)
  console.log(json ? JSON.stringify(report, null, 2) : lines.join('\n'))
} catch (error) {
  reportCommandFailure(error)
}
