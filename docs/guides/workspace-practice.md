# Develop a practice from actual work

Run `atelier workspace develop` in the permitted root. Start with one real
decision or output, not a tooling inventory. No plan, graph, installation into
the project or earlier conversation is required. A plan can suggest a decision
to examine. Its questions and retrieval checks do **not** show what people
actually do. With no usable basis, the command asks about the work instead.

For example, a club rewrites exhibit labels. The visible duplication might
matter less than enabling visitors to find their way without a guide. Compare
the choices before deciding whether to change anything:

```sh
atelier workspace develop --stdin --json <<'JSON'
{
  "situation": "The club swaps exhibits each month.",
  "goal": "Spend less time rewriting labels.",
  "ambition": "Offer a self-guided tour.",
  "audience": "Visitors",
  "decision": "Curator chooses what to omit.",
  "upkeep": "Ten minutes per exhibit",
  "value": "Fewer requests for directions",
  "examples": [
    {"work":"Check labels", "output":"Spring labels", "evidence":"spring-proof"},
    {"work":"Check labels", "output":"Summer labels", "evidence":"summer-proof"}
  ],
  "preferences": ["possibility", "repeat", "decision"]
}
JSON
```

All fields are optional. Use one audience per account. An assistant can build
the input from permitted examples; ask the person only about gaps that change
the advice. Descriptions are single lines of 1–500 characters. Each of up to
20 examples needs a work label, output and distinct evidence reference. The
command groups matching work labels, not similar filenames. References are
operator reports, never opened or independently verified. Compare the actual
outputs before accepting a pattern. A single example is not repetition.

`practice.opportunities` includes the basis, trial, expected result, upkeep,
value check, reason to skip and undo path. For the club, try a single sketch
of a tour stop against today's label. If visitors still need the same help,
discard it. Separately, a list of shared checks might save time without
standardizing the curator's choices. `preferences` selects and orders kinds;
omit it to see all applicable kinds or use `[]` to keep the current route.
Nothing is adopted, written or sent. This is local guidance, not a host
activation test, approval, learning record or proof of value.

## Correct and revisit

```js
import { inspectWorkspace } from '@mnstry/atelier/workspace'

const first = inspectWorkspace('develop', { input: { goal: 'Reduce rewriting', audience: 'Visitors' } })
const next = inspectWorkspace('develop', { input: {
  previous: first.practice.carry,
  corrections: { audience: 'Volunteer guides', goal: null, ambition: 'Train a new guide in one visit' }
} })
```

For the CLI, supply the same input object via `--stdin`. Only retain
`practice.carry` if permitted, in approved private storage. It contains the
account itself. The digest detects accidental edits, not authorship or consent.
Fresh fields replace previous ones; corrections apply last, `null` removes a
field, and lists replace rather than append. Suggestions are recomputed.

On a different root or damaged checkpoint the request fails. On a changed
snapshot `review.status` is `recheck`: earlier claims are withheld. Follow
`review.next`, confirm scope and resupply only still-valid material. Even a
matching snapshot cannot detect every change: native examples, user intent and
permissions outside the [workspace checkpoint](workspace.md) need a fresh check.
Without `previous` nothing carries over. Use the existing reviewed route for
any lasting decision or correction.
