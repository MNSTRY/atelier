# RFC-0001: Knowledge constraints, structural diagnostics and edit-time feedback

- **Status:** Accepted
- **Author:** Erik Desrosiers
- **Created:** 2026-11-30
- **Target surface:** Core | Contracts | Harnesses | Adapters

## Summary

Atelier lets a workspace declare a domain layer in its knowledge plan:
concepts, and directed relation mappings between them. Today that layer is
reported on but never enforced. This RFC adds enforcement in four separately
shippable phases: structural diagnostics for the native graph, a new
constraints contract that a workspace opts into, a harness-neutral edit-time check, and an experimental standards projection.
Every phase is additive. No existing contract is widened, no existing
workspace changes verdict without opting in, and no committed artifact changes
bytes.

## Motivation & Problem

A common pattern for agent safety is to keep a probabilistic model inside a
loop and put logical checks on each hand-off: the model proposes, a rule layer
written in the domain's own vocabulary decides. Atelier already works this way
for semantic operations (proposed, accepted and activated assertions are
separate states) and for cross-domain boundaries. Three gaps remain.

**Gap 1: declared relation mappings are advisory.** `inspectKnowledgePlan`
(`src/knowledge/plan.mjs`) uses each mapping `{predicate, from, to}` only to
count matching edges. A declared edge between concept-tagged records that
matches no mapping for its predicate produces no error and no warning. To
reproduce: initialize the `knowledge-workspace` template, add a declared edge
whose endpoints carry concept tags that no mapping for that predicate pairs,
and run `atelier knowledge check`. The status stays `structurally-valid`.

**Gap 2: the required-direction rule is existential only.** The plan warns
when a mapping has no matching edge anywhere. It cannot say "every record
about a decision needs an `evidences` edge from a record about evidence".
That per-record rule is the one adopters ask for first.

**Gap 3: the native graph accepts shapes that are almost always mistakes.**
`validateKnowledgeGraph` checks the predicate vocabulary and that targets
resolve. It accepts a relation from a record to itself, a cycle in
`supersedes`, `depends_on` or `belongs_to`, and a record that is superseded
yet still `active`.

**Gap 4: an agent learns about a violation at commit time, not edit time.**
The shipped gates are git hooks. `atelier graph --check` cannot serve as an
edit-time check because it compares the rebuilt graph with the committed
artifact, so it fails on every unsynced edit regardless of validity. Boundary
content checks read the git index, so they do not see an unstaged write.

## Proposed Design

### Design rules that apply to every phase

1. **No widening.** `atelier-knowledge-plan@v1` is closed at every level and
   has no `ext` container. This RFC does not add fields to it. New declarations
   live in a new contract.
2. **Refusals are never carried in `ext`.** `ext` members must be ignorable. A
   constraint that an older consumer silently skips is not a constraint.
3. **Reported beside the graph, never inside it.** The graph artifact embeds
   its diagnostics, and its bytes are a determinism contract. Findings from
   this RFC are returned by a separate call and printed by the CLI. They never
   enter the artifact, so no committed file changes on upgrade.
4. **Pinned rule files stay byte-identical where possible.** Knowledge Health
   pins the digests of `src/knowledge/plan.mjs`, `src/knowledge/context.mjs`,
   `src/graph/graph.mjs`, `src/graph/knowledge-graph.mjs` and the plan schema
   (`src/knowledge-health/rule-identity.mjs`). New logic goes in new modules.
   Where a pinned file must change, the phase names the rule-identity
   regeneration and profile bump as a deliverable.
5. **Concept tags are aboutness.** A `concept:` tag says what a record is
   about. It does not make the record an instance of a business entity. Every
   constraint here is a constraint over record tags and declared edges, and the
   documentation and any projection must say so.
6. **One validator.** Each rule has one implementation. Every consumer that
   claims conformance calls it.

### Phase 1: structural diagnostics (no new contract)

A new module, `src/graph/structure.mjs`, exports
`inspectGraphStructure(graph)`. It returns findings and changes nothing.

| Finding id | Condition | Default |
| --- | --- | --- |
| `self-relation` | A declared edge whose source and target are the same record, any predicate | warning |
| `relation-cycle` | A cycle among declared edges of one predicate (`supersedes`, `depends_on` or `belongs_to`), reported once per group of mutually reachable records with its sorted member ids | warning |
| `superseded-active` | A record with `status: active` that is the target of a declared `supersedes` edge from another `active` record | warning |

- `atelier graph` prints these beside the graph, as it does for ignored
  sidecars. Exit codes do not change. `graph.counts.diagnostics` does not
  change.
- `related`, `supports`, `evidences`, `implements` and `contradicts` are not
  checked for cycles. Mutual `related` links are ordinary navigation.
- External relation targets have no node and are skipped.
- Tier: `beta`, as a new `./graph/structure` export. The existing `./graph`
  export resolves to a pinned rule file and is not edited; the CLI wiring
  lives in `src/commands/graph.mjs`.

Promotion of any finding to an error is out of scope. It would need its own
RFC with evidence from real workspaces.

### Phase 2: the constraints contract

A new contract, `contracts/atelier-knowledge-constraints.v1.schema.json`
(`atelier-knowledge-constraints@v1`), closed at every level with the standard
`ext` container. A workspace opts in by committing `knowledge-constraints.json`
beside its project config, or by passing `--constraints FILE`. The project
config contract is closed, so the binding is by file presence and not by a new
config key. A workspace without the file behaves exactly as today.

```json
{
  "schema": "atelier-knowledge-constraints@v1",
  "plan": { "sha256": "<digest of the bound knowledge plan bytes>" },
  "scope": { "statuses": ["active"] },
  "predicates": [
    { "predicate": "evidences", "closure": "closed", "untagged": "refuse", "external": "unevaluated" }
  ],
  "required": [
    { "id": "decision-needs-evidence", "relation": "evidence-evidences-decision", "end": "to", "min": 1 }
  ],
  "limits": [
    { "id": "one-current-limit", "relation": "policy-depends-on-limits", "end": "from", "max": 1 }
  ],
  "exclusive": [
    { "id": "inspection-or-equipment", "concepts": ["inspection", "equipment"] }
  ]
}
```

**Binding.** `plan.sha256` pins the plan bytes, with CRLF line endings read
as LF so a checkout under `core.autocrlf` binds to the same plan. If the plan
changes, the constraints file is stale and the check refuses until it is
re-bound; the stale message names the current digest. This keeps a constraint
from silently applying to a redefined concept.

**`predicates[].closure: "closed"`.** For that predicate, the union of the
plan's mappings is the allowed set. A declared edge in scope whose endpoint
concept tags match none of them is a violation. A predicate not listed stays
open, as today. `related` cannot be closed: the schema excludes it, because
the documentation defines it as navigation.

**`required`.** For the named plan relation, every in-scope record at the
named end must take part in at least `min` matching declared edges. This is
the per-record form of the existing required-direction warning.

**`limits`.** For the named plan relation, a record at the named end may take
part in at most `max` matching declared edges, counted as distinct records at
the other end. A limit applies to one mapping. It is not a limit on the
predicate as a whole, and the documentation must not describe it as one.

**`exclusive`.** The listed concept tags may not appear together on one
record. This is a statement about tags on a record. It is not a claim that the
underlying concepts are disjoint in the world. A document that legitimately
discusses two concepts should carry both tags and the workspace should not
declare them exclusive.

**Explicit dispositions.** The schema requires each closed predicate to state:

- `untagged`: `refuse` or `allow`. Applies when an endpoint carries no concept
  tag from the plan. There is no default; an unstated disposition is a schema
  error. Without this, removing a tag would evade the rule.
- `external`: `unevaluated` or `refuse`. An external relation target has no
  local node and no tags. `unevaluated` reports the edge in a separate count.
  The edge is never reported as held. The document as a whole can still be
  `satisfied` (every evaluated edge held), so consumers read the counts.

**Scope.** `scope.statuses` names the record statuses evaluated. Records
outside it are neither violations nor counted toward `min` or `max`. The
finding output always reports how many records and edges were out of scope,
so narrowing scope is visible.

**Other fixed semantics.**

- A record with several concept tags is evaluated once per tag. It satisfies a
  closed predicate if any tag pairing matches a mapping.
- Unclassified records and non-Markdown records are untagged for this purpose
  unless their sidecar or front matter carries tags.
- Personal-workspace overlays are not evaluated. A private annotation never
  becomes a shared-source violation, and an overlay cannot satisfy a shared
  requirement.
- In a composed workspace, the constraints file applies to the repositories
  the bound plan covers and no others.
- Evaluation order is fixed (schema, then plan binding, then references, then
  rules) and findings are sorted by code, constraint id, predicate, record id
  and target, so output is byte-stable.

**Implementation.** A new module, `src/knowledge/constraints.mjs`, exports
`validateKnowledgeConstraints` and `inspectKnowledgeConstraints({plan, constraints, graph})`.
`plan.mjs` is not edited.

**Consumers.** The same function is called from:

- `atelier knowledge check`: violations are errors, exit code 1.
- `atelier knowledge context` and `evaluate`: when a constraints file is
  bound and not satisfied, the command prints a notice on standard error.
  Standard output and the exit code are unchanged. The label is not a packet
  field because the context packet measures its own bytes against its budget
  and is pinned by Knowledge Health; a field would need a packet v2. Blocking
  retrieval on a constraint failure would turn a diagnostic tool into an
  outage.
- `atelier boundary check`: runs the constraints check when the workspace has
  opted in, so the installed pre-commit and pre-push hooks cover it.
- Knowledge Health: a new assessment profile. The existing
  `source-qualified-required-direction/r1` profile and its pinned files are
  untouched.

Tier: `experimental` for one minor release, then `beta` with a migration note.
A closed predicate is a refusal, so the experimental label must be printed
when the check runs.

**Change control.** An agent that hits a refusal must not be able to clear it
by editing the rule in the same change without review. The current boundary
policy contract has no notion of a review-requiring path, so this phase must
specify the mechanism before it ships. The minimum is that the check reports
"constraints or plan changed in this change" as its own finding whenever
either file differs from the comparison base, so a reviewer always sees it.

### Phase 3: a harness-neutral edit-time check

The edit-time check is a property of Atelier, not of any agent host. Atelier
ships one command with a stable machine contract. Any caller can run it after
files change: an agent harness hook, an editor task, a file watcher, a CI
step, or a person at a terminal. Atelier does not know or care which.

**Building blocks**, all additive:

| Command | Behavior |
| --- | --- |
| `atelier graph --validate` | Build in memory, run graph validation, Phase 1 and (if bound) Phase 2. Write nothing. Do not compare against the committed artifact. Exit 1 only on errors. |
| `atelier boundary check --working-tree` | Run content, path and placement checks over changed tracked and untracked files in the working tree, not the index. |
| `atelier boundary check --offline` | Never resolve the actor over the network. If no explicit actor and no local match exists, report `actor-unresolved` instead of calling out. |

`--offline` also becomes available as a project config setting so a workspace
can make it the default.

The two `boundary check` building blocks were withdrawn before release; see
Decision 6. `check --changed` composes graph validation, Phase 1 and Phase 2
only, and boundary rules stay with the pre-commit hook.

**The neutral entry point.** `atelier check --changed [--paths-from FILE | --stdin] --json`
composes the three building blocks, always offline and never writing.

- **Input.** Optional changed paths, one per line, from a file or stdin. With
  no paths, the command derives the changed set from the working tree itself.
  Paths are data: they are validated against the project root and never
  passed to a shell. The input carries no host-specific event format.
- **Output.** A closed result contract, `atelier-check-result@v1`: a verdict
  (`ok`, `findings`, `refused`), finding ids, severities, counts, and the
  paths of affected files limited to the changed set. It never contains
  source text, full reports, or findings about files outside the changed set;
  those are summarized as a count. The output may be handed to a hosted
  model, so it is a disclosure surface and gets the same review as an egress
  change.
- **Exit codes.** `0` ok, `1` findings at error severity, `2` the check could
  not run. These are contractual.
- **Authority.** The command reports. It runs after a write and cannot undo
  one. The git hooks and CI remain the enforcement authority, and they call
  the same validators.

**What Atelier claims, and what it does not.** Atelier claims the command and
its result contract, proven by its own tests on every supported platform.
Atelier does not claim that any particular harness invokes it. Wiring is the
host's side of the boundary, as the architecture reference already requires:
installation, host loading and exercise are separate proofs.

**Wiring guidance.** One host-neutral guide describes the three things any
harness integration must do: call the command after file-changing actions,
pass changed paths as data, and return the bounded result to the agent as
feedback. The guide names no vendor as required. The bundled operating skills
(which already ship per host family) instruct the agent to run the command
itself after editing governed files, so the check works on a harness with no
hook mechanism at all. Example hook wirings for specific harnesses may be
added to `examples/` as each is actually exercised; an example is labelled
with the host and version it was run on and is not part of the contract. A
harness with no example is not "unsupported": the command and the skill
instruction still apply.

**Binary resolution.** Guidance and examples resolve the Atelier binary from
the project's pinned install, never through on-demand package resolution.

Performance is an acceptance criterion, not an assumption: the phase ships
with a measured time for `atelier check --changed` on the bundled fixtures and
a stated ceiling above which the guide recommends running it per task rather
than per edit.

### Phase 4: experimental standards projection

A separate optional module at `experimental` tier with its own output
contract. It is not an extension pack: pack loading never executes code. A
pack may carry mapping data that the module reads.

- **Native predicates are the lossless default.** Every edge is emitted in an
  Atelier namespace. Standard terms are added beside it only where the mapping
  table marks them applicable.
- **Mapping table.**

| Native | Standard term | Condition |
| --- | --- | --- |
| `supersedes` | `dcterms:replaces` | Always. The inverse is never emitted. |
| `depends_on` | `dcterms:requires` | Only when the workspace declares the dependency functional. |
| `belongs_to` | `dcterms:isPartOf` | Only for containment. Not for role or group membership. |
| `related` | `dcterms:relation` | Always. Not `skos:related`, which is symmetric and ranges over concepts. |
| `evidences`, `implements`, `supports`, `contradicts` | none | Atelier namespace only. |

- **Concepts.** Each plan concept becomes a `skos:Concept` with its
  definition. A tagged record links to it with `dcterms:subject`. It is never
  typed as the concept.
- **Concept alignment.** An optional mapping file lets a workspace align a
  concept to an existing public term with `skos:exactMatch` or
  `skos:closeMatch`. This is a statement about the concept, not about records.
- **Provenance.** Attribution is exported as caller-asserted. Atelier does not
  authenticate authorship, and the projection must not imply that it does.
- **Shapes.** A constraints file can be compiled to SHACL. The native
  validator is normative. The compiled shapes are labelled non-normative until
  a parity fixture set shows both produce the same verdict on every case,
  including alternative mappings, scoped counts and unevaluated external
  targets.
- **Context.** The JSON-LD context is inlined. The output never references a
  remote context.
- **Filtering.** The projection passes the existing audience filter and
  disclosure rules before serialization.
- No RDF library is added. The output is written as plain JSON.

### How this preserves the existing guarantees

- **Fail-closed boundaries:** unstated dispositions are schema errors; stale
  plan bindings refuse; external targets are never reported as satisfied.
- **Offline conformance:** every check runs locally. `--offline` removes the
  one network call on the boundary path for the new binding.
- **Zero undocumented egress:** the only new outbound surface is the check
  result, which a caller may hand to a hosted model. It is bounded by a closed
  contract and documented as above.

## Compatibility & Migration

**Does this widen a closed schema outside `ext`?** No. The plan schema, the
export contract, the extension-pack contract and the sidecar contract are not
edited. One new contract is added in each of Phases 2, 3 and 4; new contracts
are admissible under the compatibility gate.

**Affected consumer classes.**

| Class | Effect |
| --- | --- |
| CLI and workspace adopters | Phase 1 adds printed warnings; JSON outputs and exit codes are unchanged. Phases 2 and 3 add opt-in files and flags. |
| Contract and template receivers | Two new schemas. The `knowledge-workspace` template gains an example constraints file that is not bound by default. |
| Desktop and local-service hosts | None unless they call the new functions. |
| Branded distributions, web hosts, host-bound adapters | None. |

**Upgrade path.** Upgrade the package. Nothing changes until a workspace adds
a constraints file. Recommended adoption order: run Phase 1 warnings and fix
what they show; add a constraints file with `required` rules only; close
predicates one at a time.

**Rollback path.** Delete the constraints file. The
workspace returns to current behavior with no data change. Removing a
harness's wiring removes the edit-time feedback and nothing else.

**Known gap closed by this RFC.** The plan schema lives under `templates/`,
outside the `contracts/` hygiene scan and the compatibility corpus. Phase 2
registers the plan schema and the new constraints schema in the corpus so the
gate covers both.

**Out of scope.** The `offers` and `offer` terms in `atelier-export@v1` need a
v2 contract. That is a separate RFC.

## Security & Disclosure Review

- **Network:** none added. `--offline` removes one.
- **Subprocesses:** none added to the kit. Callers invoke the pinned
  `atelier` binary.
- **File-system writes:** none. Every new check is read-only. `--validate`
  exists specifically so a check can run without writing the artifact.
- **Disclosure:** the check result (Phase 3) and projection output
  (Phase 4). Both are bounded and filtered as described. Both need an
  evidence-backed defensive review before release, per `AGENTS.md`.

**Regression tests, all with invented fixtures built on the equipment-loans
starter:**

- Phase 1: positive and negative case per finding; cycle reported once;
  external targets skipped; graph artifact bytes identical before and after;
  exit code unchanged.
- Phase 2: unmapped edge under a closed predicate refused; alternative mapping
  accepted; untagged endpoint under each disposition; external target reported
  as unevaluated; archived record out of scope and counted; multi-tag record;
  `required` and `limits` boundaries; `exclusive` co-occurrence; stale plan
  binding refused; overlay records ignored; a workspace with no constraints
  file produces byte-identical output to the previous release; Knowledge
  Health `r1` assessment still passes with unchanged pins.
- Phase 3: `--validate` writes nothing and passes on a valid unsynced edit;
  `--working-tree` sees an unstaged violation; `--offline` makes no network
  call (asserted with a blocked resolver); `check --changed` accepts paths from
  stdin and a file, rejects paths outside the project root, writes nothing,
  and its result validates against the closed contract and contains no path
  outside the changed set; the same invocation is exercised from a plain
  shell, a git hook and a generic subprocess harness to prove no host
  assumption.
- Phase 4: mapping direction; no inverse emitted; no remote context; audience
  filter applied; SHACL parity fixtures.

## Alternatives Considered

- **Add `enforce`, `max` and `disjointWith` to plan v1.** Declined. It widens a
  closed contract, older consumers reject the plan outright, and it trips the
  Knowledge Health rule-identity pin.
- **Carry constraints in project `ext`.** Declined. `ext` is must-ignore, so
  an older consumer would skip the rule silently.
- **Cut plan v2.** Viable, and may follow once the constraint shape has
  settled. A separate contract lets the shape be tried without migrating every
  plan.
- **Adopt an RDF store and an OWL reasoner.** Declined. Git and readable files
  are the source of record. Open-world inference concludes that two
  conflicting records are the same thing where Atelier needs a refusal. It
  would also add a dependency chain the kit avoids on purpose.
- **Open `kg.relations` to domain verbs.** Declined. The closed native
  vocabulary is what keeps graphs comparable across workspaces. Qualified
  meaning stays in assertion records.
- **Write inferred edges into the graph artifact.** Declined. It breaks the
  determinism contract.
- **Multi-hop retrieval presented as transitivity.** Deferred. Reachability is
  not entailment, and expanding context changes evaluation results. It needs
  its own design with named predicates, depth and budget.
- **Project the plan's governance prose as machine-readable permissions.**
  Deferred. The fields are free text that grants no authority. A structured
  export could be read as a grant that nobody made.
- **A host-specific hook template as the deliverable.** Declined. It would tie
  the guardrail to one vendor's event model, which changes over time, and
  leave every other harness without the check. The neutral command works
  everywhere a process can be run.
- **Pre-write prevention.** Declined as a claim. Some harnesses can veto a
  tool call, but none can see every way a file gets written. Post-write
  feedback plus the existing commit gate is the honest pairing.

## Decisions

1. `scope.statuses` is required. A default would hide the choice that decides
   whether archived records can evade a rule.
2. A violated constraints binding labels `knowledge context` and `evaluate`
   output and never blocks it. No opt-in to blocking in this version.
3. Phase 3 is harness-neutral. Atelier names no required agent host.
4. Phase 1 has no per-workspace silencing. Its findings are warnings that do
   not change exit codes. Revisit only if a finding is promoted to an error.
5. For the experimental release, change control for Phase 2 is the reported
   "rule changed in this change" finding. A real review-requiring path in the
   boundary policy is a condition of promoting the constraints contract to
   `beta`, and needs its own RFC because it changes a stable contract.
6. Phase 3 does not judge boundary placement rules at edit time. A
   working-tree snapshot built with `git add` on a copied index runs the
   repository's filters and hooks, touches split-index storage, and honours
   `assume-unchanged`, so it can neither promise to write nothing nor judge
   every changed file. The pre-commit hook keeps enforcing boundary rules on
   the staged change, unchanged. A non-executing snapshot needs its own RFC.

## Open questions

None at present. The question whether the context packet could carry a label
was settled by putting the label on standard error.

## Implementation status

- **Phase 1:** implemented.
- **Phase 2:** implemented: the contract and validator; `atelier knowledge
  check`; `atelier boundary check` and the pre-commit hook (wired through the
  command layer, because the boundary core may not import knowledge modules);
  the standard-error label for `knowledge context` and `evaluate`; and the
  staged "rules changed" and "constraints removed" warnings, and the staged
  "rules unstaged" error when a rule file differs from the index (or the plan
  is untracked while the constraints are tracked). Deferred to the promotion
  to `beta`, each for a stated reason:
  - **Pre-push check.** The pushed commit is not the working tree, and the
    graph builder reads files, not Git trees. Judging a pushed range needs a
    non-executing tree reader, the same problem Decision 6 defers. Every
    commit made with hooks installed has already passed the pre-commit check,
    and `atelier knowledge check` in CI covers the rest.
  - **Knowledge Health profile.** A profile carries a pinned rule identity
    and a supplier qualification. Pinning an `experimental` contract would
    freeze it before its shape has settled.
  - **Compatibility corpus entry for the plan schema.** The constraints
    contract is registered. The knowledge plan schema lives in the template
    and is pinned by Knowledge Health, so moving it into the corpus is a
    change to a stable contract's home and needs its own change.
  - **Example in the `knowledge-workspace` template.** Opt-in is by file
    presence, so a template copy would opt every new workspace into an
    experimental refusal. The example lives in
    `docs/reference/knowledge-constraints.md` instead.
- **Phase 3:** implemented: `atelier graph --validate`, `atelier check
  --changed` (graph, structure and constraints; see Decision 6) with the
  `atelier-check-result@v1` contract, the host-neutral guide, and the skill
  instruction. The check writes nothing: its one Git call lists changes with
  optional locks and lazy fetching off. Deviations: an error outside the
  changed set still fails the check, with its count and code shown but not its
  file; a finding that names no file is always shown; a finding about several
  records names only the changed ones; and shown messages carry no machine
  paths. No timing ceiling has been measured yet.
- **Phase 4:** deferred until an outside consumer needs the standards
  projection. Phases 1 to 3 deliver the guardrails without it.
