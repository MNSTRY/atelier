# RFC-0001: Knowledge constraints, structural diagnostics and edit-time feedback

- **Status:** Draft
- **Author:** Erik Desrosiers
- **Created:** 2026-11-30
- **Target surface:** Core | Contracts | Harnesses | Adapters

## Summary

Atelier lets a workspace declare a domain layer in its knowledge plan:
concepts, and directed relation mappings between them. Today that layer is
reported on but never enforced. This RFC adds enforcement in four separately
shippable phases: structural diagnostics for the native graph, a new
constraints contract that a workspace opts into, non-writing check modes with
an agent-host feedback binding, and an experimental standards projection.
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
| `relation-cycle` | A cycle among declared `supersedes`, `depends_on` or `belongs_to` edges, reported once per cycle with its ordered member ids | warning |
| `superseded-active` | A record with `status: active` that is the target of a declared `supersedes` edge from another `active` record | warning |

- `atelier graph` prints these beside the graph, as it does for ignored
  sidecars. Exit codes do not change. `graph.counts.diagnostics` does not
  change.
- `related`, `supports`, `evidences`, `implements` and `contradicts` are not
  checked for cycles. Mutual `related` links are ordinary navigation.
- External relation targets have no node and are skipped.
- Tier: `beta`, under the existing `./graph` export.

Promotion of any finding to an error is out of scope. It would need its own
RFC with evidence from real workspaces.

### Phase 2: the constraints contract

A new contract, `contracts/atelier-knowledge-constraints.v1.schema.json`
(`atelier-knowledge-constraints@v1`), closed at every level with the standard
`ext` container. A workspace opts in by committing a constraints file and
naming it in its project config. A workspace without one behaves exactly as
today.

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

**Binding.** `plan.sha256` pins the exact plan bytes. If the plan changes, the
constraints file is stale and the check refuses until it is re-bound. This
keeps a constraint from silently applying to a redefined concept.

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
  It is never reported as satisfied.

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
- Evaluation order is fixed and findings are sorted by id, then record id, so
  output is byte-stable.

**Implementation.** A new module, `src/knowledge/constraints.mjs`, exports
`validateKnowledgeConstraints` and `inspectKnowledgeConstraints({plan, constraints, graph})`.
`plan.mjs` is not edited.

**Consumers.** The same function is called from:

- `atelier knowledge check`: violations are errors, exit code 1.
- `atelier knowledge context` and `evaluate`: when a constraints file is
  bound and violated, the packet carries `constraints: "violated"` beside the
  existing fields. Retrieval still runs; it is labelled, not blocked. Blocking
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

### Phase 3: non-writing check modes and an agent-host feedback binding

New CLI surface, all additive:

| Command | Behavior |
| --- | --- |
| `atelier graph --validate` | Build in memory, run graph validation, Phase 1 and (if bound) Phase 2. Write nothing. Do not compare against the committed artifact. Exit 1 only on errors. |
| `atelier boundary check --working-tree` | Run content, path and placement checks over changed tracked and untracked files in the working tree, not the index. |
| `atelier boundary check --offline` | Never resolve the actor over the network. If no explicit actor and no local match exists, report `actor-unresolved` instead of calling out. |

`--offline` also becomes available as a project config setting so a workspace
can make it the default.

**The binding.** A template for one named agent host, shipped through the
existing instruction-adoption and capability binding inventory, that runs
`graph --validate` and `boundary check --working-tree --offline` after the
agent writes files. Its documented classification is **guidance**:

- It runs after the write. It reports and asks for repair. It does not prevent
  a write, and the documentation must not say it does.
- The git hooks and CI remain the enforcement authority.
- Output is bounded: finding ids, counts and the paths of files the agent
  itself touched. It does not forward full reports, source text, or findings
  about files outside the edit. Hook output returns to a hosted model, so it
  is a disclosure surface and gets the same review as an egress change.
- Tool-supplied paths are validated and never interpolated into a shell.
- The Atelier binary is resolved from the project's pinned install, never
  through on-demand package resolution.
- Supported host and minimum version are named. Every other host is listed as
  "unsupported: diagnostics only", with no workaround suggested.

Performance is an acceptance criterion, not an assumption: the phase ships
with a measured full-validate time on the bundled fixtures and a stated
ceiling above which the binding documents itself as unsuitable.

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
- **Zero undocumented egress:** the only new outbound surface is hook output to
  an agent host, which is bounded and documented as above.

## Compatibility & Migration

**Does this widen a closed schema outside `ext`?** No. The plan schema, the
export contract, the extension-pack contract and the sidecar contract are not
edited. One new contract is added in Phase 2 and one in Phase 4; new contracts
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

**Rollback path.** Remove the constraints binding from project config. The
workspace returns to current behavior with no data change. Removing the
agent-host template removes the feedback binding.

**Known gap closed by this RFC.** The plan schema lives under `templates/`,
outside the `contracts/` hygiene scan and the compatibility corpus. Phase 2
registers the plan schema and the new constraints schema in the corpus so the
gate covers both.

**Out of scope.** The `offers` and `offer` terms in `atelier-export@v1` need a
v2 contract. That is a separate RFC.

## Security & Disclosure Review

- **Network:** none added. `--offline` removes one.
- **Subprocesses:** none added to the kit. The host template invokes the
  pinned `atelier` binary.
- **File-system writes:** none. Every new check is read-only. `--validate`
  exists specifically so a check can run without writing the artifact.
- **Disclosure:** agent-host hook output (Phase 3) and projection output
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
  call (asserted with a blocked resolver); hook output contains no path outside
  the edited set.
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
- **A pre-write hook.** Considered for Phase 3. It can stop some tool calls but
  cannot see arbitrary shell writes, so it would promise coverage it lacks.
  Post-write feedback plus the existing commit gate is the honest pairing.

## Open questions

1. Should `scope.statuses` default to `["active"]` or be required? This draft
   requires it.
2. Should a violated constraints binding ever block `knowledge context`, for a
   workspace that asks for that explicitly?
3. Which agent host and minimum version does Phase 3 name first?
4. Does Phase 1 need a per-workspace way to silence a known, intended cycle?
5. Is a reported "rule changed in this change" finding enough change control
   for Phase 2, or does the boundary policy need a real review-requiring path?
