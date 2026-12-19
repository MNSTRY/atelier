# MNSTRY Atelier

**Turn a Git repository into a governed knowledge graph.**

Define what your files mean, enforce which sources may cross boundaries, and
give people, agents, and tools a bounded view of the work. Git remains the
source of record. Your files remain plain text. The authoring runtime remains
local, with zero telemetry and Apache-2.0 licensing.

- **Current package:** `@mnstry/atelier@0.5.2` (Node.js 22 or 24)
- **Stability & contracts:** [stability manifest](contracts/stability-manifest.v1.json) · [contract stability](docs/reference/contract-stability.md) · [security & egress limits](SECURITY.md)
- **Release history:** [CHANGELOG.md](CHANGELOG.md)
- **Ways to help, if you like:** [Reciprocity](#reciprocity)

## Start with the work you already have

From a trusted project, use its local executable. `atelier workspace status`
checks the selected root without building the graph. `atelier workspace discover`
connects declared work, repeated inputs and retrieval gaps to possibilities for
human review. Ask your assistant “What could I do with this work that I am not
doing today?” or “What would need reconsidering if this decision changed?”
The bundled `atelier-workspace` skill guides that conversation. Installation
alone does not load a skill or prove that a host will use it.

No project yet? Compare supplied activity labels without changing the repository.
See [Understand and sustain a workspace](docs/guides/workspace.md) for the
read-only CLI, private inputs, integration preview and return checks.

Use [practice development](docs/guides/workspace-practice.md) to compare options
against the person's goals and constraints, [fresh-session trials](docs/guides/workspace-acceptance.md)
to check what the assistant actually does, and [voluntary feedback](docs/guides/workspace-feedback.md)
to follow an invented example from a question to a resolution.

Start a [private check-in with one message](docs/guides/workspace.md#invite-someone-with-one-message).
The updated package includes the assistant's instructions for setup and review.
The [private retrospective](docs/guides/workspace.md#run-a-private-retrospective)
uses only permitted evidence available to the assistant. The CLI can prepare
recipient-specific notes and local mail compose links. It never opens a mail
client or sends feedback. Any mail action belongs to the participant or their
separately authorized host and can expose the sender's identity.

## Try it locally

Create a disposable synthetic workspace, compile its deterministic knowledge
graph, project its local review surface, and watch the export boundary enforce
itself offline:

```bash
npm install --save-dev @mnstry/atelier@0.5.2
npx mnstry-atelier init --fixture=sample-workspace --target ./sample
npx mnstry-atelier graph --project ./sample/atelier.project.json
npx mnstry-atelier project --project ./sample/atelier.project.json
npx mnstry-atelier dev --project ./sample/atelier.project.json
```

Verify an export offline, and see a public export referencing a private source
refused fail-closed:

```bash
# Valid synthetic export -> accepted: true, importable: false
npx mnstry-atelier dry-run ./node_modules/@mnstry/atelier/fixtures/atelier-export/sample-studio-offer.v1.json

# Public export referencing a private source -> refused (non-zero exit)
node -e "
  const fs = require('node:fs');
  const doc = JSON.parse(fs.readFileSync('./node_modules/@mnstry/atelier/fixtures/atelier-export/sample-studio-offer.v1.json', 'utf8'));
  doc.provenance.sourceNodes[0].audience = 'private';
  fs.writeFileSync('./invalid-export.json', JSON.stringify(doc, null, 2));
"
npx mnstry-atelier dry-run ./invalid-export.json
```

`npx` runs the binary installed in `./node_modules/.bin`, so install the scoped
package first. Keep the `@mnstry/` scope: the unscoped npm package `atelier` is
unrelated. Inside an installed workspace, the shorter `atelier` command is also
available.

## Why Atelier

Important bodies of work often begin as files: methods, research, programs,
policies, editorial systems, or product knowledge. A folder can hold that work,
but it cannot explain what each file is, how the pieces relate, who may see
them, or whether the whole is ready to use.

The Atelier adds that missing layer without taking the work away from you:

- A **steward** shapes a coherent system without surrendering it to a
  proprietary database.
- A **team** collaborates through explicit roles, handoffs, and disclosure
  boundaries.
- A **person or agent** receives the right context and capabilities for the
  task, without receiving the entire repository.
- A **toolmaker** builds a specialized or commercial distribution on the graph,
  contracts, validators, and projections instead of inventing a new source of
  truth.

MNSTRY built the Atelier for a demanding case: a living body of methodology
that must stay legible, internally connected, privacy-aware, and usable across
many interfaces. Methodology authoring is one application of the system, not
its definition or ceiling.

See the [responsibility architecture](docs/reference/architecture.md) for Inquiry,
Knowledge Stewardship, [Phronesis — practical judgment](docs/reference/phronesis.md),
Creation and Delivery, Capability Stewardship, Reflection, Interaction and
Coordination. See [GraphMark](docs/reference/graphmark.md),
[portable template profiles](docs/reference/template-profile.md),
[personal workspaces](docs/guides/personal-workspace.md),
[graph workspaces](docs/guides/graph-workspace.md),
[shared UI primitives](docs/reference/ui-primitives.md),
[database extensions](docs/guides/extensions.md), and the
[Knowledge Health workshop](docs/knowledge-health/quickstart.md) for specific
capabilities. Documented subprocess and egress-scanner limits live in
[SECURITY.md](SECURITY.md#subprocess-and-egress-scanner-limits).

## From files to a working system

Start with a question that changes useful work. The
[knowledge setup workflow](docs/start/knowledge-setup.md) supplies an editable ontology
plan, a fictional starter, and CLI checks that connect concepts to questions.
`atelier knowledge context` selects complete, source-linked evidence within a
byte budget; `atelier knowledge evaluate` compares lexical and graph retrieval
without provider calls. A passing check is structural evidence; useful answers
and efficient token usage still need measurement in real work.

For local-harness authoring, see [durable coauthor sessions](docs/reference/coauthor-session.md),
[skill stewardship](docs/guides/skill-steward.md),
[capability stewardship](docs/guides/capability-stewardship.md),
[learning from feedback](docs/guides/learning.md),
[progressive local ingestion](docs/guides/ingestion.md), and
[immutable intake and guide contracts](docs/reference/intake-and-guides.md).

```text
files you own
    ↓ declare identity, type, audience, and relationships
ontology-governed graph
    ↓ apply contracts, policies, and readiness rules
governed projections
    ├── local review
    ├── bounded agent context
    ├── collaboration and disclosure
    └── specialized tools and commercial distributions
```

## What authoring looks like

Enrollment is deliberately small. A source file declares its identity, type,
audience, and relationships in front matter:

```markdown
---
title: Breath practice
summary: A simple preparation practice.
tags: []
kg:
  id: example:breath-practice
  type: document
  status: active
  audience: public
  relations:
    belongs_to: example:flagship-program
---

# Breath practice

Let the exhale become slightly longer than the inhale.
```

The file is still Markdown. Git still records its history. The declarations
let the Atelier resolve one canonical identity, validate its declared shape,
connect it to neighboring work, and decide where it may
travel.

When a source format cannot carry front matter, a sidecar can provide the same
declarations. The graph does not require every source to become Markdown.

From there, one source can inform a human-readable review page, a session-bound
context envelope for an agent, or structured input to another tool. These are
interfaces to the same governed repository, not copies that quietly drift apart.

## Rules travel with the work

The ontology is not only a vocabulary. It is an enforcement surface. Contracts
define valid shapes, policies govern movement and disclosure, readiness rules
make completion testable, and validators fail closed when a boundary cannot be
proven.

<!-- atelier:block:audience-visibility:start -->
The `audience` field in the header is the load-bearing word. It declares who
a source is written for — `public`, `team`, `operator`, `staff`, `private`,
or `sensitive` — and the machinery downstream refuses to let material travel
further than its audience allows. Runtime and export `visibility` is a
separate vocabulary (`private`, `shared`, `platform`, `public`) describing
runtime exposure, and the validators reject every crossing between the two.
Above all: a public export that references a source whose audience is not
public is refused. That check is fixture-pinned and mutation-tested —
deleting its enforcement fails tests, not documentation.
<!-- atelier:block:audience-visibility:end -->

That distinction matters whenever several interfaces share one body of work.
A public site, an internal review tool, and an agent session can all use the
same graph while receiving different, mechanically checked projections.

## Readable by people, checkable by machines

A governed file is plain text with a small header. The text is the author's:
they open, read and correct it with no tool between them and the words. The
header is the machine's: what the file is, who it is written for and what it
depends on, compiled by the builder into the graph. The graph check refuses a
header that names a node which does not exist (configured external targets
aside), and an agent follows the same
lines to every file declared to depend on it. One artifact is both the human
record and the machine index, versioned by Git, diffable line by line, and
portable by copying the folder that holds the record and its history.

## One working surface

The day-to-day surface is the coding harness you already use, Claude Code,
Codex or another coding harness, opened on the repository with the Atelier's
skills installed in the workspace. Behind it sits the projection served from your files, and
beyond it whatever systems you connect through the harness. From one
conversation an agent reaches the local files, the projected pages, and your
connected tools. The files are yours. The package supplies the graph, the
checks and the pages. The harness supplies the model, the tools and the
conversation.

Skills carry the workflows an agent runs: opening a source, guiding an
authoring session, running a readiness review, keeping the public boundary.
They are delivered from the package as an audited set of skill files,
installed into the workspace by a plan whose content digest is confirmed
before it applies, and pinned by a lock, so the installed skill files are known
and reviewable. Whether a given harness discovers and follows them is separate
evidence. Enforcement never rests in a skill. Where they are wired into the
commit path or CI, the graph check, the boundary guard and the export validator
run whether or not an agent followed its instructions, and they fail closed. See
[Co-authoring with agents](docs/guides/co-authoring.md) for the loop this makes
reliable, and [Describing the Atelier](docs/maintainers/describing-the-atelier.md) for
the judgment behind these sentences.

## The system beneath it

### 1. The repository becomes an ontology

The project manifest tells the Atelier where sources live and which boundaries
govern the workspace. Source declarations establish typed nodes and relationships. The
graph command resolves those declarations into a deterministic index that can
be queried, validated, rendered, and extended.

This is what makes a collection of files behave like a system while remaining
portable. The repository contains both the knowledge and the terms needed to
interpret it.

### 2. Rules can refuse

A useful rule must do more than advise. The Atelier checks schema validity,
relationship integrity, audience boundaries, readiness protocols, and export
contracts. Invalid or ambiguous states produce a failing command instead of a
best-effort publication.

Because the checks are local and versioned with the work, the repository can
prove its state in CI, on a laptop, or inside a larger toolchain.

Repositories that may contribute to a public or shared surface can add a
private, ignored disclosure denylist and scan either the tracked tree or the
exact staged index:

```bash
npx mnstry-atelier disclosure check --staged
```

The built-in structural pass catches machine-local paths, key material, and
secret-shaped assignments. A client-aware verdict additionally requires the
private denylist; the command fails closed when it is absent unless
`--structural-only` is chosen explicitly. Denylist patterns and matched text
never belong in the shared repository.

### 3. Collaboration becomes governed disclosure

Collaboration is not equivalent to giving every participant every file. The
Atelier models audience, runtime visibility, roles, and capability envelopes
as separate concerns. A projection can therefore disclose the material needed
for a task while withholding material outside that boundary.

This creates a shared language for human handoffs, agent sessions, reviews,
and eventual managed delivery. The open package validates the declared
boundary; it does not silently make access decisions on your behalf.

### 4. The local runtime serves people and agents

`atelier dev` exposes a loopback-only review surface backed by the compiled
graph. The library exposes the same project, graph, validation, and projection
primitives to code.

Consumer-owned authoring or review services that need a separate durable
lifecycle follow [the managed local-service contract](docs/reference/local-services.md).
That contract standardizes process ownership, private local state, and browser
recovery without putting a tenant's service details into Atelier.

The shipped agent model is intentionally bounded: the Atelier can assemble
session context, capability envelopes, and proposed changes, but it does not
apply those proposals or grant direct write access. It is a local context and
control layer that another interface can build on, not an autonomous editor.

The separate headless repository supervisor can observe one explicitly
enrolled Git repository, fetch and fast-forward it, and prepare a bounded
commit plan. A commit still requires an exact user confirmation and an
unchanged re-observation; the loopback browser receives no apply endpoint.
See [Atelier Sync: headless repository supervisor](docs/guides/atelier-sync.md).

### 5. The repository can power another product

The CLI is one interface. The package is also a library, and its contracts are
published artifacts. A tool can use the repository as its durable source of
truth, compile the graph, select an audience-safe projection, and present a
purpose-built experience without reimplementing the governance model.

That tool may be private, open source, or commercial. Apache-2.0 permits all
three. Conformance to the public Atelier contracts does not require a MNSTRY
account or service.

Read [the design document](docs/reference/design.md) for the five-part architecture and
[the ontology](docs/reference/ontology.md) and
[contract-stability policy](docs/reference/contract-stability.md) for the stable
boundaries.

## Build your own tool on it

Use the CLI when a shell command or CI gate is enough. Use the library when the
Atelier is the substrate beneath a custom interface:

```js
import {
  buildGraph,
  resolveProjectConfig,
} from '@mnstry/atelier'

const project = resolveProjectConfig({
  cwd: process.cwd(),
  argv: ['--project=./atelier.project.json'],
})
const graph = buildGraph(project)

if (graph.errors.length > 0) throw new Error(graph.errors.join('\n'))
console.log(graph.nodes)
```

Interfaces that need the same control grammar as Atelier's generated tooling
can import the additive UI subpath. The stylesheet contains no brand copy or
publication semantics; map its `--system-control-*` properties to the
consumer's own theme:

```js
import {
  atelierControlStyles,
  renderActionGroup,
} from '@mnstry/atelier/ui'

const navigation = renderActionGroup([
  { label: 'Library', href: '/library/' },
  { label: 'Concepts', href: '/concepts/' },
], { label: 'Browse the workspace' })
```

See [`contracts/stability-manifest.v1.json`](contracts/stability-manifest.v1.json)
for each export's stability tier (`stable`, `beta`, or `experimental`) and pin
the exact version in production toolchains. [Distribution contracts](docs/guides/distributions.md) explain
how a governed subset can be packaged for another surface without widening its
audience.

The [advisory decision contract](docs/reference/decisions.md) gives hosts bounded
choice, score and boolean questions with evidence references and recorded
uncertainty. `@mnstry/atelier/decisions` validates these records offline.
The host supplies optional provider execution and retains authorization;
an assessment carries proposal-only authority.

## Capabilities alongside your existing tools

<!-- atelier:block:capability-stewardship:start -->
Atelier's Skill Steward can govern portable capabilities alongside a person's
existing skills and tools. A capability package describes the useful outcome,
its procedures, requirements, evaluation evidence and limits. Each repository
chooses exact release pins, aliases and whether to reference, manage, customize
or retire it.

The local foundation verifies complete package contents, prepares an exact
adoption plan, preserves previous bundles, and refuses collisions and local
drift. Repository host profiles keep placement explicit. Cross-repository status
shows each adopter's own state; one repository's update never implies another's
acceptance.

Installation, host discovery and successful exercise are separate evidence.
Content-free observations can guide improvement, and draft graph records keep
provenance connected to adoption and outcomes. Publisher authentication, live
host evaluation and human acceptance require their own evidence. This source
capability has shipped as the `capability` command since 0.2.0-alpha.13.
<!-- atelier:block:capability-stewardship:end -->

See [capability stewardship](docs/guides/capability-stewardship.md) for the operating guide.

[Governed Impeccable design guidance](docs/reference/impeccable.md) is included as
a sealed capability template in this source candidate and subsequent releases.
It preserves 24 command routes and 62 rule identities for source-bound reports
and proposals. Discover it with `atelier architecture entry Impeccable`; adopt an
exact release through capability stewardship. Engine execution, source writes
and actual host loading require their own bindings and evidence.


## Discovery and research

<!-- atelier:block:inquiry-harnesses:start -->
Discovery Harness and Research Harness share a local inquiry history. Discovery
frames questions and competing explanations; Research returns source captures,
verified assertions, contradictions and new questions. Immutable references keep
each assessment and decision connected to the exact evidence it used.

The open foundation includes qualitative assessments, explicit elicited odds,
a simple Bayesian rate model, evidence-family checks, withdrawal tracking and
reviewable graph proposals. Numerical results remain conditional on the declared
model and evidence. They grant no execution or publication authority.

Each harness is available as a portable capability package alongside existing
skills. Skill Steward governs its version and repository adoption. Provider
execution, hosted collaboration and specialized proprietary methods can use the
same handoff and evidence contracts through separately authorized adapters.

The architecture catalog calls the workflow Discovery Harness and resolves
Discovery Engine as its historical alias. The immutable bundled v1 readiness
pack retains its Discovery Engine title, identifiers and original digest, so
existing release locks can use the governed upgrade path without a separate repin.
<!-- atelier:block:inquiry-harnesses:end -->

See [Discovery and Research Harnesses](docs/guides/inquiry-harnesses.md) for the local workflow.

## Where the Atelier stops

The open package owns repository-side structure and proof. A managed runtime
may consume a conformant export, but that is a separate system with a separate
trust boundary.

| The local Atelier does | A managed runtime may do |
| --- | --- |
| Parse sources and sidecars | Authenticate participants |
| Compile and query the graph | Resolve live authorization |
| Validate contracts and relationships | Persist runtime state |
| Enforce export audience boundaries | Deliver governed experiences |
| Generate local review and agent context | Record consent and operational events |
| Check offline conformance | Decide optional admission |

### Claims you can verify

<!-- atelier:block:claims:start -->
This package makes three promises. None of them asks for your trust — each
one names the command that proves it.

**There is no silent egress; every network path is named.** There is no
telemetry, update check, crash reporting, or model provider path in the package.
The optional vault API adds explicit host-bound artifact uploads and reads; it
is never activated by local authoring commands. Its injected storage, database
and identity SDKs may use the network and require separate hosted qualification. The exceptions are explicit: `boundary check` and
`upgrade` (including `--dry-run` and `--apply`) may invoke `gh api user` only when
an operated private-domain repository needs owner attribution, no explicit selector or `GITHUB_ACTOR` was supplied, and no
configured Git email maps to an actor. Shared-only boundary checks skip derived
identity lookup. Invalid explicit selectors are refused without fallback;
platform logins must uniquely match declared login mappings. Repository identity
checks may invoke `gh api repos/...` to resolve a canonical GitHub identity.
Those authenticated requests use your own `gh` credentials. Recorded repository
identities let identity checks keep working when the provider is unavailable.
See `docs/start/install.md` for the full attribution precedence and mode semantics.
Explicitly enrolled Atelier Sync may also run bounded Git fetches
for observation/reconciliation and one non-force push only when the exact
reviewed commit plan requested and confirmed it, no earlier local commit is
waiting to be published, and HEAD still names the verified commit object. Sync
never uses the network actor fallback, follows tags, or recursively publishes
submodule refs.

The explicitly invoked maintainer rehearsal
`src/knowledge-health/proof/rehearse.mjs` uses
`src/knowledge-health/proof/common.mjs` to run `npm view`, `npm install` and
optional `npm pack` against `https://registry.npmjs.org`. These commands can use
the public package registry. The rehearsal uses empty consumer npm configuration
and a disposable install/cache; installation uses `--ignore-scripts`. It is a
maintainer proof command, not an automatic local authoring or conformance
operation, and it calls no model provider. Its `npm ls` reads the consumer
dependency tree. This disclosure does not authorize a registry rehearsal or
publication.

The local authoring HTTP client
refuses non-loopback URLs, the served pages authorize no external origin, and
release audit scans every executable or markup file in the exact `npm pack`
inventory for egress primitives. The standalone gate also scans executable and
markup files under `src/`, `bin/`, `scripts/`, `templates/`, `examples/`, and
`skills/`. Two limits worth stating plainly: the egress control does not
interpret data-only `.json` or `.md` files, and it does not model
`child_process`; the `gh`, enrolled Git and explicit maintainer `npm` paths above
are documented subprocess exceptions rather than scanner detections:

```bash
npm run egress:check
```

**Compatibility is checked by machinery, not memory.** Documents valid
against the pinned baseline contracts (`contracts/compat-baseline.json`) stay
valid: every change is checked bidirectionally against the baseline tags'
validators and historical fixtures, and schema widening outside `ext`
containers is refused by a schema-vs-schema differ that resolves local `$ref`
targets and sibling keywords. Breaking changes require a new contract version
and a recorded migration. Known limit: the differ inspects JSON Schema
constraints (including local `$ref` targets) rather than external remote
references or custom runtime semantic rules outside JSON Schema — fixture
tests cover those semantic checks:

```bash
npm run contract:compat
```

**Conformance works offline, forever.** Validating a document against the
published contracts needs this package and nothing else — no account, no
service, no network:

```bash
atelier dry-run ./atelier-export.json
```

`docs/reference/continuity.md` records the distribution commitments behind these
claims, including the perpetual Apache-2.0 grant on every tagged release you
receive.
<!-- atelier:block:claims:end -->

### What it will not do

<!-- atelier:block:will-not-do:start -->
- It does not write to a MNSTRY runtime database.
- It does not import, provision, publish, or send project content to a MNSTRY
  managed runtime.
- Conformance remains offline. Local CLI network access is limited to the documented
  `gh` actor-resolution fallback and explicitly enrolled Atelier Sync Git
  operations: bounded fetch for observation/reconciliation, and non-force push
  only when the exact reviewed commit plan requested and confirmed it, no
  earlier local commit remains unpublished, and HEAD still names the verified
  commit object; Sync does not use network actor fallback, follow tags, or
  recursively publish submodule refs.
- Optional vault adapters use explicitly injected host SDKs and transports. The
  host owns their network access, authentication and infrastructure; importing
  the kit does not create a service or make a network request.
- It does not execute model-assisted analysis or any model provider.
- It does not include client project content.

These limits are the design. An authoring tool for private material earns
trust by what it refuses to be able to do.
<!-- atelier:block:will-not-do:end -->

### Conformance and admission

<!-- atelier:block:conformance-admission:start -->
The Atelier export format is MNSTRY's format, offered openly.

**Anyone can check a document against the published contracts, forever,
offline.** The contracts, fixtures, and dry-run validator all ship in the
package, so conformance needs no account, no network, and no MNSTRY
involvement.

Admission is a narrower, opt-in decision: whether a MNSTRY governed runtime
accepts a document for delivery to the people it serves. That is what
admission buys — delivery through a runtime that enforces consent and
visibility at serve time — and it takes the form of a signed MNSTRY
attestation against criteria this package publishes (`docs/reference/attestation.md`).
The criteria are public, the checker is private, and the rejection message
is part of the contract. You can build on the Atelier without ever talking
to MNSTRY, and a document MNSTRY declines can still be fully conformant.
<!-- atelier:block:conformance-admission:end -->

## Install and go deeper

Node.js 22 (22.18.0 or later) or Node.js 24 (24.13.1 or later) is required.
Pin the exact version in production toolchains:

```bash
npm install --save-dev @mnstry/atelier@0.5.2
```

Start with [independent setup](./docs/start/independent-start.md) or
[installation and first run](./docs/start/install.md). The
[documentation index](./docs/README.md) organizes the maintained guides,
API and architecture references, and maintainer controls.

## Status and command reference

Current package: `@mnstry/atelier@0.5.2`.

`@mnstry/atelier` is in its `0.x` series: contracts and `stable`-tier exports
are enforced by compatibility gates, while `beta` and `experimental` exports
may still evolve before `1.0.0`. Pin the exact version in production toolchains.

```text
atelier init
atelier adopt
atelier setup
atelier graph
atelier project
atelier build
atelier dev
atelier generated check
atelier config check
atelier extension-pack
atelier distribution check
atelier egress check
atelier boundary
atelier readiness
atelier export
atelier context flow
atelier support bundle
atelier feedback
atelier contribute
atelier announcements
atelier attestation
atelier promote
atelier upgrade
atelier lock
```

Run `atelier --help` or `atelier <command> --help` for the current flags. The
full command behavior is also covered by the package's executable tests.

## Reciprocity

If Atelier has helped you, a [star on GitHub](https://github.com/MNSTRY/atelier)
can help others find it. Your GitHub account may be publicly associated with
the project. You can also share it with a colleague, tell us what didn't
work, show a reusable discovery with an invented example, suggest an
improvement, or help someone else without telling us.

Nothing is owed. Using Atelier and getting help don't depend on participating.
Run `atelier contribute` for offline options, or read [how to give back and
what we owe you in return](docs/guides/reciprocity.md).

## Contributing and license

Issues and questions are welcome. Outside pull requests are not open yet.
See [the contribution agreement](https://github.com/MNSTRY/atelier/blob/main/CONTRIBUTING.md).
MNSTRY Atelier is released under [Apache-2.0](./LICENSE).

## Experimental hosted vault contract

An optional [private artifact vault service](docs/reference/vault-service.md) supplies a
provider-independent ownership boundary and explicit Vercel/Cloudflare storage
bindings. It is not enabled by local CLI commands. Hosting adapters can perform
network I/O only when explicitly installed and invoked by a consuming host.
Browser identity integration and hosted acceptance remain unqualified.

## Experimental Obsidian projection

An opt-in projection publishes readable, linked notes of an enrolled workspace
into a vault outside every repository, keeps them current, and preserves every
edit made in the editor before anything is republished. A body edit is applied
to its source manually or under a scoped policy the user installs; anything
structural stays a copy-only proposal. Atelier never commits to Git for it.
It is disabled unless a project enables it, and it is proven on one platform
and one app version. Every vault it publishes carries
[Atelier's own Obsidian plugin](docs/reference/obsidian-plugin.md), which Obsidian asks
you to trust once per vault; it shows whether the view is current, writes
nothing, and talks only to the local maintenance service, and the projection
works the same without it. Read [what it does and its known limits](docs/guides/obsidian.md),
the [contract](docs/reference/obsidian-contract.md) and the
[maintenance service](docs/reference/local-services.md) before relying on it. The
package subpaths are `@mnstry/atelier/obsidian` and
`@mnstry/atelier/obsidian/*`.

<!-- atelier:block:learning-harnesses:start -->
## Knowledge and Build Harnesses

Knowledge Harness supports establishing, developing, evaluating, curating and
activating a body of knowledge. Ingestion is one entry point alongside original
writing, observation, research and build results. Contributions retain their
domain revision, provenance, uncertainty and owner-reported review history.

Build Harness records bounded objectives, exact candidates, artifact dependencies,
attempts and distinct verification gates. Its coordination proposal can be read
by Fabric or another adapter. The shared harness contract connects these workflows
to Discovery, Research and Skill Steward without replacing their domain records.

These are local, provider-neutral capabilities, shipped since 0.2.0-alpha.13.
Handoffs preserve exact pins, and explicit source snapshots reveal corrections
that require downstream reconsideration. Graph outputs remain draft proposals.
Recorded acceptance is not authenticated authority, and local checks do not prove
research quality or recipient acceptance. Hosted execution remains adapter-owned.
<!-- atelier:block:learning-harnesses:end -->

Read the [Knowledge and Build Harness guide](docs/guides/learning-harnesses.md) for the complete local learning cycle.

The [research quickstart](docs/start/research-starter-quickstart.md) explains how to use
a supplied candidate packet with existing tools and skills. See
[Trackables](docs/reference/trackables.md), [Interaction and Reflection](docs/reference/interaction-and-reflection.md)
and [Coordination](docs/reference/coordination.md) for portable runtime profiles and host obligations.

The optional [knowledge workspace](docs/guides/knowledge-workspace.md) connects
onboarding, ontology modeling, evidence deepening, application, and outcome
learning with shared private coauthor sessions for people and agents.

The [public workshop profile](docs/knowledge-health/quickstart.md) uses the existing Knowledge host to retain ordinary drafts and one copy-only source-owner handoff as a local proposal.
