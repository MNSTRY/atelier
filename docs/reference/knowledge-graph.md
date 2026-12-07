# MNSTRY Atelier Knowledge Graph

The Atelier Knowledge Graph is the shared, local, Git-backed representation of
project source material: source nodes, evidence, relationships, diagnostics and
projection readiness. It is not a taxonomy or runtime retrieval.

Knowledge Stewardship is the broader responsibility governing knowledge inclusion
and applicability. [Phronesis — practical judgment](phronesis.md) draws on this
graph and contributes through the existing Knowledge review and activation
routes. It creates no separate graph, store or canonical authority. Structural
graph checks do not establish semantic acceptance, wisdom or a universal score.

For setting up useful domain concepts and testing whether the graph helps answer
work questions, follow [knowledge setup](../start/knowledge-setup.md). It builds on this
canonical source graph and keeps domain concepts, source types, semantic
acceptance, and runtime authority distinct.

## Source Rules

- Markdown documents may use front matter. A document with no `kg` block is
  represented as `unclassified`, assigned the fail-closed `private` audience,
  and reported diagnostically rather than silently treated as governed.
- Non-Markdown sources use adjacent `.kg.json` sidecars.
- Once a Markdown `kg` block exists, `kg.id` and `kg.audience` are required;
  empty, partial, and malformed declarations are blocking errors.
- `kg.visibility` is invalid in local source metadata.
- Declared relations emit semantic edges.

## Source formats

The graph has one canonical classification engine in
`src/graph/knowledge-graph.mjs`; the older `graph.mjs` surface is a compatibility
adapter over it, not a second classifier. Markdown front matter is the only inline metadata
format the kit reads, and every other file becomes a first-class node through
an adjacent `<file>.kg.json` sidecar
(`contracts/knowledge-source-sidecar.v1.schema.json`). This is how any format
— json, yaml, csv, images, arbitrary binaries — joins the census without
atelier ever parsing the foreign format itself.

Two census rules follow:

- Document extensions (`.md`, `.html`, `.pdf`, `.docx`) are always sources.
  Non-Markdown documents *demand* a sidecar and fail closed without one.
- Any other file *opts in* by carrying a sidecar. Without one it is simply not
  knowledge-graph material — no error, no node. A sidecar whose adjacent asset
  is missing is still an orphan error either way.

A sidecar that Git ignores cannot enroll a file. Membership asks whether the
sidecar is *visible* in tracked state, not whether it exists on this disk: an
untracked, ignored `<file>.kg.json` is machine-local, so obeying one mints a
node — with whatever audience it declares, up to `public` — that appears in no
tracked file and on no other machine. The refusal runs both ways: an ignored
sidecar enrolls nothing and describes nothing, so a document-extension asset
whose only sidecar is ignored still fails closed with the ordinary
missing-sidecar error, which is the verdict a clean checkout reaches anyway.
Refused sidecars are named — a warning, `ignored-sidecar`, on `buildGraph`'s
`ignoredSidecarWarnings(project)` and on the workspace builder's
`ignoredSidecars`, printed by `atelier graph` — because dropping them silently
is what let the injection through. They are reported *beside* the graph and
never inside it: `buildGraph`'s return value is written verbatim as the
artifact, and a machine-local observation there would churn committed bytes
per machine, which is the failure the ignore filter exists to prevent.

The sidecar branch is binary-safe by construction: the asset's bytes are never
read. Identity, audience, and relations all come from the sidecar, so
audience-based projection filtering, disclosure diagnostics, and the repo
boundary guard treat a sidecar-described binary exactly like a Markdown
document.

Why the kit does not parse yaml (or csv, or anything else): the zero-dependency
trust posture. Node ships no yaml parser, and pulling one in — or hand-rolling
parsers for every format an adopter might commit — widens exactly the supply
chain and attack surface the kit exists to keep auditable. Declared metadata in
a schema-checked JSON sidecar is the trust boundary. Richer format adapters
that derive metadata from asset contents belong to extension packs
(`atelier-extension-pack.v1`), not the kit core.

## A worked example

The policy below is invented to show the shape. Once a body of work is
authored, a policy file looks like this:

```
policy/expenses/approval.md
---
title: Expense approval policy
summary: Version 3 of who approves an expense claim, with the limits it depends on.
tags: [policy, expenses]
kg:
  id: example:policy:expense-approval
  type: document
  status: active
  audience: team
  relations:
    depends_on: [example:limits:expense-approval-v3]
---
## Rule 4
A claim up to the team limit needs one approver, the claimant's lead.
A claim over the team limit also needs the department head.
A claim over the department limit also needs the finance lead.
A claim without a receipt is held: neither approved nor refused.
```

The limits live in their own file. The file itself is data a product reads:

```
policy/limits/expense-approval-v3.json
{ "version": 3, "limits": { "team": 500, "department": 5000 }, "holdWhenReceiptMissing": true }
```

A sidecar beside it makes it a governed node, so the relationship between
rule, limits and test cases is declared rather than remembered:

```
policy/limits/expense-approval-v3.json.kg.json
{
  "schema": "mnstry.source-sidecar@v1",
  "asset": "expense-approval-v3.json",
  "title": "Approval limits, version 3",
  "summary": "Amount limits and the missing-receipt hold for the expense approval policy.",
  "tags": ["policy", "limits"],
  "kg": {
    "id": "example:limits:expense-approval-v3",
    "type": "manifest",
    "domain": "example",
    "lifecycle": "active",
    "status": "active",
    "audience": "team",
    "relations": {
      "implements": ["example:policy:expense-approval"]
    }
  }
}
```

A sidecar carries `lifecycle` as well as `status` because the sidecar
contract requires both; Markdown headers carry `status` alone.

The test cases are a third source, a table of sample claims with the approvals
they need, declared as evidence for the limits:

```
policy/cases/expense-approval-v3.md
---
title: Test cases, expense approval v3
summary: Sample claims with the approvals each one needs under version 3.
tags: [policy, cases]
kg:
  id: example:cases:expense-approval-v3
  type: evidence
  status: active
  audience: team
  relations:
    evidences: [example:limits:expense-approval-v3]
---
| Claim | Receipt | Approvers |
| --- | --- | --- |
| 500 | yes | lead |
| 1800 | yes | lead, department head |
| 9000 | yes | lead, department head, finance lead |
| 300 | missing | none yet; held |
```

From those headers the builder compiles three edges: the policy depends on the
limits, the limits implement the policy, and the test cases evidence the
limits. Ask an agent to revise Rule 4 and it follows those edges from the
policy to the limits it depends on, and from the limits to the test cases that
evidence them, then revises the affected files and runs the graph check against
the result. The graph check refuses a header that names a node which does not
exist, apart from configured external targets; what an export may include
across audiences is stated in the README's audience-visibility block.

To try it: the first line inside each fence above is the file's path relative
to the workspace's `content/` directory, not part of the file. Copy a
`fixtures/projects/sample-workspace`, save the lines after each path line as
that file under `content/` (so the policy lands at
`content/policy/expenses/approval.md`), then run
`atelier graph --project ./atelier.project.json` from the copy. With all four
files present the graph builds with no diagnostics, its edges include the
three above, and
`atelier graph --check` passes against the result. Remove the limits `.json`
and the build is refused: the sidecar has no asset (`sidecar has no matching
source asset`), and the two headers that name the limits no longer resolve.
Point the policy's `depends_on` at an id that does not exist and the build is
refused (`declared depends_on target ... was not found`).

## Census Rules

Graph and projection walks skip git-ignored paths. A committed artifact must
describe the repository, not one machine's working tree — if `.mnstry-local/`,
support bundles, editor scratch, or OS junk enter the census, every machine
produces different bytes for the same commit and multi-machine workspaces
rebase-conflict on every sync.

The check is one batched `git ls-files --others --ignored --exclude-standard
--directory` per repository root, not a per-file `git check-ignore`, which is
too slow to survive contact with a real workspace.

The project can also scope the census from its tracked config:
`setup.include` and `setup.exclude` in `atelier.project.json` are path
patterns relative to the config's folder, and a path outside that scope is
treated exactly like a Git-ignored one (no node, no sidecar demand, no orphan
error, no link or embed target). A sidecar follows its source. The scope is
tracked for the same reason ignored paths are skipped: every machine must walk
the same files. The rules and the decision behind them are in
[install](../start/install.md#scoping-what-the-graph-reads).

`atelier enroll documents` writes the sidecar the census demands of every
non-Markdown document that has none, as the smallest classification that
lets the graph pass (audience `private` unless `--audience` says otherwise and
the boundary policy allows it). It reads the same census as `atelier graph`,
never changes an existing sidecar, and never changes a source.

Repository *discovery* is deliberately not filtered this way: a git folder that
appears in the workspace is an explicit decision for the operator to make (see
the `external` repo kind), not something to drop silently.

Determinism is a tested contract. `test/graph-determinism.test.mjs` builds
twice, plants git-ignored junk between builds, and fails if any committed
artifact changes a byte. It also asserts the planted paths really are ignored,
so a dropped `.gitignore` pattern fails loudly rather than passing while the
churn quietly returns.

### Open decision: one writer

Determinism guards the trigger, not the underlying shape. Committing generated
artifacts and rebuilding them on every machine on every tick is inherently
collision-prone: any nondeterminism that slips back in — a new census input, a
Node version difference, a timestamp — reproduces the churn, and a machine that
cannot fast-forward keeps publishing its own build, which is self-sustaining.

The durable fixes are one-writer postures: generate in CI only, or stop
committing projections and build them on demand. This is not yet decided. When
the kit formalizes projection workflows for multi-machine adopters, one of those
should become the documented default, with committed artifacts treated as the
single-machine special case.

## Structural diagnostics

`atelier graph` also inspects the built graph for three shapes that are almost
always mistakes, and prints each as a warning:

| Code | Reported when |
| --- | --- |
| `self-relation` | A declared relation points back to the record that declares it. |
| `relation-cycle` | Declared `supersedes`, `depends_on` or `belongs_to` relations lead from a record back to itself. Reported once per group of mutually reachable records, per predicate. |
| `superseded-active` | A record is `active` and another `active` record declares that it supersedes it. |

These are warnings only. They change no exit code and refuse nothing, and
`atelier graph --check` passes or fails exactly as before. Like ignored-sidecar
warnings, they are reported *beside* the graph and never inside it, so the
committed artifact keeps the same bytes. Mutual `related`, `supports`,
`evidences`, `implements` and `contradicts` links are ordinary and are not
reported. An external relation target has no local record and is skipped.

Programmatic callers use `inspectGraphStructure(graph)` from
`@mnstry/atelier/graph/structure` on the value `buildGraph` returns.

## Source Origin and Strict Link Checks

Markdown records may optionally declare `kg.origin` in front matter using the
closed vocabulary: `human-authored`, `collected-reference`, `machine-summary`,
`machine-metadata`, `human-decision`, or `unknown`. This is an unverified
self-declared provenance assertion (not cryptographic proof of authorship);
omitted origins default to `unknown` via `resolveNodeOrigin(node)`.
`atelier knowledge context --question "..." --origins LIST` filters retrieval to
records matching the comma-separated origin list (blank entries are refused),
records the normalized filter in `filters.origins` and `coverage.filteredByOrigin`,
and reports any eligible `supersedes` edge whose superseding source was excluded
under budget-bounded `filteredSupersessions` (with `coverage.staleSupersededWarning`
and `coverage.filteredSupersessionsUnlisted` when truncated). Non-Markdown v1
sidecars (`mnstry.source-sidecar@v1`) remain closed and do not carry `kg.origin`.
Note that `origin` carries two distinct vocabularies across graph records: node
`origin` names source provenance (`SOURCE_ORIGINS`), while canonical edge `origin`
names link provenance (`'declared'` vs `'ordinary-link'`).

Passing `--strict-links` to `atelier graph` or `atelier graph --validate` fails
closed (exit 1) when local inline Markdown links, reference-style Markdown links,
or wikilinks report `link-target-unresolved`, `link-target-outside-enrolled-roots`,
`link-target-ambiguous`, `link-href-malformed`, `link-source-not-utf8`, or
`link-exceeds-scanner-limit` in the same canonical build. Ordinary links must
resolve to enrolled documents; non-Markdown assets must use embed syntax (`![]()`
or `![[]]`). Scanner bounds are measured in UTF-16 code units (inclusive: 999
UTF-16 code units for link labels, 4,096 UTF-16 code units for destinations, and
1,024 UTF-16 code units for inline titles); closed non-fragment links
exceeding any bound emit `link-exceeds-scanner-limit` rather than being silently
ignored. The scanner implements a sub-quadratic (`O(N log N)` overall due to
binary-searched multi-segment offset mapping and final occurrence sorting, with
amortized linear scanning per block) CommonMark 0.31.2 Appendix A Phase 1 ->
Phase 2 + GFM §4.10/§5.3 block-structure and inline link scanner (recognizing
LF, CRLF, and standalone CR line endings while retaining exact original UTF-16
source offsets). Phase 1 tracks a real container stack (`blockquote` and `list`
frames with monotone tab-exact column advancement per CommonMark §2.2, §5.1,
§5.2, and §5.3 and O(1) blank-line list-run jumps across nested quote/list
frames), strips leading §4.7 link reference definitions from paragraphs,
records first-list-paragraph GFM §5.3 task-list checkboxes (inspecting a lazy
second line only when the first line holds `[ ]`/`[x]`/`[X]` with no trailing
text, covering empty-item next-line and multiline task items while keeping
non-interrupting `2. [x]` and terminal `- [x]` as references), and emits clean
logical inline blocks with container prefixes and continuation indentation
stripped. Mutual block ownership covers fenced code blocks and HTML block types
1–7 per CommonMark §4.6 (at root, inside list items, and inside block quotes,
with their bodies unscanned; same-container type-7 HTML tags never interrupt an
open paragraph — even a definition-only one — matching CommonMark.js and
micromark, while an O(1)-amortized incremental check permits an outdented lazy
type-7 tag to open an HTML block when the unmatched inner container held only
complete §4.7 definitions, keeping that block inside the unmatched inner
container so the next outdented line closes it rather than swallowing following
links, matching micromark), GFM §4.10 tables (at root and inside list items and
block quotes, giving interrupting list markers precedence over table delimiters,
keeping an accepted table header row out of definition extraction, enforcing
header indent `<= 3`, delimiter/cell matching, capping emitted body cells at the
header column count, and terminating tables on type-7 HTML, list markers, and
4-space indented code), ATX/Setext headings after open paragraphs, thematic
breaks, and consecutive or multi-line §4.7 reference definitions (multi-line
labels up to 999 logical characters with CommonMark 0.31.2 §6.3 Unicode
CaseFolding label normalization intentionally keeping dotless `ı` U+0131
distinct from `I` — differing on purpose from `markdown-it`, `micromark`, and
`commonmark.js`, which fold `ı` to `I` via `.toUpperCase()` — next-line
destinations, multi-line titles, empty `<>` destinations per CommonMark Example
200, unangled destinations with balanced parentheses, first-definition label
reservation before destination-limit filtering, and stopping stripping on
overlong >999-unit root labels so visible inline links remain scannable).
Phase 2 runs a single left-to-right pass over each logical inline block (mapping
U+0000 NUL to U+FFFD per CommonMark §2.3 via shared `normalizeMarkdownNul` while
preserving exact UTF-16 source offsets, with wikilink `targetRange` anchored to
the JS `.trim()`-trimmed target text via shared `normalizeWikilinkTarget` so
leading/trailing Unicode whitespace, surrounding line breaks, and container
prefixes such as `> ` / `- > ` stay outside rewritten target spans; wikilink
targets with literal interior line breaks inside multi-line filenames still
resolve in the graph when enrolled, while contiguous-byte Obsidian
materialization rewrites treat interior line-break splits as outside rewrite
support) using a real CommonMark §6.3 bracket stack
with strictly O(1)-amortized outer-link deactivation across both link and image
frames and §6.4 image alt-text flattening (so outer links wrapping inline or
reference-style images emit both, while links/images/wikilinks nested inside a
resolved image's alt text are suppressed), pre-indexed §6.1 inline code spans,
strictly block-bounded §6.5 URI/email autolinks and §6.6 inline raw HTML
(including `<!` + ASCII letter declarations per CommonMark 0.31.2) with monotone
delimiter cursors and attribute failure memoization, strict §6.3 inline
destinations (angle-bracketed or balanced-parenthesis without unangled spaces,
including empty `<>` / `()` destinations and quoted/multiline titles across
container continuations), full/collapsed/shortcut references (rejecting
whitespace-only second brackets like `[c][\n]`, falling back to shortcuts on
invalid `(` tails such as `[a](note text)` or `[a](#x y)`, and measuring 999
logical-char labels after continuation indentation removal), balanced literal
brackets and nested malformed inner syntax inside outer labels, backslash
punctuation escapes, and Obsidian wikilinks (`[[target]]` / `![[target]]`, which
take precedence over a bare identically named inner shortcut reference
`[target]` while yielding to adjacent inline link destinations `(...)`, defined
reference labels `[ref]`, or adjacent `[` constructs when the complete raw inner
label is a live reference such as `[[a]][]`, `[[a|b]][]`, or
`[[a#Part]][z](./ok.md)`, and never closing across code spans or inline HTML,
using isolated monotone speculative lookahead cursors). Note on GFM §5.3
task-list checkboxes: outdented lazy continuations starting with a standalone
type-7 HTML tag (`- [x]\n<m>`) do not supply task continuation content, matching
`micromark` GFM so `[x]` remains checked as a reference link (whereas GitHub's
server renderer additionally treats `- [x]\nfoo` as a link rather than a
checkbox).
Outside the scanner subset:
4-space indented code blocks (their link-like text remains scanned to preserve pinned
pre-existing behavior, though indented code still participates in Phase 1 block
transitions and closes active GFM tables), reference definitions owned by
containers (explicit container-owned `> [r]: ...` / `- [r]: ...` definitions
participate in block-boundary classification, CommonMark first-definition
label precedence, and inner-reference deactivation of enclosing links, while
their own targets remain excluded from graph edges; 4+-column lazy continuations
inside an unmatched inner container like `> 12345. [c]: <>\n>     [r]: ...` stay
container-owned and excluded without shadowing a subsequent root definition,
whereas root-owned continuation lines and unindented col `<= 3` top-level
definitions immediately following a definition-only container still resolve as
top-level definitions),
Obsidian table-escaped wikilink aliases (`[[note\|alias]]`), and
HTML entity decoding in destinations. Note that Obsidian
materialization closes unclosed root and list-indented fences at EOF, not
unclosed fences inside block quotes or unclosed HTML comments or raw HTML
blocks. Any unrecognized flag exits 2.

## Projection Rules

The graph feeds local views, readiness reports, and dry-run exports. A local
projection may hide or emphasize material for a stakeholder, but it does not
enforce object-level permissions. If enforcement is required, the project must
use Git repo access locally or MNSTRY runtime permissions after import.

## Collaboration Rules

Git authorship is the primary local attribution signal. Actor and harness
annotations are advisory context. Sensitive semantic fields should fail closed
without an explicit review marker, while ordinary authored files can use normal
Git merge/review workflows.

## File Classification

Every file the kit ships or generates belongs to one of three classes, declared
once in the kit manifest's `fileClasses` and resolved through
`classifyPath(path, { repoRole })`:

| Class | Meaning | Safe automated handling |
|---|---|---|
| `source` | canonical, human or agent authored | never discard; conflicts need a human |
| `generated-projection` | rebuilt deterministically every tick | discard and regenerate freely |
| `distributed-runtime-copy` | canonical in ONE repo role, copied into consumers by runtime sync | rederivable in consumers, canonical where it is owned |

A `distributed-runtime-copy` **must** declare `canonicalRepoRole`. This is the
part that cannot be skipped: name-matching alone cannot tell the repo that owns
a file from the repos that merely receive it. A self-repair loop that treats a
runtime copy as authored work wedges the consumer in permanent rebase conflict;
a sync loop that folds it into a plain "generated" list silently destroys
canonical edits in the repo where it is source. The same path therefore resolves
to `source` in its canonical role and `distributed-runtime-copy` everywhere else.

Unclassified paths default to `source`, the fail-closed answer — never discarded.
Later entries win, as in `.gitignore`, so an adopter can narrow a kit default by
appending a more specific pattern.

Adapters must not maintain shadow lists. `test/file-class.test.mjs` asserts the
kit itself keeps no second copy: the graph walker's skip list is derived from the
declaration, and the glob dialect lives in one module.
