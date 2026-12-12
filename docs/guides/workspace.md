# Understand and sustain a workspace

Ask “What could I do with the work I already have?” or “Where did we leave this, and who would a change affect?” The assistant interprets the work with you. The CLI checks local evidence; it cannot infer your ambitions, authenticate a person or observe a host merely because a package is installed.

Use the trusted, pinned project binary or wrapper. If `atelier workspace --help` is unavailable, keep the installed version and use approved native indexes, decisions and checks. No new account, model call, service, project file or upload is needed for this guide. All `workspace` operations are read-only. Other commands that **apply** a change have separate approval requirements.

## Before inspecting anything

Confirm the intended root, model provider, permitted sources and audience. Project configuration and local overlays can point to other repositories. Only inspect a trusted setup you may process. Audience labels are not filesystem isolation. Keep reports local: they can contain private questions, decisions, file references and source text.

Use `atelier workspace status --json` in the project root. This checks the package, lock, configured repositories, root instructions and plan, not source bodies. `--project FILE` selects a config explicitly (also accepts its directory); otherwise the project environment setting or current folder applies. There is no parent search. From a nested folder select the confirmed project explicitly. `--expected BINDING` checks the location digest from `workspace.binding` before inspecting that root. It is not an identity credential or proof of unchanged permissions. A same-name project elsewhere is a different binding.

## Understand existing work

`atelier workspace discover` compares plan questions and pinned evidence, lexical and graph checks, and the direction of declared relationships. A shared source may warrant joint review; it does not mean two tasks have the same audience. Compare actual outputs and exceptions before deciding. The plan describes declared work, not the owner's intent or an approval record. Sampled lists expose omission counts in JSON.

**No plan or project?** Ask the assistant to look at a few permitted examples, not to install something. It can supply a small activity map in memory. This also works alongside an existing plan. Use labels, not file contents. For example, a group making sound walks uses one recording twice:

```sh
atelier workspace discover --stdin <<'JSON'
[
  {"task":"edit", "inputs":["recording"], "output":"short-cut"},
  {"task":"caption", "inputs":["recording","short-cut"], "output":"captions"}
]
JSON
```

The recording is a shared input and the short cut is a handoff. Could a single rights review inform both activities? Would a caption change need a new timing check? Which uses must remain independent? Supplied labels are assertions, never new graph facts or stored decisions. Use 1–40 distinct tasks with 1–20 distinct inputs each. Identifiers here and in use records are 1–160 ASCII letters, digits, dots, colons, underscores or hyphens. No paths are opened from these labels.

## Return, inspect and compare

For a continuing account of the work, [workspace develop](workspace-practice.md)
compares examples with goals, human decisions, preferences and limits on upkeep.
Use its optional private carry record to correct earlier assumptions or decline
proposals. Do not infer a person's goals from retrieval results.

In a new disposable directory you can rehearse the following with the bundled fictional equipment library. Never initialize over existing work.

```sh
atelier init --template knowledge-workspace --target equipment
cd equipment
git init
atelier workspace orient
atelier workspace discover
atelier workspace orient --stdin --json <<'JSON'
{"question":"Can the blue telescope be loaned this week?"}
JSON
atelier workspace impact --id loan:inspection --stdin <<'JSON'
[
  {"source":"loan:inspection","item":"checklist","place":"counter"},
  {"source":"loan:inspection","item":"checklist","place":"van"}
]
JSON
atelier workspace verify
```

The item has not passed inspection. A forecast is not receipt. The graph records a dependency from the telescope; the separate, invented use list adds one checklist in two places. An item outside the graph is a lead, not a new edge. Without an independent list, use coverage is unknown (`null`). Supply at most 500 distinct triples. Impact follows reverse declared `depends_on` transitively, lists incident links separately, and limits results to active context-eligible records excluding superseded ones. It cannot find every indirect consumer. Check native indexes and actual outputs.

`orient` without a question reads the plan and root state without constructing a graph. Check current accepted decisions, unfinished work and exceptions through the owner's existing routes. A question (stdin preferred over `--question TEXT` for privacy) builds current evidence with the existing plan's document and byte limits. Inspect `orientation.evidence` and its omissions; a successful lookup is not a correct answer. The packet's budget does not cover the surrounding report. Other deep operations also rebuild in memory and run the plan's evaluation; do not run these on every turn. Only the standard `knowledge-plan.json` and adjacent optional constraints are assessed. Use the existing `knowledge` commands for other plans.

## Connect an assistant without taking over

1. Identify the active dispatcher and check inherited or imported guidance. Keep the existing route when it already works. The package includes the `atelier-workspace` skill for Codex and Claude; a host must load it through its supported adoption route. Other hosts may use the same CLI manually. Do not load the same guidance twice.
2. From the actual project root, preview `atelier workspace integrate --target AGENTS.md` (also `CLAUDE.md` or `GEMINI.md`). Review the proposed managed block, both audiences and the undo path. Confirm the file is actually used. No file is created. Keep local details outside generated markers: where scope is established, decisions live, evidence is found, results are checked and approved work resumes.
3. If the owner approves, compare `atelier instructions sync --target AGENTS.md --json` with the preview, including warnings and the exact digest. Stop on drift. Only then use the [native confirmation procedure](instructions-harness.md). Do not force replacement. Check the actual diff, `atelier instructions status --json` and the resulting behavior. To undo a new insertion, preview `atelier instructions remove --target AGENTS.md --json` and separately confirm that removal. For an upgrade, preserve and reverse only the reviewed change, not earlier instructions.
4. Close the setup chat. From two fresh starts ask for ordinary work in different categories without naming a tool. Check what actually ran, what needed a reminder, the saved result and what stayed private. Try unrelated work. After a real change, check the exception and handoff again. Compare with native search and the prior workflow. Do not cause failures in live work.

## Change detection and recovery

To test assistant behavior without using real records, use the
[fresh-session protocol](workspace-acceptance.md). `workspace acceptance`
describes nine trials; it does not start a host. The separate API runner creates
and removes temporary fictional workspaces for a trusted host adapter.

Keep an optional checkpoint in owner-approved private storage outside the project, or in the calling application. It contains digests, not the records. It is neither signed nor a backup. On return, send the original checkpoint on stdin to `atelier workspace changes --stdin`. A moved root requires a new comparison. Checkpoints cover selected configuration, effective access, lock, package version, root guidance, plan, constraints, graph file census, relationships and check results. They cannot detect off-graph changes, host permission revocation or edits to an unobserved file. Compare only after confirming scope again. Use `atelier announcements list` for signed notices already supplied with the package; this does not fetch new releases.

`atelier workspace recover` explains the consequence, next safe action and verification path for each finding. Missing, malformed and stale inputs are distinct. Never rewrite a pin just to clear a failure. Keep unaffected work available. Check interrupted saves under their original identities with the existing writer, for example [coauthor recovery](../reference/coauthor-session.md). Do not re-submit a pending action as a new request. No repair runs automatically.

## Private review and voluntary contribution

Follow up at natural points in the work, not on a reporting schedule. At a fresh start, note whether a reminder was needed. At delivery, compare the actual result and upkeep with the previous way of working. On return after a change, check the affected output and whether recovery needed outside help. `review` returns `lifecycle.followUp` with local next steps for those observations. No reminder is scheduled and no one is contacted. If a new step makes the work worse, remove or revise it rather than asking for more usage.

`operationalized: reported` needs accepted, unaided starts in at least two task categories, with no other kind of start in the sample. `selfSustaining: reported` also needs current mechanical checks, confirmed understanding, better reported value, a return after change and independent recovery. These are conservative summaries of the supplied sample, not proof of adoption.

`atelier workspace review` separates mechanical evidence from reported experience. For an optional private assessment, provide the `snapshot` from a current `verify --json` report. Example input for `review --stdin`:

```json
{
  "snapshot": "REPLACE_WITH_CURRENT_SNAPSHOT",
  "host": "editor-v1",
  "understanding": "confirmed",
  "starts": [
    {"session":"one","task":"revision","activation":"first-request","accepted":true},
    {"session":"two","task":"return","activation":"manual","accepted":true}
  ],
  "value": "same",
  "returnAfterChange": true,
  "recovery": "assisted"
}
```

Use non-identifying host, session and task labels (1–64 letters, digits, dots, hyphens or underscores). Include unsuccessful starts. Up to 32 distinct session labels. Understanding: `confirmed`, `incorrect`, `unknown`. Activation: `open`, `first-request`, `manual`, `degraded`, `unknown`. Value compared to prior work after upkeep: `better`, `same`, `worse`, `unknown`. Recovery: `independent`, `assisted`, `failed`, `unknown`. A manual success is not automatic. The CLI neither saves these answers nor verifies the operator's assertions. No overall score, mandatory questionnaire or feature gate.

Keep corrections in the source or use the existing [reviewed learning workflow](learning.md). Help does not require feedback. To voluntarily draft an independent example, run:

```sh
atelier workspace contribute --stdin <<'JSON'
{"attempt":"Resume a draft","expected":"The approved revision","observed":"An older outline","recovery":"Checked the decision record","request":"Show the revision before reuse"}
JSON
```

This operation does not inspect the project. It previews a scanned feedback message without collecting environment details. The fixed timestamp is a format default, not an observation time. Do not include real names, paths, quotations, transcripts or customer material. Inspect the exact preview, choose audience and retention, and decline or share manually. A scan cannot establish consent. For a separate local report with environment details see `atelier feedback --help`. Nothing is automatically sent.

## Programmatic use

See [feedback follow-through](workspace-feedback.md) for the public issue form
and `workspace follow-up --stdin`. No issue, reply or notification is sent by the CLI.

```js
import { inspectWorkspace } from '@mnstry/atelier/workspace'

const before = inspectWorkspace('checkpoint')
const comparison = inspectWorkspace('changes', { input: before })
const report = inspectWorkspace('verify', { expected: before.binding })
```

The experimental synchronous API accepts `cwd`, `project`, `expected` and operation-specific `target`, `id`, `question` or `input`. `contribute`, `follow-up` and `acceptance` accept only `input`. CLI `--stdin` accepts one UTF-8 JSON value up to 128 KiB. `--json` emits `atelier-workspace/experimental-v1` for reports. Checkpoints always emit `atelier-workspace-checkpoint/experimental-v1`. Check `ok`, issues and coverage, not just exit status. `verify` exits 1 for blocking mechanical findings in this knowledge profile. Incomplete or failing acceptance observations, unsupported impact, unavailable integration previews and unavailable requested retrieval also exit nonzero. Other inspections can successfully describe an incomplete setup. Invalid arguments or mismatched checkpoints fail. Never publish the output as a public projection.
