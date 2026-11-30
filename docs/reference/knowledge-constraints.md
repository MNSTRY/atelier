# Knowledge constraints (experimental)

A knowledge plan declares concepts and the directed relations between them.
By itself the plan only reports coverage. A constraints document turns chosen
parts of it into rules that `atelier knowledge check` refuses to pass.

Constraints are opt-in. A workspace without a constraints document behaves
exactly as before, and its `knowledge check` output is unchanged. The contract
is `atelier-knowledge-constraints@v1`
(`contracts/atelier-knowledge-constraints.v1.schema.json`), at `experimental`
tier: its shape may change before it is promoted.

## What a constraint is about

A `concept:` tag says what a record is *about*. It does not make the record an
instance of a business entity. Every rule here is a rule over the tags on
records and the edges those records declare. A satisfied constraint does not
establish meaning, truth or permission.

## Opting in

Commit `knowledge-constraints.json` beside `atelier.project.json`. To use
another name, pass `--constraints FILE` to `atelier knowledge check`. A named
file must exist. A symlink is not followed.

To stop, delete the file. Nothing else changes.

```json
{
  "schema": "atelier-knowledge-constraints@v1",
  "plan": { "sha256": "<sha256 of the knowledge plan's bytes>" },
  "scope": { "statuses": ["active"] },
  "predicates": [
    { "predicate": "depends_on", "closure": "closed", "untagged": "refuse", "external": "unevaluated" }
  ],
  "required": [
    { "id": "equipment-needs-inspection", "relation": "loan-check", "end": "from", "min": 1 }
  ],
  "limits": [
    { "id": "one-current-inspection", "relation": "loan-check", "end": "from", "max": 1 }
  ],
  "exclusive": [
    { "id": "equipment-or-inspection", "concepts": ["equipment", "inspection"] }
  ]
}
```

The ids above refer to the invented equipment-loans plan in the
`knowledge-workspace` template.

## The plan binding

`plan.sha256` is the SHA-256 of the knowledge plan's bytes, with CRLF line
endings read as LF. A Windows checkout under `core.autocrlf` therefore binds to
the same plan as a macOS or Linux one. When the file has LF line endings, the
value is what `shasum -a 256 knowledge-plan.json` prints; on any platform, the
stale message names the current digest. If the plan changes, the constraints
are **stale** and the check refuses until someone reviews them against the new
plan and updates the digest. This keeps a rule from silently applying to a concept whose
definition changed.

## Scope

`scope.statuses` lists the record statuses that are evaluated. It is required;
there is no default. A record outside the scope is not a violation, cannot
satisfy a requirement, and does not count toward a limit. The result reports
`recordsOutOfScope` and `edgesOutOfScope` (every declared edge, under any
predicate, with an out-of-scope endpoint) so a narrow scope is visible.

## Rules

**Closed predicate.** For a predicate listed under `predicates`, the plan's
mappings for that predicate are the allowed set. A declared edge whose source
and target tags match none of them is an `unmapped-edge` violation. A record
with several concept tags passes if any pairing matches. A predicate that is
not listed stays open. `related` is navigation and cannot be closed.

Each closed predicate must state two dispositions:

| Field | Values | Meaning |
| --- | --- | --- |
| `untagged` | `refuse`, `allow` | What happens when an endpoint carries no concept tag from the plan. With `refuse`, removing a tag does not evade the rule. |
| `external` | `unevaluated`, `refuse` | What happens when the target has no local record. `unevaluated` counts the edge in `edgesUnevaluatedExternal`. The edge is never reported as held; the document can still be `satisfied`, so read the counts. |

**Required relation.** Every in-scope record at the named `end` of a plan
relation must have at least `min` matching declared edges to distinct in-scope
records carrying the other concept. This is the per-record form of the plan's
existing "required direction" warning.

**Limit.** A record at the named `end` may have at most `max` such partners.
A limit applies to one mapping, not to the predicate as a whole.

**Exclusive tags.** The listed concept tags may not appear together on one
in-scope record. If a document legitimately discusses two concepts, tag it
with both and do not declare them exclusive.

## The result

When a constraints document is bound, `atelier knowledge check` adds one
`constraints` key to its JSON output and prints an experimental notice on
standard error, and the top-level `ok` agrees with the exit code. The key is
absent, and the output unchanged, when nothing is bound.

| `status` | Meaning | Exit code |
| --- | --- | --- |
| `satisfied` | Every evaluated edge and rule held. Edges left unevaluated (`external: unevaluated`, `untagged: allow`) are counted in `counts`, not judged. | unchanged |
| `violated` | `violations` lists each finding with a code, the record, and a message. | 1 |
| `stale` | The document is bound to a different plan. Checked before relation and concept references, so a plan edit reads as stale. | 1 |
| `invalid` | The document cannot be read or parsed, fails the schema, or names an unknown relation or concept. `errors` names the file. The plan result is still reported. | 1 |
| `unevaluated` | The graph itself has errors, so nothing was checked. | 1 |

Violation codes: `unmapped-edge`, `untagged-endpoint`, `external-target`,
`required-missing`, `limit-exceeded`, `exclusive-tags`. Output order is stable.

## Where constraints are checked

| Command | Behavior when a constraints document is bound |
| --- | --- |
| `atelier knowledge check` | Adds the `constraints` result and exits 1 unless it is `satisfied`. Accepts `--constraints FILE`. |
| `atelier boundary check`, including the installed pre-commit hook | Adds each violation, and a stale, invalid or plan-less document, as an error finding, so the check fails. Uses `knowledge-constraints.json` and `knowledge-plan.json` beside the project config. |
| `atelier knowledge context`, `atelier knowledge evaluate` | Print a notice on standard error when the constraints are not satisfied. Standard output and the exit code are unchanged: these tools are how you investigate a violation, so they are never blocked. |

With `--staged`, `atelier boundary check` also warns when the change stages an
edit to `knowledge-constraints.json` or `knowledge-plan.json`
(`knowledge-rules-changed`), or deletes `knowledge-constraints.json`
(`knowledge-constraints-removed`). A warning does not fail the check. It makes
a change that clears a violation by editing the rule visible to whoever reviews
it. A workspace with no constraints document gets no new findings, even when it
edits its plan.

Because the check reads the rule files from the working tree, a tracked rule
file whose working-tree copy differs from the staged one (edited or deleted
but not staged) is an error with `--staged` (`knowledge-rules-unstaged`):
stage or restore it so the rules judged are the rules being committed. The
comparison is Git's own (`git ls-files -m -d`), so it follows `core.autocrlf`
and `core.filemode`: a mode-only change counts, as it does in `git status`,
and a rule file flagged `skip-worktree` or `assume-unchanged` is not compared.
CI judges the committed rules either way. Under a
pre-commit hook, the index the hook names is used only when the hook is
committing the repository that holds the project config.

## What is not covered yet

- The pre-push hook (`atelier boundary push-check`) does not evaluate
  constraints. Run `atelier knowledge check` in CI if a violation must block a
  merge.
- The boundary check evaluates the working tree, not the staged snapshot, as
  the existing graph checks do.
- There is no Knowledge Health profile for constraints.
- Personal-workspace overlays are not evaluated.

## Programmatic use

`@mnstry/atelier/knowledge/constraints` exports `validateKnowledgeConstraints`,
`readKnowledgeConstraints` and `inspectKnowledgeConstraints`. The inspector is
pure: it reads its arguments and returns a report.
