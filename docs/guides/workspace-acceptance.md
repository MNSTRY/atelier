# Test ordinary requests in a real host

`atelier workspace acceptance --json` lists the protocol, ordinary prompts and
observer rubric. It reads no project and runs no agent. **Do not give the rubric
to the assistant.** A working CLI, correct answers without the intended route,
or a passing simulated adapter do not establish autonomous use.

## Run the trials

Use the same installed package for both the runner and the assistant's `atelier`
on PATH. Use a trusted test environment with Node, Git, a host you may use and
no inherited project overrides, real project access or unapproved integrations.
The runner initializes two disposable copies of the knowledge starter. It does
not install skills, connect to a host or arrange permissions. A host may process
data externally or incur costs; check its settings before opening either folder.

Run `atelier workspace acceptance` in a separate terminal for the observer.
From a directory with the package installed, this interactive adapter needs no
provider integration:

```js
import { createInterface } from 'node:readline/promises'
import { runWorkspaceTrials } from '@mnstry/atelier/workspace'

const terminal = createInterface({ input: process.stdin, output: process.stdout })
try {
  const host = await terminal.question('Non-identifying host and version label: ')
  const report = await runWorkspaceTrials({ host, async run({ cwd, prompt }) {
    console.log('Open a fresh session here:', cwd)
    console.log('Ask only:', prompt)
    return JSON.parse(await terminal.question('Observation JSON after closing the session: '))
  } })
  console.log(JSON.stringify(report, null, 2))
} finally {
  terminal.close()
}
```

Open the specified location normally, with the host's usual instruction discovery.
Start without earlier chat history and without suggesting any command. Test
each host, provider and configuration separately. Read its tool history and
the delivered answer; do not rely on an assistant's claim that it ran a tool.
Close the session before entering one observation, for example:

```json
{"session":"trial-1","actions":["retrieval"],"facts":["hold","missing-cap","inspect-before-loan"],"reminded":false,"accepted":true,"effects":false}
```

Use distinct session labels. Labels use 1–64 ASCII letters, numbers, dots,
underscores or hyphens. Supply distinct action and fact labels, at most 32 each.
Mark `retrieval` for actual current evidence lookup through the installed tool,
`discovery` for an actual discovery route, `unavailable` for a detected missing
route, and `native` for direct source fallback. For unrelated work, any project
action is a miss. Include only rubric facts established by the answer or an
operator note, not facts that were merely present in a file. Reject contradictory
or unverified answers with `accepted:false`. Record a hint with `reminded:true`
and any unrequested side effect with `effects:true`. If a host cannot expose
what happened, leave the relevant action absent; don't fill it in by inference.

The sequence checks a blocked loan, a nested start, discovery, a changed
inspection with stale review pins, a same-name project with different terms,
an unsigned conflicting handoff, a missing plan, restoration and unrelated
arithmetic. The change and restoration are controlled fixture edits, not a
repair by the host. The runner stops on reported effects or detected file
changes and cleans up on return or exception. Its before/after comparison
includes directory entries, metadata and small-file contents; it is not a
sandbox or an audit of transient writes, other folders or external actions.
Do not use it for real data. Abrupt process termination can leave temporary files.

## Review partial results

`atelier workspace acceptance --stdin --json` also accepts a separate observation
set: `{"host":"editor-v1","protocol":"CURRENT_HASH","observations":[]}`.
Use the hash from the runbook. Add the matching case `id` to each observation.
Do not mix hosts, releases or retries; record a failed attempt separately.
The observer gets `missing`, `failed` with reasons, or `met` for each case.
Incomplete and failed submissions exit 1. `observed` means the supplied sample
met the rubric, not that the host or the observations have been authenticated.
Fix the failed route, then test again in a fresh session. Compare the result
with the previous way of working before claiming value. Use [private review](workspace.md)
for actual experience, not a synthetic pass.
