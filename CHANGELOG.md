# Changelog

## 0.5.2

### Added
- `atelier workspace check-in` locates the installed workspace skill and prepares read-only setup previews for the selected assistant. A private retrospective can search up to three questions together while keeping questions and sources out of aggregate feedback.
- The Codex and Claude workspace skills guide a private retrospective across permitted conversations, decisions and actual results. The agent can complete authorized setup in the same request.
- `atelier workspace retrospective` compares a previous checkpoint, groups dated observations by week and reuses the workspace review checks. `retrospective-feedback` separately previews selected aggregate fields in memory. Neither operation sends data.
- A retrospective can check the managed Codex or Claude profile on disk. `atelier workspace feedback-note` prepares separate, editable private notes and optional mail compose links. No destination is built in. Only an Atelier note can include selected aggregate metrics.

## 0.5.1

### Changed
- The bundled Codex and Claude workspace skills now offer a small example when someone is unsure where to start. They can work with a fragment or an invented example without requesting project access or a formal brief.
- On return, the skills direct assistants to check current sources, permissions and exceptions before reusing prior work. A saved note is a pointer, not approval. These are guidance changes, not automatic memory or access controls.

## 0.5.0

### Added
- `atelier workspace` and the experimental `@mnstry/atelier/workspace` API support project orientation, discovery, impact review, private checkpoints, return after changes and recovery. Mechanical verification is separate from observed host behavior and user-reported value.
- `atelier workspace develop` helps compare options against the owner's goals and corrections. `atelier workspace acceptance` provides a protocol for testing ordinary requests and fresh starts in a real host.
- `atelier contribute` explains voluntary ways to help and previews invented examples locally. `atelier workspace follow-up` drafts issue responses without sending them or claiming a release. Neither command requires access to a project.
- Bundled Codex and Claude skills cover workspace use and explicitly requested contribution guidance.

### Upgrading
- Managed tooling revision 2 adds workspace guidance. Upgrading the package does not rewrite existing instructions. Review `atelier instructions status` and preview `atelier instructions sync` before approving any update. See the [instructions guide](docs/guides/instructions-harness.md).

## 0.4.1

### Added
- **Gate B compiler seams & public `beta` exports:**
  - **Recipient-byte taint & disclosure gate (`@mnstry/atelier/projection/taint-gate`):** evaluates actual emitted recipient bytes across inline/reference Markdown links, wikilinks, embeds, frontmatter, and prose text (including 2-hop transitive taint and whole-artifact refusal rules) with zero leaked private bytes, identifiers, or paths.
  - **First-class O(V+E) multi-hop supersession (`@mnstry/atelier/knowledge/supersession`, `contracts/knowledge-source-sidecar.v2.schema.json`):** enforces `supersedes` chains in retrieval, admission, and cross-surface staleness reporting (`reportCrossSurfaceStaleness`) and introduces additive `mnstry.source-sidecar@v2` supporting `status: "superseded"` while preserving frozen v1 sidecars.
  - **Unclassified plain Markdown quarantine (`@mnstry/atelier/knowledge/quarantine`):** surfaces unclassified Markdown files in private quarantine inventory (`buildPrivateQuarantineInventory`) without silently dropping them or admitting them to non-private projections.
- **Instruction governance (Phases 1 & 2, opt-in):** adds tooling-block harness, stateless instruction audit (`atelier instructions`), and `atelier-instructions-steward@v1` baseline/observation/candidate governance (`@mnstry/atelier/instructions`).
- **Source origin provenance (`kg.origin`) and `--origins` context filtering:** Markdown records may optionally declare `kg.origin` (`human-authored`, `collected-reference`, `machine-summary`, `machine-metadata`, `human-decision`, `unknown`) as a self-declared provenance assertion; non-Markdown v1 sidecars remain closed. `atelier knowledge context --origins` records `filters.origins`, `coverage.filteredByOrigin`, `coverage.filteredSupersessionsUnlisted`, `coverage.staleSupersededWarning`, and budget-bounded `filteredSupersessions` when an origin filter excludes a superseding source.
- **Strict local link checking (`--strict-links`) and closed graph CLI flags:** `atelier graph` and `atelier graph --validate` support `--strict-links` across inline Markdown links, empty-alt embeds (`![]()` / `![][ref]`), reference-style Markdown links (sub-quadratic O(n log n) scan, ignoring footnotes, dialogue lines, and task checkboxes), and wikilinks (exit 1 on link diagnostics), and refuse unrecognized flags with exit 2. SemVer-stable `@mnstry/atelier/graph` adds no new exports.
- **Verified learning export:** `@mnstry/atelier/learning` adds `verifyLearningExportBundle` with non-throwing structured refusal, single-read outer envelope checks, and incremental canonical byte/depth bounds before hashing.
- **Opt-in processor-aware ingestion deduplication:** `@mnstry/atelier/ingestion` adds `deduplicateSourcesByDigest` (keyed by digest + processor identity), `normalizeSha256Digest`, `extractSourceDigest`, `store.plan(input, { deduplicateByDigest: true })`, and `store.deduplication({ planId, planDigest })` for bound duplicate-source companion records; `@mnstry/atelier/ingestion/jev/judgments` (experimental) adds offline `estimateJevTriageBudget`.
- **Experimental Atlas, origin/layer, and portable URI helpers:** `@mnstry/atelier/graph-view` (experimental) exports `SOURCE_ORIGINS`, `isValidSourceOrigin`, `edgeLayer`, `resolveNodeOrigin`, `summarizeDiagnostics`, `buildAtlasSummary`, and `filterGraphByOriginAndLayer`; `@mnstry/atelier/runtime/path-labels` (experimental) exports `createPortableUriResolver` (pure forward-slash `//...` mount roots are treated as case-sensitive POSIX roots, Windows UNC mounts require at least one backslash in the configured root and then match backslash/forward-slash/mixed-slash spellings case-insensitively, and overlapping POSIX `//...` and Windows UNC mounts are refused).

### Fixed
- **Windows Knowledge Health line-ending parity:** pins `src/knowledge/supersession.mjs text eol=lf` in `.gitattributes` alongside the other pinned Knowledge Health rule files so `core.autocrlf` checkouts on Windows preserve exact rule-identity SHA-256 digests.

## 0.4.0

### Added
- **Structural graph diagnostics (RFC-0001, phase 1):** `@mnstry/atelier/graph/structure` exports `inspectGraphStructure(graph)`, which reports a relation that points back to its own record, a cycle among `supersedes`, `depends_on` or `belongs_to` relations, and a record that is still `active` although another active record supersedes it. `atelier graph` prints these as warnings beside the graph, after its summary line, and only when the build succeeds (not when `--check` finds the artifact stale). They never enter the graph artifact, never change an exit code and refuse nothing.
- **Knowledge constraints (RFC-0001, phase 2, experimental):** new opt-in contract `atelier-knowledge-constraints@v1` and `@mnstry/atelier/knowledge/constraints`. A `knowledge-constraints.json` beside the project config, bound to the exact knowledge plan by digest, can close a predicate to the plan's declared mappings, require or limit a relation per record, and forbid concept tags from sharing a record. `atelier knowledge check` evaluates it (or `--constraints FILE`) and exits 1 when it is violated, stale or invalid (including unreadable), and its top-level `ok` then agrees with the exit code. A workspace without the document gets unchanged output. The knowledge plan contract is not modified.
- **Knowledge constraints in the boundary gate:** when `knowledge-constraints.json` is bound, `atelier boundary check` (and the installed pre-commit hook) fails on a violated, stale or invalid document, and `--staged` warns when a change edits the rule files or deletes the constraints, and fails when a tracked rule file's working-tree copy differs from the staged one (`knowledge-rules-unstaged`). `atelier knowledge context` and `evaluate` print a standard-error notice and are never blocked. `runBoundaryCheckCommand` accepts an optional `{ extraFindings }` second argument. Workspaces without the document see no change.
- **Plan binding across platforms:** the constraints binding digest reads CRLF line endings as LF, so a plan checked out under `core.autocrlf` on Windows binds to the same digest as on macOS and Linux, and a stale message names the current digest.
- **Harness-neutral edit-time check (RFC-0001, phase 3, experimental):** `atelier check --changed [--paths-from FILE | --stdin] [--json]` runs graph validation, structural warnings and knowledge constraints, offline and writing nothing, and returns `atelier-check-result@v1` (exit 0 ok, 1 errors, 2 refused). Findings about the changed set are shown; findings about other files are counted with their codes (`omitted.codes`), a finding about no file is always shown, and shown messages carry no machine paths. Boundary placement rules are not judged at edit time; the pre-commit hook enforces them unchanged. Building block: `atelier graph --validate` (in memory, no staleness comparison). The `atelier-knowledge-setup` skill now tells agents to run the check after editing governed files. Guide: `docs/guides/edit-time-check.md`.

## 0.3.1

### Added
- **Extensible domain `kg.type` values:** `buildKnowledgeGraph` / `validateKnowledgeGraph` now accept `extraKgTypes` (and `atelier.project.json` projects may declare lowercase slug types under `ext["mnstry.atelier"].allowedKgTypes`) so editorial and domain workspaces can register custom node types without weakening default typo detection.

## 0.3.0

### Added
- **GraphMark standard:** `@mnstry/atelier/graphmark`, `contracts/atelier-graphmark.v1.schema.json`, guide, skill, and CLI checks.
- **TypeScript declarations for consumed UI surfaces:** shipped runtime-verified `.d.mts` declarations for `@mnstry/atelier/presentation`, `/presentation/browser`, `/ui/primitives`, and `/ui/primitives/browser`, compiled and executed under strict `tsc --module NodeNext` in `consumer:smoke`.
- **Stability manifest & consumer compatibility matrix:** `contracts/stability-manifest.v1.json` classifying every exported subpath (`stable` / `beta` / `experimental`), `docs/maintainers/consumer-compatibility-matrix.md`, and `test/architecture-boundaries.test.mjs` internal layer import ratchets.
- **Hardened release & contract compatibility gates:** `scripts/check-version-pins.mjs` wired into `release:audit`; multi-baseline (`v0.2.0-alpha.11` epoch + `v0.2.0-alpha.25` latest release), path-mapped (`previousContractFiles`), `$ref`-resolving, and bidirectional historical-fixture checks in `contract:compat`; `public-api:compat` wired into PR CI with conditional export support.
- **Public boundary rules & contributor scaffolding:** re-exported `DEFAULT_CONTENT_RULES` from `@mnstry/atelier/boundary` so consumers no longer deep-import internal files; added `--allow-dco-external-authors` in `scripts/check-repo-disclosure.mjs` and `rfcs/0000-template.md` to prepare for outside PRs.

### Changed
- **Fresh-clone contributor tests:** `npm test` runs the complete public test suite with zero required environment variables; private-denylist pack assertions run fail-closed via `npm run test:private-boundary` in `prepublishOnly` and CI's `secret-sweep` lane.
- **README & SECURITY:** replaced the opening reverse-chronological changelog wall in `README.md` with a local verifiable refusal demo while preserving all canonical normative blocks; documented network-reaching subprocess and egress-scanner limits in `SECURITY.md`.

## 0.2.0-alpha.25

- Personal workspace composition honours each enrolled repository's own tracked `atelier.project.json`: when it declares one knowledge folder (`repos[0].path`), only that folder enters the composed graph, and node evidence is relative to it. Before, the whole repository was read, so tooling, tests and drafts outside the declared folder made composition refuse `source-graph-invalid`. Several declared folders, a folder outside the root, a missing or linked folder, or an invalid document refuse `project-config-unsupported`. A repository without a tracked configuration composes as before, with the same generation id. The Obsidian service also watches the configuration.

## 0.2.0-alpha.24

- Add governed Impeccable design guidance. `@mnstry/atelier/impeccable` exposes a pinned resource inventory (Impeccable skill 4.8.1, engine 0.1.19, 24 commands, 62 built-in rule IDs), a context projection that binds host-authored product and design documents to a source reference and digest, rule-policy compilation and composition, and interpretation of recorded detector output. The adapters make no network requests, run no process and write no files; a report grants no edit or release authority.
- Add `@mnstry/atelier/impeccable/wasm`, a Node-only binding for an already admitted synchronous WASM detector module. Inline ignore directives stay disabled and scoped ignore markers are refused before execution.
- Ship `templates/impeccable-capability/`, a sealed resource-only capability package for the existing capability stewardship workflow, and list it in `atelier architecture`.
- Add contrasting source conformance fixtures for the source and static adapters. Rules without a qualified pair are reported as not qualified.
- Boundary policy v2 gains explicit bounded artifact scans, and archival-reference exceptions bind to exact decoded leaf identities.
- See [Impeccable resource adapters](docs/reference/impeccable.md) for responsibilities and limits.

## 0.2.0-alpha.23

Keep element scrollbar thumbs above local content layers and contain each
scroll frame below outer chrome and overlays. Native scroll ownership,
transparent tracks and theme tokens are unchanged.

## 0.2.0-alpha.22

Keep the document scrollbar thumb fixed below the header and track scroll events and position on the window. Nested scrollbars continue to follow their own scroll viewport.

## 0.2.0-alpha.21

Shared, themeable overlay scrollbars for web documents and panels. Carousels share the thumb token and default to a transparent track.

## 0.2.0-alpha.20

- Carousel autoplay runs from load and is held only by the reader's own action on the carousel. It no longer stops off screen (so a strip is already moving when it scrolls into view, instead of starting from rest), and scrolling the page no longer holds it: a vertical wheel over it, or a vertical swipe that starts on it, is page scrolling. A sideways wheel or trackpad gesture, a sideways swipe, a tap, a mouse press or drag, keyboard focus and an expanded slide still hold it, and it resumes `data-resume` ms later as before.

## 0.2.0-alpha.19

- In multi-card strips (`data-select="visible"`), loop copies are no longer inert. A looping strip shows copies whenever its end wraps into view, and a drifting one does so constantly, so clicks on those cards fell through to the strip. Copies now stay clickable, with every control out of the tab order and the copy hidden from assistive technology; links in a copy go where the original goes. Slideshows keep inert copies.
- Opening a `<details>` (a quick view, for example) in a copy moves the strip over one loop period onto the identical real slide, invisibly, and opens it there, so the panel the reader sees is the live one.
- While anything inside a slide is open, the loop no longer renumbers over its copies, which could swap the open slide for a closed copy and make the panel vanish. It renumbers once everything is closed.

## 0.2.0-alpha.18

- Carousel autoplay keeps running under the pointer. It now holds for a press (any click, tap or drag), keyboard focus (not focus from a click), a wheel, an expanded slide, a hidden tab or the carousel being off screen, and resumes `data-resume` ms (default 2000) after the reader lets go; a smooth drift eases back to speed instead of jumping.
- A thrown drifting strip coasts longer and stops where it stops: nothing pulls it back to a card or to its earlier resting place, and the loop renumbers invisibly over its clones while coasting. A scrub, or a slide brought to the centre, also stays put until an arrow or a drag moves it.
- Opening a `<details>` inside a slide (a quick view, for example) brings that slide to the centre and holds autoplay until every expanded panel in the strip is closed.
- In a loop, the scroll bar's end now shows the last slide at the viewport's inner end edge (measured, so side insets are respected), and the thumb wraps: as the strip drifts it leaves the right end and re-enters on the left. `renderCarouselControls` emits a second thumb segment for this; an enhancer adds it to older markup.
- New pure helpers: `loopThumbGeometry`, `rampFactor`, `resumeDelay`.

## 0.2.0-alpha.17

- Add UI primitives (`@mnstry/atelier/ui/primitives` and `/ui/primitives/browser`), the shared behaviour layer beside the control system. The carousel provides seamless loops over inert clones, horizontal drag intent, flick steps, focus kept off inert slides, page dots and thumbnails, a polite live status, height that follows the slide, receding neighbours and a still row when every card fits, and a crossfade mode, plus a draggable scroll bar, capped momentum for multi-card strips, page stepping that never reads as backwards in a short loop, and discrete or smooth autoplay with a pause control that holds on hover, focus, touch, wheel, drag, a hidden tab or off screen and never runs under reduced motion. A `visible` selection mode keeps every on-screen card interactive for product strips. Also: interruptible `<details>` disclosures, the counted layout-stable scroll lock from the portable presentation contract (measured from the body's laid-out width, so it holds with `scrollbar-gutter: stable`), and one motion owner. Pure state is exported for Node; tenants theme through `--system-carousel-*`. See the [UI primitives reference](docs/reference/ui-primitives.md).

## 0.2.0-alpha.16

- Rename the graph workspace's room from constellation to **map** and its middle layer from coach to **distribution**. The runtime already holds *constellation* as an identity canonical (a grouping of people), and Atelier already defines the distribution tier. New names: `ROOMS` is `map`, `workbench`, `review`; `LAYERS` is `atelier`, `distribution`, `owner`; `planMap`, `createMap`, the shell handle's `map` and `backToMap`, `setBy: 'distribution'`; interface text says "map". The alpha.15 names keep working for this release and are removed in the next: `room: 'constellation'` (listed in the new `DEPRECATED_ROOMS`), `composeRecipes({ coach })` (giving both `coach` and `distribution` refuses), `planConstellation`, `createConstellation`, the handle's `constellation` and `backToConstellation`, and the element's `constellation` class.

## 0.2.0-alpha.15

- Patch the fast-uri dependency and override from 3.1.8 to 3.1.9, the patched 3.x release for GHSA-w74x-v6f9-j3xg, GHSA-xhq7-xmqj-769h, GHSA-wjr9-j795-jxcr and GHSA-333x-w4r6-6crp (3.1.8 is in each affected range; whether Atelier's use was exploitable is not established). Ajv's own `^3.0.1` range resolves to the same copy, so a bare consumer installs 3.1.9 only, and `npm audit` reports no runtime advisory.
- Add the graph workspace (`@mnstry/atelier/graph-workspace` and `/graph-workspace/browser`): one graph in three rooms, a constellation of every readable record on a night-sky canvas with folder zones and collision-free labels, a workbench of sparse cards beside a focused authoring sheet, and a review that shows before and proposed and leaves the decision to a person. Work recipes choose the room, lens and primary action, and compose across Atelier, coach and owner layers with per-field provenance; themes compose the same way and refuse unsafe values and low contrast. Scale helpers show the whole as zones beyond 12,000 records and open one zone at a time with every omission counted. Drafts live behind a storage port (this browser by default, and the interface says so). A shareable-content gate finds fingerprints of private graphs in shareable text. Renderer packages are injected by the host; Atelier adds no runtime dependency. See the [graph workspace guide](docs/guides/graph-workspace.md).
- Add renderer-neutral graph views (`atelier.graph-view@v1`), a reader-bound graph access port, repository-qualified Markdown source contributions, a source-bound edge eligibility policy and adapters that bind source contributions through edge policy to graph access. Hosts still own authentication, grants, revalidation and keys.
- Add a structured graph explorer with a provenance inspector, an optional Babylon graph-view consumer, source-bound ontology guidance drafts, and an authorized projection refresh lifecycle with scoped impact comparison.
- Refuse aliases of Git metadata, a root Git metadata entry that disappears before capture, and impossible UTF-16 or UTF-8 locator offsets in repository contributions, and resolve outgoing links from uppercase `.MD` sources. Knowledge Health pins the bytes of the knowledge-graph file, so its rule identity is regenerated for it: the `check` each assessment carries names a new `version` and `sourceTree`, and the rule it applies is unchanged.

- Accept a longer personal-selection history without a fresh confirmation only when it still holds the accepted record at its position. After a confirmed shortening, a divergent history at or above the earlier maximum refuses until it is confirmed again; ordinary appends and exact restoration are unchanged.

- Check the private-state location before a first use writes the workspace pointer, and check the persisted identity again before any further write. A refused location now leaves no pointer and no local state behind.

- Write no refusal bookkeeping for a private-state location refusal (a lock held or just taken is still released or withdrawn), and none unless the state root is still outside every root declared now, for a cached store as well as a newly located one. A configured locator that refuses leaves current roots unknown, so nothing is written. Retained selection-continuity writes, freshness writes and every engine phase that writes after a cooperative wait (vault-edit preservation, pending edits, automatic apply, preparation and publication) prove the location again against the roots declared now, as do engine-lock acquisition after its inspection, vault allocation after reading the app's list, and the publisher after each wait for the app, its list of vaults, its comparison of kept notes or its quiet period. Neither a location refusal nor a failure that leaves the location unproven (a wait for the app that gave up) writes a publication failure entry. A service started by a login item no longer falls back to the workspace the unit names when locating its workspace refuses, and prints a location refusal instead of logging or recording it there; a tick the engine refuses outright for the location of private state leaves the service's error record as it was. A refusal of the private state's own location found in one view (`managed-root-unproven`) stops the whole tick, so no later view goes on under roots that can no longer be trusted; a view whose own vault is in a bad place is still refused alone. These proofs are made at named points in the engine and the publisher, not at every write. Roots "declared now" are a personal home's manifest read again at each proof; an ordinary project's are those of the project as last loaded, until it is loaded again. The service process's own records, its plugin state and the built-in proposal store are not proven against the roots declared now; Known limits in the Obsidian guide lists them.

- Never let an unpersisted selection acceptance replace a newer durable one: a retained observation keeps its maximum and identities, but the checkpoint's accepted head wins once another writer has changed it.

- Refuse `obsidian uninstall` when the workspace location or identity cannot be established, instead of reporting that nothing was installed. No login-item or service action is taken.

- Create every workshop directory and file exclusively when initializing a new workshop, so a directory or file that arrives meanwhile refuses instead of being merged, and refuse before Git initialization if an unknown entry appears inside a directory the initialization created. Nothing is overwritten and nothing unknown is removed.

- Order journey runs by their validated creation instant, with run identity as the deterministic tie-break. Latest-per-protocol summaries and tenant packets share that rule; malformed times refuse rather than inherit hash-filename order. Clarify that a review-workspace decision concerns its run claims and source linkage alone does not establish logical support.

- Refuse a view as mixed-read when a previously observed source becomes a directory or changes during its pinned read, or a graph-declared sidecar disappears during the build. Other views can proceed; never-observed and unreadable sources retain their own errors.
- Cover the Astro presentation example in weekly dependency updates. Update Astro to 7.3.8 and refresh its locked sharp and HTTP cache-semantics dependencies to their patched releases.

- Event-loop benchmark results record the host logical CPU count and the one-, five- and fifteen-minute load averages at the start and end, including failed runs, so responsiveness evidence can be read with its host conditions.
- Keep all enrolled repository roots outside private service state when locating a personal workspace. Locating an existing home now requires its readable authored manifest, including an explicitly empty enrollment; the lower-level service API refuses a bare home instead of assuming no repository exclusions. Login-item removal and uninstall can retain their off choice before any generation is confirmed, and report the actual kept workspace pointer. Clarify which generation reads and assembly still run on the caller thread.

- Persist personal-selection continuity across service starts. A shortened history stays refused until its removed records return or a fresh confirmation accepts it; previously observed records cannot stand in for a new confirmation. A missing checkpoint with retained private ownership evidence refuses instead of becoming a first start.
- Initialize an undecided personal vault audience as owner only in machine settings. Explicit choices and clears keep their meaning; personal bindings permit `audience set me` and `audience clear`, and refuse custom audience lists. Initialization rereads under the same lock as setting writes so a concurrent clear stays empty.
- Keep blocking boundary diagnostics visible before warnings, report one aggregate evidence limit, and pin path quoting in Git evidence. Staged acquisition refuses missing or incomplete repository evidence and covers type changes without rename collapse. Conservative semantic assignment detection and runner-error handling preserve classified-document deletion review. Boundary checks flush complete JSON diagnostics through pipes before returning their refusal exit code.

- Allow projects to deselect the bundled MNSTRY readiness pack with tracked `ext["mnstry.atelier"].readiness.includeBundled: false`. Generic graph, project and readiness checks and selected custom protocols remain available; bundled journey, packet and readiness export commands refuse. Selection changes require an explicit lock write. Absent or `true` preserves the existing default, IDs and APIs.

- Name the practical-judgment responsibility Phronesis, with practical judgment as its plain-language description. Existing catalog identity, English lookup alias, judgment API and skill identities remain compatible. Keep Knowledge Stewardship distinct from the shared Knowledge Graph representation; move the current guide to `docs/reference/phronesis.md`.

- The boundary push check names its reason when a push's refs together exceed the evidence budget (`push-evidence-too-large`, with `limitBytes`, as when one ref's commits do), where before that refusal carried no reason. The text output of `atelier boundary check` and `atelier boundary push-check` lists a scan that could not finish (`content-scan-incomplete`, `semantic-field-scan-incomplete`, `repo-unscannable`) before the content findings and says how many findings past the first 50 it leaves out, so a long list no longer hides why a commit or push was refused. The guard documentation says the 1000-commit limit applies to each ref update and what to do with a single commit over the budget on its own.

- Add the optional native Convex backend adapter and TypeScript starter through the existing extension init/seal/validate/bundle workflow. HTTP admission and private native mutations reuse the delegation contract; indexed operation results commit with custom writes. Native provider qualification remains separate from reactive lifecycle and complete host/customer acceptance.

- Add native Drizzle DB-first/code-first and Prisma 7 project profiles, prepared scoped transactions and provider receipt recovery. Optional provider dependencies stay in the generated app; Root and supported-host acceptance remain separate gates.


- Organize current documentation into start, guides, reference and maintainer folders with one index. Remove superseded planning/review and event walkthrough files. Remove the retired Obsidian publication experiment, retaining its active isolated-app test fixture in the maintained harness with read-only inspection and refusal coverage. Required packed-document and inbound references follow the new paths.

- Repository cleanup groups vault test helpers under `test/support/vault/` and imports consumer-closure diagnostics directly from their existing source module. CLI help describes `mnstry-atelier` as a supported npm alias. The repository-local reconsideration tool now measures only the explicitly marked Maintained implementation decisions section of the architecture reference; definition revision four retains predicate v3 and all original measurement records.

- Add portable typed extension contracts, authenticated host clients, signed server admission and native Postgres transaction/receipt helpers under the existing package.
- Add `atelier extension init|validate|seal` for a customer-owned Postgres TypeScript project. Generation and sealing do not deploy or authorize an installation. Provider and supported-host qualification carry separate evidence.

## 0.2.0-alpha.14

- The Obsidian maintenance service's log no longer gets a `status-project-loaded` line for every failure and recovery, or every slow load, of the plugin's status read while its loads come less than a minute apart and fail, or are slow, every other load or every third. Before, any load that answered ended a row of failures, and any load in time a row of slow loads. Now a row of failures ends only at a load that answers a minute or more after its last failure, with a line that names how many failures it held, and a row of slow loads only at a load in time a minute or more after the last slow one. Such a loader writes one row, less and less often. While a project is kept, it is loaded again every two and a half minutes, so there a row of failures ends at the next reload that answers. A loader that answers at least one reload between two failures still writes each failure and the load that ends its row, and one that fails at every reload and answers only at its retry keeps one row. Each slow load is still written there. A load at every request is now written too, when each load names the files it started over. That happens while a file that decides the views vouches for nothing, or while loads never agree, and before it showed only as a growing count. A load after which nothing is kept, though it named the files it started over, is written from the second in a row, on the same doubling row (`notKept`, with `vouched`); a load that named other files, as after a new confirmed selection, neither counts nor ends that row. `statusLoads` in the status document counts these loads as `notKept`, one at a start and one after each change on a healthy service.
- An Obsidian maintenance service started by a login item asks its project loader once (under `--personal-home`, its locator), and now hands its first answer on faithfully. A thenable that is no promise is adopted once as a native promise that settles as it does, so its `then` is called once in all. Before, it was called twice: once where the process let the answer go, and again at the service's own start. A promise whose `constructor` reads as this realm's `Promise` is let go without calling a `then` of its own, which may throw; any other, as a rule another realm's promise or a subclass's, is adopted as any other thenable is. A service started any other way that is handed a promise with a `then` of its own that throws now refuses it typed as well. Before, that start ended untyped. Anything thrown, `undefined` included, and a project whose `then` cannot be read, ends the start as a failure of the loader does. Before, `undefined` was taken as an answer of nothing: the start went on to resolve a workspace from it, and for a locator it was refused as `service-locator-invalid`. An unreadable `then` ended the process with an error the service never logged. The service also logs what was thrown when it has no prototype, or a `code` or `message` that cannot be read, where before that logging itself threw. A start ended by an error without a code is still a crash that the service manager restarts.
- A view the Obsidian maintenance service refuses for a file-system error is now named in its private log. The view's freshness names only the refusal's code, and such a tick is no failure, so nothing recorded the error before. Examples are `vault-location-unusable` for a vault folder that could not be allocated or placed, `mixed-read` for a configuration file that could not be read again during the tick or a source removed while it was read, and `staging-failed` for candidates that could not be staged. The service now writes a `view-refused` line for each such view whose refusal carries a file-system error's code, at most 64 a tick. The line names the view, the refusal's code and the error's code (`EACCES`, `EIO`, `ENOENT`, `ENOSPC`), and `cleanupCause` when a cleanup after it failed too. Only codes shaped as a file-system error's are written, never a message. A view the next tick names for the same reason is not written again, so a vault folder that stays unwritable, tried at every tick, is written once. The engine's tick report carries the same entries as `refusalCauses`, only when there are any.
- A failure while the publisher cleans up the candidates of a staging that did not complete no longer replaces what ended the staging. Before, a removal or a read that failed (`EBUSY`, `EPERM`, `EIO`, a volume gone) was thrown in place of the refusal or stop, and the tick failed without a typed reason. Now each candidate is cleaned up on its own, so one that cannot be removed leaves the others removed. What ended the staging is handed on unchanged: a caller's stop, a refusal such as `vault-root-moved`, or `staging-failed`. The code of the first such failure is added to a copy of its detail as `cleanupCause`. A candidate that could not be removed stays where it was, as before. That is in staging, or at its exchange path once the publication's journal is written, where the restart recovery of the next publication removes it.
- A selected source removed while the Obsidian maintenance service prepares or publishes a view, after the tick observed it and before the preparation, or the look again at the sources before the commit, read it, now refuses that view as `mixed-read`, as a source removed during the graph build does: no generation is committed for the view, the tick goes on to its other views, and the next tick reads everything again and publishes without the source. A generation already committed and prepared again is not reported current. Before, the tick failed without a typed reason: the view read `publisher-error`, the views after it were not prepared in that tick, and the service read degraded and recorded the error until the next tick. The rule is the build's: only a source the tick observed and that is gone when it is read (or its folder) is refused this way, and a file that cannot be read for another reason, or a path still there, still stops the tick. The engine primitive that decides it is now named `sourceRemovedSinceObserved`.
- A running Obsidian maintenance service whose loaded project is pinned to a selection record below the highest record any part of the service has read the selection history ending at loads the project again at its next tick, with no read of its own to trigger it. A confirmation read by another part of the service (the plugin's status read) and removed before the engine looked therefore refuses `selection-history-shortened` at that tick. Before, the engine went on publishing under its record until its next recheck, at the latest the next full reconciliation. Views that a change stops one after another have the history's end read once, not once a view, and it is read also when a file that decides the views could not be read.
- A source removed while the Obsidian maintenance service builds the canonical graph, after the build listed it and before it read it, now refuses the views of that tick as `mixed-read`, as a source changed during the build is: nothing is prepared from the build, and the next tick reads everything again and publishes without it. Before, the tick failed without a typed reason, and the service read degraded and recorded the error until the next tick. Only a source this tick observed, gone when the build reads it (or its folder), is refused this way. Anything else still stops the tick: a file that cannot be read for another reason, a path still there, one the walk over the sources listed and could not read, or one it never observed, so a path that can never be read fails every tick as before.
- AP-03 cleanup joins owned child handles even when the runtime status record is missing or malformed, and retains disposable roots when cleanup cannot be proven.
- The Obsidian maintenance service goes on answering health and status while a tick observes and routes pending edits. Observation gives the event loop a turn between two edits, and proposal routing gives it one before each repository and between two operations. Each edit and each operation is still handled in one stretch, and what is observed, recorded and proposed is unchanged. Before, a tick with a burst of edits held the listener for the whole observation. An observation asked for while another is under way now waits for it.
- The event-loop benchmark (`scripts/obsidian/benchmark-event-loop.mjs`) waits for the health request in flight at the end of the first tick, and of a transition, before it judges the window. A stretch at the end that holds the listener is then measured by that request's latency, under the same five-second rule as any other, instead of being read as a gap in the sampling; the 250 ms edge rule is about whether the sampling reached the edge, as it already was at the start of a tick. A request in flight at the end that is never answered now fails the run, where before it was left out. The rules a request is judged by are unchanged. The result's `health` and `transitionHealth` say whether such a request was waited for (`awaitedProbeInFlightAtEnd`; `false` also when it was answered at once). `--timeout-ms` may now be up to four hours, so a first publication of ten thousand notes in six views can be run; the window is judged without a limit on how many requests it holds.
- A running Obsidian maintenance service no longer follows a selection history back when it is cut short. It notes the highest record number at every read of the history's end, and a history that ends earlier refuses `selection-history-shortened`: nothing is loaded from it, a project already loaded is refused at its next recheck, the views say why and the vault keeps what it last published, until the removed records are back or the history is as long again. Before, the service loaded whatever record the history then ended with, so a history cut after a restore nobody confirmed published that restore. The number is kept in the process only: a service started after the cut, by the person or at login, after an upgrade or a failure, reads the history as it then stands and follows what it ends with, as each command run once does. Keeping it across a start is not part of this change.
- The Obsidian maintenance service goes on answering health and status while a published view is read back. The read-back after a commit gives the event loop a turn between notes, as preparation and publication do. It ran through before: for one view of 10,000 notes it held the listener for 1.9 s on a quiet host and 16.8 s on a loaded one, long enough for three health requests in a row to time out. Each note of the committed generation is still read once, and a view is reported current only after its read-back. `reconcileCooperatively` beside `reconcile` in `src/runtime/obsidian/observation.mjs` is the walk that waits.
- The event-loop benchmark (`scripts/obsidian/benchmark-event-loop.mjs`) has two more scenarios, which ask the service for one more tick after the first publication, with nothing changed, and judge that tick: by what it did, by how long it held the event loop, and by the health requests across it. `--scenario=next-tick` keeps the watcher a service runs with, so that tick is told of the notes the publication wrote, as the tick after a publication is; when the publication took five minutes or more it is also a full reconciliation, as it is in a service. `--scenario=full-reconciliation` makes it a full reconciliation whatever the publication took. The result records the tick, whether it was full, its longest event-loop delay, and what the watcher had reported before it. Until now no stage ran a tick that a watcher had told of anything, and the one full reconciliation a stage ran (in `observe-16`) was over the small corpus that stage is run with.
- The Obsidian maintenance service goes on answering health and status while a tick looks at the vault and at the sources. Before a view is prepared, the walk over every view's notes and the walk over the sources give the event loop a turn between files, as the read-back does. They ran through before: on one view of 10,000 notes the tick after a publication (told by the watcher of every note it wrote, and a full reconciliation as well after a long publication) held the listener for 5.5 s on a loaded host, and a health request timed out; at every full reconciliation, every five minutes, each walk reads every file. The pending edits are still read, compared and written in one stretch, after the walk over the vault. A file changed after its turn in a walk is seen by the next tick, by its stat hint or the watcher, or at the latest by the next full reconciliation. The tick reports two more phases to a caller that asks for them, `vault-observation` and `late-writer-recheck`. In the event-loop benchmark, a second-tick stage's ending is one tested function, and its delay test samples the stretch it means to leave out.
- A note removed from a vault is no longer lost when the tick that saw it fails without a typed reason (a source or a note it cannot read, a full disk while an edit is kept). The removal is a change once, and such a tick had recorded it without acting on it, so the view stayed `current` with the note gone, through every later full reconciliation. The tick after a failure without a typed reason now starts as the first tick of a process does: it loads the project again and looks at every view, and the view reads `vault-note-missing`. A source changed in such a tick, or a view added to the configuration in a tick whose project loader failed, is published by the next one for the same reason. The phase `late-writer-recheck` is reported when the look again at displaced files fails too.
- An Obsidian maintenance service whose engine lock could not be given back at the end of a tick (its released ticket could not be written: a full disk, an I/O error) goes on maintaining once the write succeeds. Before, every later tick found the service's own unreleased ticket and answered `busy`, which the service counts as a success: health read healthy, the views stayed `current`, and nothing was maintained until the service was started again. The tick whose release failed still fails; the lock stays held, and the next tick gives it back before it takes it again. A release of a private generation lock that throws now settles nothing, so calling it again tries again.
- A private generation lock whose acquisition fails after its ticket was put in place (the directory sync or the read-back of the ticket, or the listing that confirms it) removes that ticket again, while it still holds its own bytes, before the failure is reported; a removal that fails too is made at that process's next acquisition in the same directory. Before, the ticket stayed on disk unreleased and nobody held it to release it: every later acquisition by the same process found it held by that process, so an Obsidian maintenance service answered `busy` at every tick until it was started again, with health reading healthy. The engine lock, the start lock of `service start` and the proposal adapter's lock all take this path.
- The Obsidian maintenance service goes on answering health and status while a tick builds the canonical graph. The census (each Markdown source read, hashed and parsed, or reused from the graph file cache) gives the event loop a turn between sources; a first tick reads every source, and on a heavily loaded host the build for one view of 10,000 invented notes held the listener for 8 s in one stretch. The settings that select the views are checked at each wait, as during a preparation. `buildKnowledgeGraphSteps` and `buildCanonicalGraphSteps` are the builds as steps; `buildKnowledgeGraph` and `buildCanonicalGraph` run them through, unchanged for their callers. A project bound to a personal workspace is built by its own route in one stretch, as before, and the other sources (HTML files, the sidecars of PDF and Word documents) are read without a turn between them. Walking the directories, resolving links and assembling the graph still run through. `createProductionSeams()` has one more member, `buildGraphCooperatively`, which the engine uses for every project not bound to a personal workspace; a caller that replaces `buildGraph` and leaves `buildGraphCooperatively` as it ships builds every graph through its own `buildGraph`, as a replaced `prepareView` already prepares every view. Knowledge Health pins the bytes of the two graph files, so its rule identity is regenerated for them: the `check` each assessment carries names a new `version`, `sourceTree` and `graphBlob`, and the rule it applies is unchanged.
- Pages that still called shipped commands unreleased now say they shipped in 0.2.0-alpha.13: `atelier knowledge semantic`, `atelier ingest` (with the `./ingestion` export), `atelier inquiry`, `atelier harness` and `atelier capability`. Each was checked against the published 0.2.0-alpha.12 and 0.2.0-alpha.13 packages.
- A staged or pushed deletion of a tracked binary file no longer blocks the boundary check. A deleted path has nothing to read at the revision being scanned, yet the check tried to read it and reported `content-scan-incomplete` ("binary content could not be read within the 8388608-byte per-file limit"), which refused the commit or the push. A binary added or changed in the same change is still read and scanned, and only the extended header of the diff can say a path was deleted, so a content line cannot skip a file. A binary rename that git shows as a deletion and an addition is unblocked the same way.
- The optional Graphify supplier loads again. `graphify_supplier.py` reads `native-pins.json` and `native-closure-pins.json` beside it when it is imported, and neither file was in the package, so importing it (and the JSON bridge, query and composition receivers that import it) failed with a missing file in 0.2.0-alpha.13. Both pin files ship now, admitted by the release tarball audit, pinning Graphify 0.9.72 at upstream commit `1cd9a36c`: 30 operations and 67 closure modules. Of the 30, `extract-semantic` is pinned but cannot run, because its `graphify.llm` module is outside the admitted closure, so 29 are usable. `extract-structure` now refuses `parallel: true` with `NATIVE_WORKERS_UNATTESTED`: parallel extraction starts worker processes that import Graphify outside the pinned source loader, so only in-process extraction is admitted.
- `atelier upgrade closure` says what to do in two more cases and refuses one more flag. A refused linked `--npm-root` prints the directory's `realPath`, and the docs say why macOS `/tmp` and `$TMPDIR` are refused until it is given. A tarball URL with no readable host no longer suggests `--registry-host`, which cannot clear it. The `prefix-mismatch` message no longer claims npm would use another root, since the plan refuses any parent that declares workspaces. `--__proto__`, which the shared argument parser dropped, is refused as an unsupported flag. The upgrade guide now matches the code on an empty `--npm-root=` (`npm-root-required`), on `http` and `https` (counted separately in `registrySchemes`) and on when Atelier's own `package.json` is read.
- The practice-consumer reconsideration tool (`scripts/practice-consumer/reconsider.mjs measure`) can keep the full context of one measurement with `--capture NEWFILE`: the records and definition the evaluator was given, each evaluation's input and outcome as received, the citations that were not evaluated and why, and the decisions with no citation. It is written once, to a file that must not exist yet and must not be the measurements file under another name (checked by real path before measuring and by the file itself after writing), only when the measurement line can be appended, and before that line, so a refused capture appends nothing and the run removes the capture it wrote; only a run interrupted between writing the capture and appending its line can leave one standing. Without `--capture` nothing changes.
- The boundary content scan reads every changed file under its own name. Its diffs now pin their format (`--no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ --no-relative --inter-hunk-context=0 --submodule=short --full-index`), so `diff.noprefix`, `diff.mnemonicPrefix`, changed prefixes, forced colour, an external diff or a textconv driver no longer leave a staged or pushed change unscanned, and fused hunks or submodule summaries do not stop clean work. Quoted paths (non-ASCII, quotes, tabs) and paths containing ` b/` are read correctly instead of being skipped or read as another file; a name holding a backslash is reported as it is, never inherits a sibling path's exception, and is in scope of every path-scoped rule. Changed binaries are read by object id, so a name shaped like an index stage (`0:name`) is read as itself. Added lines are taken from each hunk by its own line counts, so an added line that itself begins with `+`, such as a Markdown bullet, is scanned. Text that the repository's attributes declare binary (UTF-8 without a NUL byte in its first 8 KiB) was not scanned at all; it is now judged by its added lines like any other text, with renames and copies paired as in the main diff, and other content declared binary is scanned as a binary, as before. A changed file the scan cannot read from the diff is reported as `content-scan-incomplete` and blocks, where before it was skipped; a Git setting not pinned here can therefore stop a commit but cannot hide content.
- The boundary pre-commit check judges what is being committed. `git commit -a` and `git commit <paths>` hand the hook a temporary index, and a commit from a linked worktree its own index; the check dropped it with the rest of the Git environment, read the configured checkout's index and saw nothing staged. It now reads the index and work tree Git names, for the managed repository being committed, found by Git even from a hook chained into a subdirectory, and blocks when no single declared repository is being committed (`pre-commit-repo-unresolved`), as the push check does. Staged paths are listed NUL-separated, so a quoted name (non-ASCII, quotes) is matched against forbidden-path patterns, and a repository whose staged paths cannot be listed blocks. The semantic-field review reads the staged diff with the same pinned format and parser as the content scan, reads a document Git would call binary as text, blocks on a diff it cannot read, and takes only an added review marker as approval: a removed marker, or one in a file name, approves nothing; `atelier upgrade` applies the same marker rule. A forbidden-path pattern's `**` now also matches across a newline in a name.
- In the boundary content scan, a file that takes the name of a directory, or moves into a directory of its own name, in text that Git reports as binary, is judged as the main diff pairs it instead of blocking the commit. When such text is still unreadable the message says Git reports it as binary, which also covers text replacing binary content.
- The boundary push check judges the commits a push carries that the remote's tracking refs do not hold, each against its parent, binaries included, so a key added in one commit and removed in the next is no longer published unscanned; such a finding names its commit, and a key that reaches the pushed tip is reported once, listing the commits that carry it. A merge is judged only for what is new against all its parents, so a pull merge into the branch you push is not refused for what the remote already holds. The pre-push hook now passes the remote Git names (a configured remote, or a URL matched to one); reinstall hooks (`atelier boundary install-hooks`) so history held only by another remote is judged on its way to a new one. A push carrying more than 1000 such commits or more than the evidence budget is refused with `content-scan-incomplete`; push it in smaller parts. The content scan's diffs omit a deleted file's removed lines, which it never judges (the semantic-field review still reads them), so deleting a large file no longer exhausts the output limit. A new branch in a SHA-256 repository is diffed against that format's empty tree instead of failing.

- `atelier upgrade closure --npm-root ABSOLUTE_NPM_ROOT` plans a check of a staged
  candidate's own dependency closure, and `planConsumerClosure` is exported from
  `@mnstry/atelier/upgrade`. The plan reads the candidate's `package.json` and
  `package-lock.json`, the installed manifest of every lockfile copy of the
  selected package, `package.json` in each directory above the npm root (to
  refuse a parent that declares workspaces) and, for the default package name,
  Atelier's own `package.json`. It runs no npm command, uses no network, reads
  no npm configuration and writes nothing. It reports the lockfile's sources,
  registry hosts and schemes, and platform exclusions. It checks the selected
  package's exact `overrides` against every installed copy, only after binding
  each installed manifest to the name and version of its lockfile entry, and
  lists selector, nested and non-exact overrides, and overrides for packages a
  link provides, as unchecked. The npm root must be the directory's real path.
  Refusals reuse `usage`, `consumer-closure-incomplete` and
  `override-not-inherited`, each with one bounded reason. Every run prints one
  JSON document, including a run whose arguments are refused. A completed plan
  exits 3 with `"proof": "not-run"` and a refusal exits 2; the command never
  exits 0 and does not prove an offline reinstall. The consumer-closure
  classifiers moved to `src/upgrade/closure-diagnostics.mjs`, and
  `scripts/consumer-closure-diagnostics.mjs` re-exports them. Two of them
  changed: a project folder entry in a lockfile is never counted as an
  installed copy, and a lockfile entry that is not an object is reported as
  missing by `capturedClosure` instead of raising a `TypeError`.

- Add a tenant-neutral HTML control system at `@mnstry/atelier/ui`. The shared
  geometry, variants, focus treatment, motion, action-group layouts, and safe
  renderers are used by Atelier's generated project UI and are available to
  downstream publication kits without importing publication semantics into
  Atelier.
- The Obsidian service test suites reserve the loopback ports they choose, so
  another test cannot take a port between its selection and its use.
- The Obsidian plugin (1.1.2) keeps the last authenticated status in view
  through a transport interruption. After a connection refusal or timeout on
  the same channel, the status window shows the last observed state, reason,
  generation and check under "Last observed" labels. Those rows are historical
  and never establish current freshness, service health or permission. The
  history stays in memory and is cleared on a channel change, an
  authentication refusal, an untrusted or malformed answer, a report for
  another scope, or unload. A republish that names a different channel resets
  the display to `connecting` without repeating an unchanged notice, and the
  plugin opens no channel before startup admits it or after unload.
- The Obsidian maintenance service tells a plugin a view's stored freshness
  and pending-edit count only while the project allows that view at the moment
  of the request: its Obsidian settings are enabled and declare the view, and
  its workspace pointer still names the workspace the service runs for.
  Before, a view that was turned off or taken out of the settings was still
  told what the service had stored, until the next tick and, for its
  generations and counts, after it. The answer is now sealed as before with
  `view` and `pendingEdits` null, so the plugin shows `Atelier: stale`, keeps
  its session and asks again; anything that cannot be established (settings
  that refuse, a project that does not load) is answered the same way. The
  project is loaded again only when a file that decides it changed, compared
  by content at every request. A loader that answers a promise is never
  waited for: its view is told nothing until the load has answered.
- The real-app acceptance run of the small-fixture desktop procedure
  (`scripts/obsidian/desktop-receipts.mjs`, maintainer tooling that is not
  shipped) ends the processes it started, removes the temporary directories it
  created, and bounds the receipt and console output it keeps. It signals only
  a process it spawned or a recorded child of one, and removes a directory only
  while the path still names the one it created; otherwise it keeps the
  directories and names them.
- A project configuration file that is a link (one kept in a dotfiles
  repository, say) no longer makes the Obsidian maintenance service load the
  project, and run Git, at every status request a plugin makes. The service
  compares what the loader reads through the link: the file it leads to and
  that file's bytes, so a link pointed elsewhere is a change. A folder in a
  file's place, or a link that leads nowhere or to a folder, still vouches for
  nothing. The project the service keeps for those requests is taken only from
  two loads in a row that agree over the same bytes, is loaded again every two
  and a half minutes and never used past five. A loader that answers a promise
  is given up after two and a half minutes, and a load that fails is asked for
  again after two seconds, then four, up to thirty, unless a file changed.
- The Obsidian maintenance service refuses to start on a project loader that
  answers a promise (or any other thenable), with
  `service-loader-not-synchronous`, before it reads anything from it, listens
  or records anything. Before, it handed the promise to its workspace
  resolution, which then read the workspace pointer of the working directory
  and protected no repository. For the status read of a plugin: a load whose
  answer comes after its deadline is given up even when no request saw the
  deadline pass; a link is resolved as the system resolves it, a `..` after a
  link included, and a link to a folder above a configuration file pointed
  elsewhere is a change; two loads agree when what the decision reads of the
  project is the same, so a field that differs between loads (a time, a
  binding under a symbol key) no longer stops a project from being kept; and
  a load that fails, is given up or holds the event loop is logged with how
  long it took.
- The Obsidian maintenance service stays responsive while it prepares and
  publishes a view. The engine prepares each view cooperatively and the
  publisher yields between complete units, so the loopback listener answers
  health and status while notes are emitted, staged and published, instead of
  being `busy` for the length of a large first publication. `open` and
  `service stop` therefore reach a service in the middle of a publication:
  `open` waits for a tick that starts after the one in flight, and `service
  stop` ends the service after the tick in flight or its shutdown grace,
  leaving a publication cut short to the publisher's restart recovery.
  Walking the directories, resolving links and assembling the canonical
  graph, capturing the source snapshot, the
  publisher's restart recovery, validating a prepared view and planning its
  units, the exchange probe, writing and syncing the journal before the
  candidates move and the look again at displaced files after the units
  still run without yielding. So did reading the sources into the canonical
  graph, observing the source and vault files and the read-back after a
  commit, until later changes made them wait between files (for the graph,
  between Markdown sources, outside a personal workspace).
  `prepareView` stays synchronous
  and returns the same bytes. Across each wait of preparation and publication
  the configuration files, the machine settings and the eligibility revision
  are checked again, and after
  a view is prepared and before its generation commits every selected source
  is checked as observation checks it: by its stat hint, and by digest where
  the hint moved. A change during the tick refuses the generation as
  `mixed-read`; neither that tick nor a later restart recovery commits it,
  and the next tick prepares the view again. A source that drifts under an
  unchanged stat hint is still seen by the next full reconciliation, and a
  note reused from the preparation cache is still not read. A cancelled
  preparation leaves the preparation cache as it was, and publication keeps
  its locks, journal and conditional writes.
- Started by a login item, the Obsidian maintenance service asks its project
  loader once, and a loader that answers a promise there is refused and
  recorded as at any other start, ending with 0. Before, the promise reached
  the workspace resolution, and a refused one ended the process with an error
  that the service manager answered by starting it again. The loads behind a
  plugin's status requests are counted in the service's status document
  (`statusLoads`), and the service log gets a `status-project-loaded` line
  only for a load that failed or was given up (the first in a row, then when
  the row is 2, 4, 8 and so on long), the first that answered after a failure,
  and one that held the event loop for a second or more. A regular
  configuration file the system resolves no path for (some Windows volumes)
  is compared by its own path and bytes, instead of the project being loaded
  at every request.
- A publication of the Obsidian maintenance service that is stopped or refused
  on the way is recorded and cleaned up as what it was. A caller's stop after
  the journal was opened (a setting that changed during the tick,
  `mixed-read`, or a cancellation) is recorded in the journal's last entry
  under that stop's own code instead of `publisher-error`; restart recovery
  reads such a journal as before. A configuration file that cannot be read
  again at a wait (no permission, an I/O error, no descriptor left) refuses
  that view as `mixed-read` and has the next tick read everything again;
  before, the raw error ended the tick, and the views after that one were not
  prepared. A refusal raised while candidates are being staged (the vault's
  folder replaced or gone) is still reported under its own code, now after
  the candidates it staged are removed; before, those staged ahead of the
  journal stayed in private staging, where restart recovery never looks. And
  the service reads an explicit `prepareViewCooperatively: null` among its
  engine seams as the engine does: there is no cooperative preparation, so a
  replaced `prepareView` prepares the view.
- The desktop acceptance procedures (`scripts/obsidian/desktop-receipts.mjs`,
  maintainer tooling that is not shipped) no longer signal the isolated app
  by its process number outside the small-fixture run: quitting signals it
  through the handle spawn returned and waits on that handle, a launch that
  gives up signals the app's process group only while that handle still
  holds the app, and a launch under the user's own HOME is refused before the
  stale command-line socket there is removed. In the small-fixture run, a
  process first recorded from a process table passes lineage on only from the
  next read; a process the table shows, unrecorded, under a parent that
  exited or changed during the read is remembered until it is seen gone, and
  the directories are kept while it is there; and the app log copy's credit
  is charged back when a directory is kept after all, with the excess over
  the output bound's allowance reported.
- `atelier obsidian`, the Obsidian maintenance service and its login item take
  `--personal-home DIR` instead of `--project`, and then follow the generation
  last confirmed in that private home of a personal workspace. The head of the
  selection history is read, that generation is loaded (composed in a worker
  for the service), and the head is read again; a head that moved refuses
  `personal-selection-changed`. Nothing confirmed publishes nothing, each with
  its own code (`nothing-selected`, `stale-generation`,
  `selection-history-corrupt`, `personal-home-unavailable`, or the module's own
  code for a home that is gone), and nothing falls back to another project.
  The service locates its workspace from the home alone through a new
  `locateProject` option, so it starts whatever the selection; a service given
  only a loader that answers a promise is still refused at start. The engine
  observes the selection's record and the next one, so a confirmation or a
  history cut short is loaded at the next tick, and reads the history again at
  every full reconciliation. `status` reports the confirmed generation, and
  nothing here confirms one. Who may see a bound vault is not decided: it stays
  the machine's audience setting, none by default. `readPersonalSelectionHead`
  is added to `@mnstry/atelier/personal-workspace`, and the selection history is
  read without waiting on a record that is not a regular file. Without
  `--personal-home` nothing changes.
- The desktop acceptance procedures (`scripts/obsidian/desktop-receipts.mjs`,
  maintainer tooling that is not shipped) interrupt AP-03's service only
  after a healthy status, and only through the handle of the service process
  the run started; any other number is refused and the step fails. A launch
  is refused unless the instance's HOME lies inside a layout root the run
  made and is not the user's own home, however it is reached. In the
  small-fixture run, cleanup reads the process table until a read records
  nothing new before its first signal, and the run records how many
  processes one command-line call becomes. The event-loop benchmark
  (`scripts/obsidian/benchmark-event-loop.mjs`) signals its child's process
  group only while it still holds the child.

- AP-03 reports a refused interruption without losing its failure evidence.
  Separately, small-fixture cleanup remembers a child observed under a run-owned
  process that exited or changed during the process-table read, then remembers
  descendants of those children. It retains its temporary roots while those
  remembered processes remain. It also reserves estimated time for SIGTERM
  grace after reading the process tree.
- AP-03 test cleanup runs before temporary-workspace removal. It joins children
  through retained handles even when the service record is missing or malformed
  or graceful stop fails. Unheld launcher services use the existing forced-stop
  fallback, which rechecks healthy runtime identity before signalling the PID.
  A held child that does not exit within the cleanup bound fails the test.

## 0.2.0-alpha.13

- Add the public Knowledge Health workshop on the existing local Knowledge
  host: original wording, separate interpretation and four distinct responses;
  optional Review in a separate session; a selected-draft copy-only handoff
  retained with its original receipt. Exact retries do not append duplicates,
  and reopening after restart reads the same proposal. The source owner edits
  through ordinary repository tooling and reassesses; no browser source-apply
  endpoint is added. Include the installed workshop kit and receiving guidance.
- `atelier knowledge semantic` exposes the internal semantic operation runner
  (`docs/semantic-operation.md`) as eleven operations: `begin`, `status`,
  `reconcile`, `complete`, `proposals`, `contribution`, `relation`, `record`,
  `cascade`, `context` and `project`. Each reads one JSON object
  `{workspaceId, run, request}` from stdin, at most 256 KiB, in the workspace
  `atelier ingest` uses. Each operation accepts exactly its documented request
  fields, each of a declared kind; an unknown or missing field, a null
  required field or a value of the wrong kind refuses as
  `SEMANTIC_OPERATION_INVALID` before any store is opened, so nothing is
  written. Formats such as timestamps are checked by the runner. Atelier calls no model: the host supplies its raw output, candidates
  and usage (`null` when unknown), and interpretations stay pending until
  receiver records, which are caller assertions, accept them. Failures print
  `{ok:false, code, error}` with the runner's own `SEMANTIC_*` code,
  `SEMANTIC_OPERATION_INTERRUPTED` for an uncoded error, or
  `SEMANTIC_OPERATION_REFUSED` for Atelier's other refusals; `recorded` or
  `captured` details are included whenever the runner attached them. No package export
  or schema changes.

## 0.2.0-alpha.25

- Document how a host locks page scrolling around the presentation's modal confirmation without shifting the layout (pay the hidden scrollbar back as body end padding, count locks), and test that the browser binding itself never changes the host page's overflow, padding or scroll position.
- Patch the fast-uri dependency and override from 3.1.7 to 3.1.8, the patched
  3.x release for GHSA-hrr3-gc8f-f4qj (3.1.7 is in the affected range; whether
  Atelier's use was exploitable is not established). The direct dependency
  keeps packed consumers on one deduplicated copy: Ajv's own `^3.0.1` range
  resolves to it, so a bare consumer installs 3.1.8 only.
- Personal workspaces gain an explicit selection record, a read-only inventory of
  the private home, and a restore of authored inputs from an earlier generation:
  `selectPersonalGeneration`, `selectionConfirmDigest`, `readPersonalSelection`,
  `inventoryPersonalHome`, `planPersonalRestore` and `restorePersonalInputs`. A
  selection is a confirmed, hash-chained choice of the eligible generation. A
  restore accepts only a plan from `planPersonalRestore`, re-checks the exact
  current bytes, keeps them, and never widens enrollment or bindings:
  re-admitting a withdrawn repository, a changed repository identity, or a
  re-added binding refuses before any write. Each file is replaced by
  compare-and-swap, so a write that replaces or recreates the file by path
  during the restore is kept and the restore refuses; an interrupted swap
  refuses `restore-interrupted` until the listed moved copy is put back.
  Authored inputs, generations and records are never deleted; only temporary
  files are removed.
- A private-domain repository owner can let one named operator pass the local
  boundary actor check by signing a delegation
  (`docs/repo-boundary-guard.md`). It covers only `atelier boundary check` and
  the `pre-commit` path, for listed repositories, for at most 90 days. It never
  changes ownership, audiences, paths, content rules, promotion, push-content
  checks or publication. It applies only when all of these hold:
  - its ed25519 signature verifies against the owner's key in the host file
    `/etc/atelier/boundary-owner-keys.json`, owned by root in root-owned
    directories (Windows is not supported yet);
  - it is current and not revoked in that file;
  - the whole boundary policy, the managed repository set and each repository's
    root commit match what the owner signed.

  It records consent for a cooperating operator; the actor check stays
  attribution, not authentication. Delegations live in
  `boundary-delegations.v1.json` beside the policy, under the new
  `atelier-boundary-delegations@v1` and `atelier-boundary-owner-keys@v1`
  contracts; the boundary policy contract is unchanged.
  `atelier boundary delegation draft|sign|verify` prepares, signs (after
  recomputing the bindings) and inspects them. The policy validator now accepts
  the `contractVersion` and `ext` members its schema already declared; `ext` is
  ignored.
- A capability operation that has committed no longer reports `EEXIST` ("not
  entered") when its lock is removed or replaced while cleanup inspects it.
  Cleanup preserves the other file and returns the operation's result. Lock
  races in reclamation, readback and cleanup are each covered by a test.
- `src/judgment/practice.mjs` and `src/judgment/practice-evaluation.mjs` keep a
  reusable decision practice inside an ordinary Knowledge contribution
  (`docs/decision-practices.md`). They are internal: the
  `atelier.decision-practice/v0` format is experimental, not a registered public
  contract, and has no package export, CLI command, adoption store, scheduler or
  model route. A definition is prepared as a captured contribution for the
  existing Knowledge review path, and is read as adopted only from an exact
  contribution digest with a current accepted review and activation in the
  supplied history. `evaluateDecisionPractice` returns `proceed`, `stop`,
  `escalate` or `refuse` with a typed reason from declared prerequisites, count
  budgets, exact current evidence and an existing decision request and result.
  It calls no provider, and an abstention escalates. A proceeding outcome
  prepares an unaccepted reconsideration draft; nothing is appended, accepted or
  activated by the module. Inputs are bounded to a portable profile, and a
  larger history refuses `practice-input-exceeds-bounds`. The instruction
  adoption command `atelier practice` is a separate concept.
  `atelier architecture entry practical-judgment` lists both modules.
- `src/ingestion/semantic.mjs` prepares source-bound entity and assertion
  proposals from a host's extractor output, one source per input
  (`docs/semantic-ingestion.md`). It is an internal module: its `v0` formats are
  not public contracts, and it has no package export or CLI command. The host
  must already hold whole-plan read permission, which the module does not grant,
  and chooses and runs its extractor. The module makes no provider call, durable
  write or graph change, and claims no extraction quality. `readSemanticProposals`
  gives a search view that rereads the cited evidence. Proposals and identity
  mappings stay pending and carry no authority: identity, semantic acceptance and
  activation remain separate decisions of the existing knowledge review owner, and
  this release maps nothing into knowledge review or activation records.
  `atelier architecture entry knowledge-stewardship` lists the module.
- A personal workspace bound to the Obsidian projection is served from the
  canonical build, with the composition's link-target rule and the engine's file
  cache. A graph is used only under a validity key the composition confirmed.
  Its inputs are read before the composition runs. The engine, and the
  proposal adapter it runs, compose in a worker with a two-minute deadline: at
  load (`loadBoundProjectOffThread`), after a change, and at every full
  reconciliation, which prepares nothing again when nothing changed. A bound
  project is loaded once. Authored and generation files the key reads are
  opened without following links or waiting on them. The adapter builds only
  when it looks at a newly observed edit. The proposal adapter answers a vault edit to a private
  note with `personal-overlay-not-proposed`, and `personal-binding-lost` now
  names the reserved settings key.

- Evidence navigation is exported as `@mnstry/atelier/evidence-navigation`
  (the pure contract checks and currency assessments) and
  `@mnstry/atelier/evidence-navigation/local` (the Node local reader, kept
  separate), with its schema at
  `@mnstry/atelier/contracts/atelier-evidence-navigation.v1.schema.json`. The
  schema and its fixtures join the contract corpus. There is no CLI command:
  search and get need a host to construct the reader with its exact plan,
  workspace and current whole-plan admission, and Atelier ships no issuer of that
  authority.
- The Obsidian projection has one route for a personal workspace. A binding
  names a private home and a generation explicitly. Every caller that builds
  the graph (the engine, view counts, source apply, the proposal adapter and the
  selection operation) then reads the composed graph, which composition checks
  again at every build. The overlay's saved views become scopes, plus an
  `everything` view. Composition refusals keep their codes, at load and at
  every build, and no view is current under one. The engine observes the
  person's manifest and overlay, so a generation that stops holding is refused
  at the next tick. A copy of a bound project that lost its binding is refused.
  `view add`, `audience` and `location` refuse on a bound project and write
  nothing, and a vault edit to a private note is refused, never applied. A
  theme is never written, and coverage is passed through unread. No command or
  service binds a personal workspace yet.

- The knowledge workspace states its supported interfaces
  (`docs/knowledge-workspace.md`).
  - Two outputs are versioned contracts: the context packet
    (`atelier-knowledge-context@v1`) and the evaluation report
    (`atelier-knowledge-evaluation@v1`).
  - The other CLI outputs, the browser routes and the sidecar's `knowledgeProject`
    option are experimental.
  - The workspace modules have no library export. `@mnstry/atelier/knowledge`
    keeps its existing exports.
  - `atelier architecture entry knowledge-stewardship` lists the workspace modules
    and the `knowledge` command.
  - `npm run knowledge:consumer-proof` installs a packed tarball into a clean
    consumer and checks the documented CLI paths, writing a receipt bound to the
    tarball SHA-256.
- Personal workspaces are exported as `@mnstry/atelier/personal-workspace`,
  with their manifest and overlay schemas under `@mnstry/atelier/contracts/`. The
  public API is these nine exports: `MANIFEST_SCHEMA`, `OVERLAY_SCHEMA`,
  `PersonalWorkspaceRefusal`, `loadPersonalManifest`, `loadPersonalOverlay`,
  `resolvePersonalWorkspace`, `planPersonalGeneration`,
  `materializePersonalGeneration` and `composePersonalWorkspace`. The composition
  is manifest-only, with enforcement `none`: filesystem access, disclosure,
  effects and the host sandbox are reported as uncovered, and no consent or
  effect enforcement is claimed. The manifest and overlay schemas join the
  contract corpus.

- The ingestion store adds `getEvidence`, which returns one exact evidence span
  after rechecking only that source and its stored attempt. Query and
  `getEvidence` both report `readScope: "all-plan"`: they read at the scope of
  the whole plan and grant or narrow no permission.
- Preserve workspace template lineage during profile adoption and updates.
  Keep profile identity in its typed adoption manifest, and refuse saved plans
  that replace the workspace lineage before installing any managed content.
- Verify exact upgrades from a real 0.2.0-alpha.12 lock as well as the
  alpha.10 lock, and check that the upgraded lock records the installed version.
- A long-lived reader of verified history (learning and ingestion stores) no
  longer wedges after one refused read; it replays from a clean copy.
- Ingestion reads take no lock and bind no workspace identity; only `plan`
  binds it, so reads work during a run and a mistyped id is not recorded.
- Inquiry graph proposals label each file, and the proposal, with the most
  restrictive audience of the sources whose material they carry.
- Coordination reports every dependency cycle regardless of record order, and a
  superseded directive stays superseded when its replacement goes stale.
- Reflective and coaching acts require Reflection, an assessment and a request
  whatever their origin.
- The responsibility commands print only their own refusals; Node, git and
  parser errors go through the typed-code rule and never show paths or input.

- Preserve the bundled readiness pack's immutable v1 content and digest so
  previous release locks can use both exact upgrade participants without a
  separate lock rewrite. Keep Discovery Harness naming in the architecture
  catalog; retain Discovery Engine in the persisted readiness pack. Add a
  real alpha.10 lock fixture, plan/application regressions and digest refusal
  controls.

- Add portable template profiles, digest-bound project bindings, staged structural
  validation and canonical read-only presentation through installed package APIs.
- Add explicit local template adoption and updates through the existing exact-plan
  upgrade engine, preserving source, local customization and adoption history.
- Reuse Git placement checks within synchronous ingestion read operations;
  recheck at operation boundaries and around writes without caching source bytes
  or integrity verdicts.

- Preserve recorded Trackable calendar resolutions across host timezone-data changes; retain verified-chain export when legacy replay cannot reconstruct state.

- Correct unchanged instruction re-adoption and preserve literal replacement text during revisions; add recovery and neighboring-slot regressions.
- Recover recognized dead capability operation locks without requiring an adoption journal; preserve live, uncertain and replacement owners.
- Add portable Trackable definitions, shared preview/runtime rules, durable scoped reference storage and correction.
- Add evidence-qualified Reflection, one-authority Interaction delivery, and bounded cross-repository Coordination views.

- Reconcile eight responsibility names and typed consumer bindings; preserve historical aliases.
- Connect durable ingestion to source-current knowledge context and graph proposals.
- Add situated judgment and native ADR adapters, capability feedback, and recoverable scoped instruction adoption.
- Include a provider-agnostic research starter and Practical Judgment operating skill.

- Add Knowledge Harness, Fabric-derived Build Harness and shared typed handoffs, with immutable local history, intake and inquiry bridges, graph activation, correction propagation and version-bound skill feedback.

- Add local Discovery and Research Harnesses with versioned inquiry records,
  portable research handoffs, reproducible basic belief calculations, evidence
  dependence and withdrawal checks, and reviewable graph proposals. Add separate
  capability packages and version-bound Skill Steward feedback. Rename the
  discovery workflow through the architecture catalog while retaining the
  bundled readiness pack's persisted title, identifiers and digest.
- Add an experimental progressive local ingestion runner with exact plans,
  bounded deterministic text/CSV/JSON extraction, immutable intake reuse,
  resumable attempt accounting and source-verified lexical queries. Add a
  JSON stdin CLI and structural evaluation that retains missing cases and
  unknown costs. No model dispatch, automatic semantic acceptance or native
  desktop admission is provided by the portable runner.

- Add a portable local learning lifecycle: Evidence, proposals, exact decisions,
  explicit harness activation, withdrawal and retained history. Include a JSON
  stdin CLI, private graph/export projections, bounded proposal-assistance
  adapters and compatibility with existing skill observations. Local actor
  assertions do not authenticate users; check artifacts remain inert and hosts
  retain execution and access authority.

- Recompile cached JSON Schema validators when caller-owned schemas change; preserve unchanged-schema reuse and fresh compilation for non-JSON schemas.

### Added

- Add opt-in knowledge dashboards and source-bound coauthor flows, sharing private drafts between the local browser and CLI, with evidence comparison and restart recovery.

- A `knowledge-workspace` starter, mirrored `atelier-knowledge-setup` agent
  skills, and `atelier knowledge check|context|evaluate`: question-led ontology
  coverage, complete source context within an exact byte budget, and a lexical
  versus graph comparison with source-digest and directed-relation checks.
  Local operator output carries no expression or execution permission. Token
  estimates remain distinct from measured usage and accepted work.

- `atelier enroll documents [--audience private] [--dry-run] [--json]` writes
  a minimal `<file>.kg.json` sidecar next to every `.html`, `.pdf` and
  `.docx` document the knowledge graph reads that has none, so an adopted
  vault with attachments, a static website or a folder of documents can pass
  `atelier graph` without hand-written sidecars. Each sidecar carries the
  document's title, the domain, lifecycle and status the graph infers, the id
  `<repo>:asset:<path>` (with a short digest when two paths fold to one id)
  and the audience `private`. `--audience` picks another, which the
  repository's boundary policy must allow; a refusal is typed
  (`enroll-audience-not-allowed`) and names the allowed audiences before
  anything is written. An existing sidecar, including one Git ignores or a
  link with the sidecar's name, is never changed, and sources are never
  changed. See `docs/install.md`.
- `atelier adopt --enroll-documents [--audience AUDIENCE]` adopts and enrolls
  in one step, checking the audience against the policy before adoption
  writes anything.
- A login item keeps a workspace's vaults fresh after you log in:
  `atelier obsidian service unit --install [--consent-actor ID]
  [--adapter=obsidian-cli]` installs a launchd agent on macOS
  (`~/Library/LaunchAgents/ai.mnstry.atelier.<project>.<workspace-id>.plist`)
  or a systemd user unit on Linux
  (`~/.config/systemd/user/atelier-obsidian-<workspace-id>.service`), after
  recording a consent that covers startup (`--consent-actor ID`; at a
  terminal, the actor already recorded or else the account's name). A
  service of an earlier release still running is stopped just before the
  unit is loaded, so the unit's first start runs the installed release.
  `service unit --remove` lowers the consent to the service alone, removes
  the item and starts the service again at once for this session only;
  `service unit --print` shows what `--install` writes. The answer is
  remembered as the machine settings' `loginItem` decision (`on`, `off`), and
  `atelier obsidian settings` names these commands as the way to change it. The unit runs the package installed in the project,
  by its path, with the Node that installed it (its real path), the search
  path you had (absolute, non-temporary entries), in `/`, and names the data
  root the workspace was resolved under and the workspace
  (`--data-root`, `--workspace-id`), so the service at login finds that
  workspace whatever its manager's environment carries, and records a refusal
  there when the project no longer leads to it. launchd: `Standard`
  process type, `RunAtLoad`, `KeepAlive` `SuccessfulExit` false,
  `ThrottleInterval` 60, `ExitTimeOut` 60, output to
  `state/service/login-item.log`. From `npx` without a package installed in
  the project it refuses (`login-item-needs-installed-package`); Windows is not
  offered (`startup-platform-unqualified`); without a user systemd the answer
  is `login-item-unavailable`. The installed item is recorded in
  `state/service/login-item.json` (`atelier-obsidian-login-item/v1`).
- Once a login item is installed, `service start`, `open` and the replacement
  of an outdated service start the service through launchd or systemd
  (`kickstart -p`, `systemctl --user start`) instead of as a child, and accept
  the service that proves itself with the entry the item runs. A unit that
  differs from what would be written now is written again and reloaded, and
  `open` says `login item refreshed`. An item switched off in System Settings
  or with `systemctl --user disable` is not forced: it is neither written
  again nor started through its manager, and the service is started for that
  command only.
- A service started by a login item (`--startup`) keeps its own bounded
  `service.log`, exits 0 on a refusal as well, so it is not restarted every
  minute, and records how its start ended in `state/service/last-startup.json`
  (`atelier-obsidian-last-startup/v1`); `status` shows the login item and
  `the login item did not start the service: <code>` with the next step. After
  each tick it compares its package on disk with the release it started with
  (file status first, then a digest of `src/`, `contracts/` and `plugins/`
  and the version) and exits 75 after the tick when it changed, which its
  manager restarts on the new release.
- `atelier obsidian uninstall` removes the login item and stops the proven
  service, and starts nothing. Vaults, private state, the project file and
  Obsidian's vault list are kept, and it prints where each is.
- `readReleaseIdentity({ root })` reads a package's release identity now,
  uncached; `releaseIdentity()` stays its cached form.
- The production service manager refuses under the Node test runner
  (`real-login-item-under-test`) and when HOME is not the account's own home
  directory (`login-item-home-mismatch`), since launchd and systemd register a
  unit in the account's real session whatever HOME says.
- `atelier obsidian open` gets through the Obsidian states it used to stop
  at. For an Obsidian that is installed and never started (no
  `obsidian.json`), and only while the process table shows that no Obsidian
  runs, it creates the settings file with the view's vault flagged open and
  the command line on, exclusively (a file the app wrote first is kept), in a
  settings folder made private to you when it is missing; Obsidian then opens
  the vault at a plain start (`registration.how: created-settings`). Whenever
  it writes Obsidian's vault list with the app quit, it also turns the
  command line on (`cli: true`) in the same guarded write, with the backup of
  the file as it was; a listed vault whose switch is off is written for the
  switch alone. With `--restart-obsidian`, a running Obsidian that cannot be
  reached (its command line off, or no vault open and the view's vault not in
  its list) is quit with SIGTERM to its proven main process only, the vault
  and the switch are written once it has gone, and it is started again
  plainly, reopening the vaults it had open (macOS only). Without the flag,
  those states answer `app-cli-unavailable` / `cli-turned-off` and
  `app-version-unsupported` / `no-vault-open`, naming it. The flag is never
  implied and every other operation refuses it. Every write and the restart
  are shown in the answer (`obsidianSettings`, `restart`). Before any signal,
  `open` checks, reading only, that the write can succeed (otherwise it
  answers that refusal and leaves Obsidian running; an Obsidian at its
  starter window with no `obsidian.json` yet is the create case) and, right
  before the first signal, keeps a copy of `obsidian.json` that the same
  run's write does not prune. On macOS the main process can stay after the first
  SIGTERM, with its windows closed; Electron handles only the first SIGTERM as
  a quit, and a second one ends the process at once, without its quit
  handlers. `open` sends that second one only when the same process has
  stayed alone, with no window or helper, at two readings at least 5 seconds
  apart; never a third, and never another kind. `atelier obsidian --help` names every option of the
  command, `--wait-ms` included. See "What `open` does in each state of
  Obsidian" in `docs/obsidian.md` and "Obsidian's vault list" in
  `docs/obsidian-contract.md`.
- Views can be declared without editing JSON:
  `atelier obsidian view add ID (--all | --folder PATH [--folder PATH ...] [--repo R] | --tag T) [--expand DEPTH:MAX] [--default]`
  adds a view to `atelier.project.json` (and `.atelier-local/` to
  `.gitignore` when that folder is not ignored), and never commits. It shows
  the change as a diff and how many notes the view would show on this machine,
  with how many of the notes it selects are withheld for carrying no
  classification or an audience that is not admitted. A view that would show
  no note is refused with `view-would-be-empty` unless `--allow-empty`. A
  person at a terminal is asked before anything is written (`--yes` answers
  beforehand; no answer within 10 minutes writes nothing); for anyone else the
  command is the consent. The file is rewritten only when it is in the form
  Atelier writes JSON in, so the change is the view and nothing else
  (`project-config-format-unknown` names the member to add by hand
  otherwise), atomically, keeping its mode, and only over the bytes it read
  (`project-config-changed`). A file that is not UTF-8 is never rewritten
  (`gitignore-not-utf8`, or `project-config-format-unknown`). Every new text
  is written and synced to disk before any file is replaced; a failure after
  that says which files changed (`project-files-partly-written`), and no
  temporary file is left beside them. The first view is the default. `view list` and
  `view show ID` are `scope list` and `scope show ID`.

### Changed

- Where a workspace's vaults live can be decided, and a visible folder can
  hold them: `atelier obsidian location set DIR` (`~/Atelier`, say) records
  the `location` decision. Each view not published yet is then given its own
  folder there at its first publication, `<project> (<view>)`, which is also
  the vault's name in Obsidian (`harbor-notes (everything)`; a number inside the
  parentheses when that name is taken on the disk or by a vault the app lists).
  The folder is created exclusively and private to this user, and its
  allocation is recorded once in the workspace's private state
  (`atelier-obsidian-vault-allocation/v1`, `state/allocations/<view>.json`,
  with the folder's real path, device and inode, which the maintenance service
  checks at every tick and the publisher before it writes, before each note
  and before its commit: another folder put
  where the one made was is not published into, `vault-allocation-replaced`,
  nor is the same folder reached through a link put on the way since,
  `vault-allocation-moved`; on Linux a folder made after the original was
  removed can be given its inode number, see Known limits in
  `docs/obsidian.md`. A folder that has gone is made again by the next tick,
  only where its recorded real path leads and only where a location would be
  accepted: never inside a repository, the project, the private state, a vault
  Atelier publishes or one the app lists; a vault removed, moved or replaced
  while it was being published stops that publication (`vault-root-moved` for
  a vault under the data root), and the running service, without a restart,
  publishes into it again once it is put back or made again: at once, or, for
  a folder made again after a publication stopped just before its commit, at
  the next change at its sources (`vault-note-missing` until then). A published view whose vault cannot
  be found (its record was lost, or a view published under the data root lost
  its `vaults/<view>` folder, which was made again before) is refused,
  `vault-allocation-lost`, never published again into a new, empty vault;
  `status` and `open` name the way back),
  which the recovery store reads: the engine, source apply, the proposal
  adapter, `open` and the plugin's service paths (its hello, the person's
  choice to turn it off, drift) all find the same vault. So does
  `viewVaultRoot` of `@mnstry/atelier/obsidian`, which answers the allocated
  folder now, and may refuse, typed (a record that cannot be read, or was
  lost); pass the workspace id as its third argument: without it the name of
  the workspace's private-state folder is taken as the id, as before, and a
  record that does not match it is refused. A vault published before stays
  under the data root, and a workspace that decides nothing publishes there as
  before. A folder inside a repository or the project, inside a vault Atelier
  publishes or one the app lists, or on another volume than the data root is
  refused, through links and in any letter case; a synced one needs
  `--allow-synced-location`; a macOS-protected one is warned about. The app's
  list is read through the app when it answers, else from its settings file;
  while it cannot be read, no folder is allocated (`app-vault-list-unreadable`,
  tried again at the next tick). A view whose folder cannot be allocated is not published
  and its freshness says why, while the other views go on: a folder that
  cannot be made (`vault-location-unusable`: a file in the way, no
  permission), one inside Atelier's private state
  (`vault-location-inside-private-state`, refused by `location set` too), an
  allocation record that cannot be read or names a folder inside a
  repository, each stops its own view only. `location show`
  and `status` (`scopes[].vault`) say where each view's vault is, or why it
  cannot be read. Consent to a synced folder is not recorded, so it is not
  checked again when a folder is allocated or made again; a link on the way is
  followed only at a view's first allocation (Known limits).
- A vault that is only yours shows the notes that carry no classification:
  `atelier obsidian audience set me` now records `unclassified: shown` with
  "only you", and every path that builds a view (the engine, source apply,
  the proposal adapter, `selection`) admits them through one rule,
  `eligibilityFor`. A list of audiences never shows them, even one that names
  every audience "only you" stands for. Such a note is shown only when its
  bytes read as a note the way the emitter reads every note, so a file that
  cannot be published stays withheld instead of stopping the vault. Deciding
  it changes the eligibility revision, so every view is rebuilt at the next
  tick. A decision recorded as "only you" with them withheld keeps them
  withheld until `audience set me` is run again. `view add` counts what a
  view would show the same way, as "only you" while nobody decided. Since
  the maintenance service publishes no note until someone decides who may
  see, `view add` then names `atelier obsidian audience set me` as the next
  step, before `open`; and a view refused as empty because no audience is
  admitted (`audience clear`) is told to decide who may see, not to classify
  notes. A note whose labels cannot be known is never shown: front matter
  Atelier cannot read, or a top-level `kg` key that is not a block, may say
  `sensitive`.
- A view's first publication into its allocated folder no longer waits for an
  Obsidian that runs and cannot be coordinated with (a vault open, its command
  line off, no vault open, or a version below the floor). While the app's own
  settings file names neither the folder, a folder above it nor one inside it
  (read, not guessed: a missing or unreadable file, an entry with a `..`
  segment, or a Flatpak or snap build, gives no such evidence), the publisher fills the vault in its own process by
  creating files only (journal `mode: 'direct-unheld'`). Anything that would
  replace or remove a file, or write a settings file over one that is there,
  refuses as `editor-uncoordinated` and writes nothing. The evidence is read
  again before the first file and every two seconds, and once it is gone
  nothing more is written or committed. A run that completes is committed
  before `open` adds the vault to Obsidian and opens it. A run that stops
  partway commits nothing: the list names the folder meanwhile, a settings
  file with other bytes is already there, or an interrupted run left a
  replacement or a removal. The view then falls back to the coordinated path,
  so `open` may add the vault to Obsidian and open it before it is complete,
  and the rest, every replacement and removal included, is published through
  the app with its usual checks. While the app does not qualify, a run stopped
  that way reports the app's own refusal (`app-cli-unavailable`, say), and
  `open` answers it without adding the vault unless asked to restart
  Obsidian; with the app running and no vault open, a vault the app already
  lists is still opened by its path, as before. The plugin's entry written this way counts as offered until the
  plugin says hello. A later generation, a vault under the data root, and
  every other case publish and refuse as before.
- The Obsidian machine settings of a workspace remember what a person decided
  once, so no later run has to ask again or be told again: who may see the
  vaults, where they live, whether maintenance starts at login, and that the
  installed app may be reached. The document is now
  `atelier-obsidian-machine-settings/v2`, with a closed `decisions` member,
  one entry per decision (`audience`, `location`, `loginItem`, `adapter`),
  each null until decided and otherwise stamped with when, by whom when known,
  and how (`question`, `command`, `defaults`, `v1`). The audience decision
  also says whether notes that carry no classification are `shown` or
  `withheld`: only an "only you" decision may show them, and every decision
  made today withholds them. A v1 document is read as the v2 document it
  stands for and stays v1 on disk until the next write, which writes v2; an
  audience list set before is carried over as that person's decision, with
  unclassified notes withheld as they were. A release up to 0.2.0-alpha.12 refuses a v2 document
  (`invalid-machine-settings`), so after an upgrade a maintenance service
  still running the earlier release fails its ticks until it is replaced:
  `atelier obsidian open` and `service start` replace it. `atelier obsidian settings` shows what is remembered and
  how each answer is changed; `status` carries the decisions and a one-line
  summary.
- `--adapter=obsidian-cli` is needed once per workspace. Given to `open` or
  `service start` of an enabled project, it is remembered before anything
  starts, and later runs of the real command-line entry reach the app without
  it (`service unit --print` too). A remembered adapter is never used under
  the Node test runner (`remembered-adapter-under-test`), and never by a
  caller that passes its own seams; the decision is one pure rule,
  `selectAdapter`.
- The first start of the maintenance service records who allowed it: still
  `--consent-actor ID`, or now, for a person at a terminal, the name of the
  account the command runs as, which the command says it recorded. A person
  is at a terminal when standard input and output are both terminals and
  nothing says otherwise: `--json`, the new `--no-input`, a `CI` environment
  or `ATELIER_NONINTERACTIVE=1` mean nobody is (`isInteractive`). A consent
  recorded already is never replaced by a derived one, and a program still
  names its actor.
- `atelier obsidian audience set me` admits "only you": every audience of a
  note (`public`, `team`, `operator`, `staff`, `private`) except `sensitive`,
  which a vault takes only when it is named (`audience set me,sensitive`).
  Any other list is the person's own; either is remembered as their decision.
  Notes without a classification are still withheld from every vault,
  "only you" included; a later change lets an "only you" vault show them.

- `setup.include` and `setup.exclude` in `atelier.project.json` now scope
  what the knowledge graph reads. `adopt --include` and `--exclude` recorded
  them, and the `monorepo` profile required `--include`, but nothing read
  them, so a tracked build folder could not be left out and every tracked
  page needed a sidecar. Each is a path pattern relative to the project
  config's folder, in the boundary policy's `forbiddenPaths` dialect; a path
  outside the scope is treated exactly like a Git-ignored one, and a sidecar
  follows its source. A project that already sets either field gets a graph
  over that scope from this release: run `atelier graph` and commit the
  result. Both values must now be relative (the contract's `pathString`), and
  `adopt` no longer writes them as `null`. The decision is recorded in
  `docs/install.md`.
- `atelier graph` ends its error list with a `Next:` line naming
  `atelier enroll documents` when a document has no sidecar.
- `service unit --print` prints the unit `--install` writes: on macOS under
  the label `ai.mnstry.atelier.<project>.<workspace-id>`, with process type
  `Standard` instead of `Background`, the search path, `WorkingDirectory` `/`
  and output to `login-item.log` instead of `service.log`; on Linux with
  `Environment="PATH=…"`, `WorkingDirectory=/` and `TimeoutStopSec=60`.
  `buildStartupAdapter` takes `searchPath`, and its working directory is `/`
  unless one is given. A service records the path it was started by beside its
  real path (`executable.ext.invokedAs`), and the busy proof accepts a process
  table that names the entry through it.
- Whether a running maintenance service is of an earlier, the same or a
  later release is measured against the entry that would be started: its
  digest and the release of the package that entry's path names, read now.
  With a login item that is the project's own package, whatever package the
  command runs from, and a re-pointed link or `file:` install is read where
  it leads.

### Fixed

- `atelier obsidian open` with a view the maintenance service did not publish
  because Obsidian's command line is off now answers `app-cli-unavailable` /
  `cli-turned-off` with its next step, instead of the view's own
  `not-prepared` or `stale-readable`: such a view counts as one the app kept
  from publication, which `open` publishes once the app holds the vault.
- `atelier obsidian service start` replaces a maintenance service of an
  earlier release still running after an upgrade, as `open` does (stopped
  through its own listener, the installed release started under the consent
  already recorded, `replaced: 'outdated'`), instead of answering that it is
  already running while that service fails every tick on the new machine
  settings. A service of a later release is left running (`release:
  'later'`).
- `atelier obsidian open` no longer answers `app-cli-unavailable` /
  `vault-open-cli-silent` on the first silent round after it launched the
  vault. A version only Atelier's plugin gave, with no answer for the vault,
  now has to be seen in two rounds in a row: one version call that timed out
  while Obsidian was busy opening its window made `open` report a command
  line that was only slow as switched off. A wait that ends right after one
  such round still gives that answer, not `launch-failed`.
- A view kept `current` while a plugin file it pins waits for Obsidian (a
  drifted `data.json`, say, while the app cannot be coordinated with) now
  says so. Its reason is `verified-by-read-back-plugin-waits-for-app`
  instead of the `verified-by-read-back` of a view whose plugin files are all
  there, and `status` and `open` add `plugin files wait for the app` to the
  plugin line, with a next step (`files: "waits-for-app"` and `next` on
  `plugin` in `--json`). A drift that publishing would only leave for the
  person again (the data file of a vault root that is a link or not private,
  a folder where a file goes) is no longer a reason to publish a committed
  generation again, so it never waits for the app and never gets that
  reason; the path is left as it is (nothing names it in `status` yet, and
  the plugin shows as not present).
- A view held because a plugin file (`plugin-file-changed`) or a settings
  file (`settings-changed`) changed while it was published, by another
  program or by the person, is still `publisher-conflict`, but its next step
  no longer tells the person to close another publisher: it names the file
  that stopped the publication and says that the view is retried
  automatically.
- A plugin-file drift that publishing cannot repair (the data file of a vault
  root that is a link, say) was published twice whenever the maintenance
  service started: once by the start's own tick and once more when the
  service first compared the plugin files with the disk, or when that tick's
  publication changed the pinned files. What that publication could not
  change (a file as pinned, or one that holds what it held before the tick
  under the same pin and vault root) is now taken as seen, and such a drift
  is no longer a reason to publish a committed generation again, so asking
  about it at most once more writes no vault file. A plugin file another
  writer removes or changes after the publication, even during the same tick
  (brought back to its old bytes after a publication that changed its pin,
  say), unless it holds again what it held before the tick under the same
  pin and vault root, and a path the person repairs before the tick ends,
  are still written at the next tick.
- `atelier obsidian open` with Obsidian quit and the view's vault already in
  Obsidian's list but closed: Obsidian started plainly does not reopen such a
  vault, so a link it refused just after starting left `open` to wait and
  answer `launch-failed` / `app-did-not-answer-for-this-vault`. `open` now
  hands the link once more to the Obsidian that now runs, through its
  command-line tool only (never the operating system, since this `open`
  started it), before it answers that. A vault the list flags open is not
  asked twice.
- `atelier obsidian --help` lists `plugin show | on` and `policy digest`, which
  0.2.0-alpha.12 ships but left out of that help (the operations themselves
  worked, and `atelier obsidian help` showed them). A test now fails when a
  built-in obsidian operation is missing from it.
- The project readiness artifact (`atelier-output/atelier-readiness.json` by
  default) records `graph.path`, `projection.outputRoot` and
  `projection.entry` relative to the project configuration directory, in POSIX
  form, instead of as absolute paths. `atelier readiness --check` and
  `atelier generated check` now accept an artifact written in another checkout
  of the same project, and the artifact no longer names the machine's
  directories (which could include the account name). An exact upgrade
  candidate's readiness bytes now match what `atelier readiness` regenerates
  there; before, when the path to the candidate passed through a symlink (as
  macOS temporary directories do), the check reported the new candidate
  stale. `atelier upgrade explain` no longer warns that readiness bytes can
  contain absolute host paths. An artifact written by an earlier version is
  reported stale once; run `atelier readiness` to rewrite it and review the
  difference.
- `atelier dev` run before `atelier build` (straight after `atelier init`,
  for example) printed Node's raw `[ENOENT] ... lstat '<absolute path>'`
  with no next step, and after `atelier graph` alone a redacted
  `[internal-error]`. Both are now `projection-output-missing`, naming the
  output folder relative to the project config (never as an absolute path)
  and the next step: run `atelier graph`, then `atelier build`, with the same
  `--project` path. `atelier dev --help` (and `server --help`) now documents
  `--port=PORT`, the `PORT` variable, the 8137 default, and `--review`.
- The CLI printed any error that carried a string code verbatim, so Node's own
  errors (`ENOENT`, `EACCES`, `ERR_*`) reached the terminal with the absolute
  path Node puts in their message, no next step, and exit 2. Only Atelier's
  typed codes (lowercase words joined by hyphens) are now printed verbatim.
  Any other error is `[internal-error]` with exit 1, naming only Node's code
  and system call, for example `(ENOENT from lstat)`. `ATELIER_DEBUG=1` still
  prints the full error.
- Obsidian source apply could reject with an untyped `ELEAFCHANGED` error. This
  happened when another program renamed a new file over the source while the
  published note was being prepared again, between the look at the path and its
  open. That is a source being written: the apply now refuses `stale-source`
  (cause `changed-while-reading`) and writes nothing. A preparation that fails
  for any tolerated reason is no longer kept for its scope and generation; only
  one that succeeded is reused.
- Obsidian source apply answers three more races with another program typed.
  An enrolled source removed while apply builds the graph used to reject with
  an untyped `ENOENT`; it now refuses `corpus-unreadable`, with the system code
  as the cause, and writes nothing. When a publication replaced the pointer to
  the current manifest during an apply, the read used to reject with an untyped
  `ELEAFCHANGED`. The pointer is now read again, up to five times, and one that
  keeps changing refuses `manifest-unavailable` (cause `changed-while-reading`).
  A source replaced while the published note is prepared again now leads to a
  fresh preparation, up to three in all. If the source was saved with the same
  bytes, or another source of the scope was replaced, the edit applies instead
  of refusing `published-note-unavailable`. Observation of pending edits on a
  tick had the same gap: a source replaced while its note was prepared again
  raised an untyped `ELEAFCHANGED` from the tick. It now refuses that edit
  `stale-source` when its own source bytes changed, and otherwise refuses
  `published-note-unavailable`. The failed preparation is no longer kept, so the
  other edits of that generation in the tick are still observed.

## 0.2.0-alpha.12

### Added

- Atelier's own Obsidian plugin (phase 1: presence and status). Every vault
  the maintenance service publishes now carries it under
  `.obsidian/plugins/atelier-projection/` with its entry in
  `.obsidian/community-plugins.json`; the person never installs anything, and
  Obsidian asks once per vault whether to trust the vault's plugins. Once
  trusted, a status bar item says whether the view is current, updating, held
  for an edit, stale or out of reach of the service, and "Atelier: show
  status" says why. The plugin writes nothing, runs nothing it is sent and
  reaches only the workspace's maintenance service on its literal loopback
  address. Without it (restricted mode, an app older than 1.13.7, before the
  prompt is answered, or turned off in the vault) everything works as before.
  See `docs/obsidian-plugin.md`.
- A person who turns Atelier's plugin off in a vault, or uninstalls it there,
  is followed. Once the app has the plugin's entry in
  `community-plugins.json` (it was in place before an app opened the vault,
  or the plugin ran there), a list without it is recorded as the person's
  decision (private state, `state/plugin/choices/`): the entry is not added
  back, a deleted plugin folder is not made again, and the plugin files still
  there are kept current. An entry published while an app held the vault is
  only offered until then, since that app may write back the list it read
  before, and a list without it is no decision of the person's. `status`, `open` and the new
  `atelier obsidian plugin show` report `turned-off-in-this-vault`. Turning the
  plugin on again in Obsidian's settings is followed the same way;
  `atelier obsidian plugin on --scope ID` brings the entry and the files back
  (the way back after an uninstall): at once, on a tick that names the view,
  while the maintenance service runs (with `--adapter=obsidian-cli`, one of
  an earlier release is replaced by the installed one first, as `open` does),
  and otherwise at the view's next publication.
- The maintenance service answers five plugin commands (`/plugin/challenge`,
  `/plugin/hello`, `/plugin/lease`, `/plugin/release`, `/plugin/status`,
  protocol `atelier-obsidian-plugin-channel/v2`) and grants presence and
  read-only status of one view to a plugin that proves it holds that vault's
  key. The key is random per vault, kept owner-only in private state and in
  that vault's plugin data file, and never crosses the wire: the service
  proves it holds the key over its own exact address before the plugin sends
  anything that names the vault, and every later request and answer is sealed
  with a key for that session and a counter that only goes up. A program that
  takes the service's port while the service is down learns nothing it can
  use: an answer the session's key does not seal ends the session in the
  plugin, so such a program receives one command of a session at most; a
  challenge is answered once and only within thirty seconds of the time it
  names, and at most four handshakes wait per view. `status` reports which
  views a plugin holds open, and so do `atelier obsidian status` and `open`.
- While one launch of the plugin holds a view open and the command-line
  tool gives no version (no vault open yet, or no answer in time), the app
  version the plugin reports counts as checked (reason `plugin-reported`), in
  the service's adapter factory and in `open`, unless the process table shows
  no app running (a lease outlives a crashed app by a few seconds, and then
  vouches for no version). A version the tool does give
  decides, since the tool may reach another app holding the same vault, and
  whether the app and its tool are installed is still the probe's answer.

### Changed

- Node.js 24 is supported alongside Node.js 22. The engines range is now
  `>=22.18.0 <23 || >=24.13.1 <25`, so an install on Node 24 no longer warns.
  Graph and projection files come out byte-identical on either major: CI runs
  the complete suite on 24.13.1 and on the newest 24, and a new
  `cross-node-bytes` job builds one workspace on 22 and on 24 and compares
  every file written. The byte-determinism test names the supported majors
  and checks them against `package.json`. The floor is 24.13.1, not the
  first 24 LTS, because earlier 24 releases have an `fs.rmSync` defect
  (nodejs/node#61020): removing a symbolic link to a directory throws
  `EISDIR`, and a broken symbolic link is silently left in place. The
  complete suite fails on 24.11.0 for that reason.
- **Breaking:** Obsidian generation manifests of the new vault layout are
  `atelier-obsidian-generation-manifest/v2`, a new contract major that records
  `layoutVersion: 2` and each note's identity region, and a vault an earlier
  release published is laid out again once (below). The v1 contract is
  unchanged and still validates every generation an earlier release wrote; a
  reader of generation manifests must accept both majors.
- Obsidian views are laid out in vault layout 2, so a file name reads as the
  note's title and the vault reads as the repositories. Folders mirror each
  repository under a folder named after it, so a view's folders show the
  repository identity and source directory chain of its notes, as its notes'
  `atelier-repo` and `atelier-source` properties do; this is acceptable for
  every vault, scoped ones included. A note's file name is its title (the
  front-matter `title`, else its first H1, else the file stem as written),
  with a trailing source extension dropped and made safe for macOS, Linux,
  Windows and Obsidian links. Two notes of a view that would share a name in
  one folder, compared case- and normalization-insensitively, are told apart
  by the source file stem and then by a short stable id; a name that collides
  with nothing carries no hash. A wrapped file keeps its own name beside its
  note (`<file name>.md`), and an embedded file is copied to its mirrored
  path. Links name their target by its full vault path. A repository folder
  that would be `notes` or `attachments` spelled another way is told apart by
  a short id, since an upgraded vault keeps those two folders of the earlier
  layout.
- Each view allocates its paths among its own notes, seeded from what its
  prior generation published: a path does not change on retitle or when
  other files come and go, a note that leaves the view releases its path
  there (a renamed source takes its name back), a note of another view never
  causes a qualifier, and a lost path registry costs no view its paths. One
  identity may have different paths in different views. The registry keeps
  each view's allocation in a section of its own, and drops the sections of
  views the engine no longer maintains. `@mnstry/atelier/obsidian/materialize`
  adds `allocateViewPaths`; `allocateWorkspacePaths` is deprecated: it still
  allocates the earlier layout's paths for a whole workspace, exactly as
  before, and Atelier no longer calls it.
- A source that does not fit is laid out anyway and reported, never a reason
  to refuse the workspace: a folder chain too long for the path budget keeps a
  readable prefix and a short stable id, or, when not even that fits, the note
  sits directly in its repository's folder; a source folder that meets a file
  of the same name is qualified with an id. Only a name that does not fit even
  in its repository's folder refuses the view. What is worth a look (these, an
  author's own identity keys shadowing the generated ones, generated text that
  names a note outside the view without refusing it) is recorded in the
  manifest and the view's freshness entry, and shown by
  `atelier obsidian status`, naming the note.
- Every note names its identity in three generated front-matter properties,
  `atelier-id`, `atelier-repo` and `atelier-source`, or, when its own front
  matter could not take them unchanged in meaning, in a generated block at
  its end. An edit to them is never applied to a source.
- A vault published by an earlier release is laid out again once. Every
  earlier path is retired through the publisher's remove units: moved to the
  recovery area, or kept where it is when somebody edited it. The app's
  bookmarks, open tabs and graph positions of the earlier paths are lost once.
  A view that holds a note for an open edit keeps its earlier layout until the
  edit is applied or withdrawn, and such an edit still applies; an edit that
  closes on a tick (automatic mode applies on the tick it observes) keeps it
  for that tick, so the file the person edited becomes the published note and
  is retired like any other. See "Vault layout" in `docs/obsidian-contract.md`.
- The redaction guard is re-based on the readable layout. Atelier never
  generates a reference to a note outside a view: every path the emitter
  writes must be one allocated to the view, and every identity block names
  its own note. Generated prose repeats author text (the titles, summaries
  and tags of in-view notes), which is carried as authored; the deny-list over
  it, read as a reader sees it with the emitter's escapes removed and in NFC,
  follows the audience, as defence in depth. For a note the audience may not
  see it refuses an unambiguous identifier (an identity qualified by any
  repository, a repository-qualified path, a repository-relative path with a
  folder, a vault path) and reports a bare-word identity or a file name at a
  repository's root (`README.md`); for a note the audience may see but the
  view does not select it only reports. A view may newly refuse with
  `redaction-failure`; the refusal names the rule and the in-view note, never
  the value. Both rules run over every note, cached ones included. The deny
  matcher is one automaton: building it takes time and memory linear in the
  values it holds, on every preparation, and it reads each text once, however
  many there are.
- A focus query names each note by an anchored regular-expression path term
  (`path:/^…$/`, query version `obsidian-graph-search-paths/v2`), so it matches
  exactly the selected notes; a focus persisted with the earlier version is
  still read.
- `atelier obsidian open` makes the first open of a view automatic: Obsidian
  no longer has to be quit, and no vault folder has to be opened by hand. It
  makes the app know the view's vault as one of its vaults before it opens
  it. With Obsidian running and
  answering its command line, the vault is added through the app itself
  (`vault-open` through `obsidian-cli eval`, a constant script with the folder
  as a base64 JSON payload), verified in the app's own vault list by real
  path, and opened; `open` waits until the app answers for exactly that vault
  and then asks for the view again, so the first publication runs through the
  app with every editor check. Quitting Obsidian is no longer needed. With
  Obsidian not running, the view is published on the path with no app, and
  the vault is added to the app's `obsidian.json` before the app is started
  on it: only while the process table shows, positively, that no Obsidian
  runs (read again immediately before the rename), only a file Obsidian
  created, owned by this user and not a link, atomically (a temporary file in
  the same directory, fsynced, renamed), keeping every other key and entry,
  and with a timestamped backup beside it; a write that fails at any step
  leaves the file as it was and nothing beside it; an Obsidian that never ran
  on the account (no such file) is asked to be started once. With Obsidian running
  and no vault open, a vault the app already lists is opened by path; one it
  does not list is answered as `app-version-unsupported` / `no-vault-open`
  (open any vault, or quit Obsidian, then open again) and nothing is
  written. Every failure is typed and names its next step. See "What `open`
  does in each state of Obsidian" in docs/obsidian.md and "Obsidian's vault
  list" in docs/obsidian-contract.md.
- A tick requested over the service's listener may name one view
  (`POST /tick` with `scopeId`; `requestServiceTick({ scopeId })`), which the
  engine then prepares and publishes once more, whatever its state
  (`engine.requestPreparation(scopeId)`, a one-shot request consumed at the
  next tick), with the app's qualification asked again. `open` names its view
  on both ticks it requests. A view whose last publication did not settle is
  also tried again without a request: as soon as the app looks different (it
  quit or started, or opened or closed a vault in its list), and otherwise
  after a delay that starts at 30 seconds (`DEFAULT_PUBLICATION_RETRY_MS`) and
  doubles, up to the full reconciliation interval. Before, it waited for a
  change or the five-minute reconciliation. What the app looks like is read
  from the process table and its vault list alone (`appStateSignature({
  processes, settings })`), so nothing runs in Obsidian to find out; the app
  is asked for its version only when a view is about to be published, and
  the service's adapter factory asks it without blocking
  (`createQualifiedAdapterFactory` answers a promise for an app probe with
  `inspect()`). `engine.requestPreparation` takes a request only for a view
  the project declared at the last tick (at most 64 before the first), and
  answers whether it did. The service listener answers a POST member it does
  not know, or a view on a stop, with 400 `request-member-unknown` instead of
  409, and checks a view against the scope contract's own identifier.
- Command-line calls to the app reach only the vault they are about. A call
  about a vault names it first (`vault=<id>`), so it reaches that vault's
  window whichever window has focus; only when that id would name another
  vault first does it run in the vault's folder, and not at all when a vault
  the app lists before it at a folder above it (a home folder, say) would take
  a call run there. The vault root, the settings entry, the vault check and
  the publication bridge's check that the app holds this vault use the path as
  the file system stores it, so on macOS a data root given in another letter
  case neither hides a vault listed above it nor routes a call there, and a
  store written before, or an app that holds the vault under another spelling
  or through a link, keeps working: publication through the app, and `open`'s
  check that the app answers for the vault. Publication calls do so only while the app's list
  shows the view's vault open; every other call runs in a directory that is
  no vault. Maintenance never reopens a vault window that was closed and never
  reaches another vault, and the directory a command or service was started
  in no longer picks, or opens, a vault. `open` never adds a view's vault
  inside a folder Obsidian already lists as a vault, which would show the
  view's notes too: it answers `launch-failed` / `vault-inside-another-vault`.
  A listed folder is compared as written first; its real path is read only
  when its last component is the vault root's, so a vault on a mount that
  does not answer is never waited on. The maintenance service is started in
  the root directory.
- A view's vault that Obsidian has open in more than one window, one per
  entry of its vault list that names the folder (under another letter case,
  or through a link), is not published: a publication would coordinate with
  one window only. The view reports `publisher-conflict` /
  `vault-open-in-several-windows` (removing the extra entries from Obsidian's
  vault list clears it; closing a window may not, since Obsidian keeps the last
  window it closed marked open), and `open` answers the same, names the entries (`open in Obsidian
  as: …`, `duplicates` in JSON) and launches nothing. While one entry of the
  folder has a window, calls and `open` reach only that entry, so a closed
  entry of the same folder is never opened beside it.
- Obsidian's settings file is not written larger than 4 MiB
  (`obsidian-settings-too-large`), nor through a second name (a hard link,
  `obsidian-settings-unsafe`). Of Atelier's backups beside it, the first (the
  list as it was before Atelier wrote it) and the latest are kept. A write
  that cannot be read back is `registration-not-read-back`, no longer
  `app-started-during-registration`. A Flatpak or snap build of Obsidian on
  Linux, which never reads that file, is recognised (the build whose vault
  list was written last; its installation only when no build wrote one), and
  the file is neither read nor written for it (`obsidian-sandboxed`); the
  vault is added through the running app. An addition the running app did not answer is looked up in
  its list, and is `addition-not-answered` when it is not there, no longer
  `app-did-not-list-its-vaults`. Adding a vault through the app also puts its
  folder in the operating system's recent documents (Recent Items on macOS),
  as Obsidian's own "open folder as vault" does.
- A maintenance service still running an earlier release after an upgrade
  is replaced by `open`. Every service records the release it runs, the
  package version and a digest of every runtime module it ships (`src/`,
  `contracts/`), in its record's `executable.ext.release`
  (`releaseIdentity()`). A service of the workspace that proves itself ours
  but runs an earlier version than the installed one, the same version with
  another entry module or other modules, records no release, or refuses a
  tick that names a view (as 0.2.0-alpha.11 and earlier do), is stopped
  through its own listener and the installed release is started under the
  consent already recorded; `open` shows `service: restarted (outdated)`
  (`service.restarted` in JSON). A service of a later version (versions
  ordered as semantic versions, 0.2.0-alpha.11 < 0.2.0-alpha.12 < 0.2.0), or
  of one that cannot be ordered, is never replaced by an earlier release, so
  two installations used on one workspace do not replace each other's service
  on every open: `open` answers `service-unavailable` /
  `service-other-release`, whose next step is `atelier obsidian service stop`,
  then open again. The same version string on both sides is compared by
  content even when it cannot be ordered (a fork's `dev`), so that next step
  cannot loop. A tick refused because a concurrent command replaced the
  runtime just before is asked of the runtime that took its place, and
  nothing is restarted. A busy service is not stopped, and nothing that does
  not prove itself ours is touched. `requestServiceTick` takes the start
  options of the installed entry as `service` for this (`runtimeRelease`,
  `releaseStanding`).
- The `status` next step for `publisher-conflict` / `editor-uncoordinated`
  names `atelier obsidian open` (which adds the vault to Obsidian and
  publishes through it) or quitting Obsidian; after `open` itself tried, it
  names quitting Obsidian. `launch-failed` no longer asks for a vault folder
  to be opened by hand.
- The settings unit owns two more things in a vault: the `atelier-projection`
  entry of `community-plugins.json` (appended while the person wants the
  plugin there; every other entry kept in order; written only over the exact
  bytes the decision was made on, so a change the person makes meanwhile
  stops that unit as `settings-changed` and the view is tried again) and the
  plugin's four files, whose digests are pinned in the generation manifest
  under `ext["mnstry.atelier.obsidian"].settings`.
  Whatever occupies a plugin path is displaced to recovery, never lost; a
  plugin path a person has to repair (a link, a folder where a file goes, a
  file nobody may read, a folder nobody may write) never holds a view back; a
  generation whose plugin files the person repaired, changed or removed is
  published again as it is at the maintenance service's next tick; and
  another writer racing a plugin file makes the view try again.
  `isUserOwnedSettingsPath` answers `false` for these paths.
- Vault roots that Atelier places under its data root are created private
  (`0700`), and an existing one is made private before the plugin's key is
  written into it. A vault root Atelier did not place never receives the key
  unless it is already private, and a vault path under the data root that is
  a link to another folder never receives it, and its mode is never changed.
- A settings file nobody may read (`core-plugins.json`, say) is reported as
  `path-unsafe` and left for the person instead of failing the publication.
- `plugins/` is part of the egress scan, and the release audit requires the
  plugin's three files in the package.

### Fixed

- A publication no longer stops with an untyped `state leaf changed while
  opening` when another program replaces a note by rename at the instant the
  publisher opens it (an editor or sync tool saving the note). The note is
  read again, since every rename leaves a complete file; a note that keeps
  being replaced is reported as `disk-changed` for that note only, and the
  other notes are published. No bytes were ever lost: the publication threw
  before writing.
- `open` no longer makes Obsidian forget which of your vaults to reopen. A
  quit Obsidian started with an `obsidian://` link opens only that vault and
  drops the reopen flag of every other one; `open` now starts it plainly on
  macOS (it reopens every vault it had open, and the view's vault, which `open`
  added flagged to reopen) and hands it the vault's link through its command
  line once the app itself answers there, never through the operating system.
  On Linux a quit Obsidian is still started with the link (a known limit).
- `open` names the vault by its id (`obsidian://open?vault=<id>`) where the id
  reaches it first, instead of its path, which Obsidian matches against its
  vault list by string prefix.
- Obsidian with its command line turned off (the default of a new
  installation) answers every command with "Command line interface is not
  enabled"; that answer was read as an unreadable version. It is now
  `app-cli-unavailable` / `cli-turned-off`, whose next step names the setting
  (Settings > General > Advanced > Command line interface).
- A view whose prepared generation was already the committed one (on the
  first tick of a service, or prepared again on request) was marked `stale`
  when the app could not be qualified, for example while it ran with no vault
  open: the editor adapter was built before the publisher found nothing to
  publish. That adapter is now built only when the publisher needs one.
- After a refused publication, the tick `open` asked for did not try the view
  again (the engine attempted only views with changes), so `open` reported the
  old conflict until the five-minute reconciliation.
- `open` launched `obsidian://open?path=` for a vault the app did not know,
  and Obsidian showed "Vault not found. Unable to find a vault for the URL";
  `open` then answered `launch-failed` / `app-did-not-answer-for-this-vault`.
- The production check that the app answers for a vault parsed the app's
  answer twice and so never saw an answer; it now reads it once (twice only
  for a quoted string), compares real paths, and asks from inside the vault
  folder.
- An app whose vault window is still loading answers a command with `Error:
  Command "version" not found`; that was read as an unreadable version and
  ended `open` as `app-version-unsupported`. It is now read as not up yet.
- `atelier dev` on a port that was already taken (8137 by default) printed
  only `[internal-error] command failed without a safe diagnostic`, and the
  message that says what to do appeared only with `ATELIER_DEBUG=1`. It is now
  `port-in-use`, naming the port, with `--port=<free port>` as the next step.
  A port the operating system refuses (EACCES, usually one below 1024) is
  `port-permission-denied` with the same remedy, and a `--port` or `PORT`
  value that is not a port from 0 to 65535 is `port-invalid`, naming which
  one, instead of Node's `ERR_SOCKET_BAD_PORT`. Other failures without a
  typed code are still redacted.

## 0.2.0-alpha.11

### Fixed

- `status` now gives the same reason-specific next step as `open` for a
  publication that stopped because an Obsidian that may hold the vault could
  not be coordinated with (`publisher-conflict`, reason
  `editor-uncoordinated`). The text no longer names one cause, since the
  reason has several: another vault open, a command line that did not answer,
  an unknown process table (on Linux, any app on a system Electron), or an app
  started during an app-closed publication. The advice depends on whether the
  view was ever published. Before a first publication: quit Obsidian (on
  Linux, also any app that runs on a system Electron) so the view is
  published, then `atelier obsidian open` starts Obsidian on it. After one:
  the same, or open the view in the app as it is with `atelier obsidian open
  --allow-stale`. A concurrent publisher keeps its advice.
- The service's app qualification checks no version for an app that is not
  running, and that answer is remembered for up to ten seconds. An editor
  adapter built on it could coordinate with an Obsidian started inside that
  window, whose version nobody had checked, and publish through it in-app.
  The adapter now receives the qualification and does not coordinate, or ask
  the app anything, unless a version was checked. An answer that checked no
  version (the app was not running, or none was found) is no longer reused,
  so the next publication after the app starts reads its version and
  coordinates. A publication that stops this way is tried again on the next
  change or at the next full reconciliation, every five minutes.
- On macOS the app is found only at `/Applications/Obsidian.app`. An
  Obsidian installed elsewhere is `app-missing`: nothing is published through
  it, and publication waits while it runs. This is now documented.
- On Linux an app started through a differently named link or launcher was
  read as absent, because the process name is the name it was started
  through. A process whose name is not recognised is now identified by the
  executable `/proc/<pid>/exe` resolves to. A read failure other than a
  process that exited or whose executable this user may not read, or a table
  in which nothing resolves, is `unknown`.
- The `ps` call of the process probe had no timeout, so a hung `ps` blocked
  the service. It is killed after five seconds and the reading is `unknown`.
- Documented that from 0.2.0-alpha.10 the app-free publication path runs in
  production, with its re-probe window of up to two seconds plus one note
  while Obsidian is not running (see "Known limits" in `docs/obsidian.md`).

## 0.2.0-alpha.10

### Fixed

- A first publication refused because Obsidian runs without that vault open
  (`publisher-conflict`, reason `editor-uncoordinated`) now advises quitting
  Obsidian so the view publishes directly, instead of waiting for "the other
  publisher", which does not exist.
- The Obsidian process probe matched Atelier's own maintenance service: it
  searched every argument of every process for an `obsidian` path segment, so
  the service (`…/src/runtime/obsidian/service-main.mjs`) and anything naming
  the private data root read as a running app. With the app quit, the service
  reported `app-version-unsupported` and never published, and the app-free
  publication path was blocked. The probe now reads `ps -A -o comm=` and
  recognises the app by its executable: `Obsidian` and `Obsidian Helper…` on
  macOS, `obsidian` on Linux. On Linux a system Electron process makes the
  reading `unknown`, which is treated as a running app.
- An app running with no vault open answers every command-line call with
  `Vault not found.`, which was read as a version and reported as
  `version-unknown` or `version-unreadable`. It is now the reason
  `no-vault-open` under the existing outcome `app-version-unsupported`, still
  not qualified, and `status` and `open` say to open any vault in Obsidian or
  quit it. `open` waits for an app it launched that is still opening the vault.

## 0.2.0-alpha.9

### Fixed

- The maintenance service process could not start from the shipped package:
  its entry awaits the command contributions at top level, and the selection
  contribution shipped in 0.2.0-alpha.8 reaches the entry again through
  `opening.mjs` → `lifecycle.mjs`, so the process deadlocked on its own await
  and exited 13 before it listened. `SERVICE_ENTRY_PATH` now lives in its own
  module that nothing else depends on, and a test spawns the real entry.

## 0.2.0-alpha.8

### Added

- Add portable, typed advisory decision requests and results under
  `@mnstry/atelier/decisions`, with versioned schemas, invented fixtures and
  offline validation of evidence bindings, distributions and abstention.
  Provider execution, credentials, budgets and authorization stay with the
  host. See `docs/decisions.md`.
- Add an experimental, opt-in Obsidian projection. A project that enables
  `ext["mnstry.atelier.obsidian"]` and declares views (`full`, `scoped` or
  `focus`, with an optional bounded expansion) gets readable, linked notes of
  the enrolled workspace in a vault outside every repository, under private
  per-workspace storage. Nothing is published for a project that does not
  enable it. See `docs/obsidian.md`, `docs/obsidian-contract.md` and
  `docs/local-services.md`.
- Add eleven closed `atelier-obsidian-*.v1` schemas with valid and invalid
  fixtures, each exported under its own `./contracts/` path.
- Add deterministic materialization: note paths made of a readable title and a
  stable identity suffix, exact byte regions that invert to their source,
  embedded assets, and audience and eligibility rules that fail closed. No
  audience is admitted by default, which publishes an empty view.
- Add publication that coordinates with a running editor through conditional
  operations, with journals, restart recovery and late-writer rechecks, so
  that a concurrent write by a person or the app is retained rather than
  overwritten. It depends on an atomic file exchange and is proven on macOS
  arm64 with one app version; see the contract for what is open.
- Add a per-workspace loopback maintenance service and the noninteractive
  `atelier obsidian` command (`status`, `scope`, `audience`, `mode`, `policy`,
  `service`, `open`, `apply`, `proposals`, `conflicts`, `apply-policy`,
  `selection`). Reaching the installed app or the operating system is never a
  default: it needs `--adapter=obsidian-cli`. The app must be version 1.13.7
  or later.
- Ship the selection contribution on the command: the one-line loader module
  `src/runtime/obsidian/contributions/selection-ui.mjs` puts `selection`,
  `conflicts` and `apply-policy` on `atelier obsidian`, beside `apply` and
  `proposals`. The usage text names every contributed operation, and a
  contributed operation declares under `options` which shared options it
  takes, so `--actor` is refused everywhere but `apply run`.
- Preserve every edit made in the vault before anything is republished. A
  body replacement is applied to its source manually, or automatically under
  a scoped policy the user installs and can revoke; revocation is read again
  before every write. An edit that is not a body replacement becomes a
  copy-only proposal in the owning repository's proposal store and is never
  applied. Atelier makes no Git commit for any of it.
- Add selection binding, apply-policy setup, a read-only conflict view and an
  acceptance-receipt validator that is labelled schema validation only and
  closes no gate.
- Add the package subpaths `./obsidian`, `./obsidian/contracts`,
  `./obsidian/materialize`, `./obsidian/publication`, `./obsidian/recovery`,
  `./obsidian/edits`, `./obsidian/proposals` and `./obsidian/selection`. The
  package root exports nothing of the projection. Names ending
  `ForOracleTests` are test mutation controls, not a supported API.
- `release:audit` now requires the Obsidian runtime, schemas and documents in
  the tarball, requires every declared export to name a packed file, and
  refuses scripts, tests, experiments, receipt directories, application
  archives, receipts that name a real host or operator, and fixtures above 262,144
  bytes. The path allowlist is unchanged. A package proof packs the tarball,
  imports the subpaths from a bare consumer and publishes a synthetic
  workspace into a temporary vault with no app.
- Known limits: Windows refuses publication and source apply because no atomic
  exchange is known; the real-app suite has not been run on Linux, and x86_64
  has not been run anywhere; macOS publication needs the stock system perl;
  the app version has a floor and no ceiling; a vault body edit to a note
  whose source uses CRLF becomes a proposal rather than an apply. No adopter
  acceptance is recorded.

### Changed

- The resolver that produces `links_to` edges is now shared by the graph and
  the projection, and its behaviour changed in five classes. Graph artifacts a
  consumer has committed may differ after upgrading in exactly these classes
  and no others; each is pinned in `test/graph-knowledge-graph.test.mjs` and
  listed in `docs/obsidian-contract.md`. Regenerate committed graph artifacts
  after upgrading and review the difference.
  1. Links inside fenced code (backtick or tilde, any info string, up to three
     spaces of indent, CRLF, CommonMark fence-length rules), inside inline
     code and inside front matter no longer produce edges. Two stray backticks
     that happen to pair across a link count as inline code, and links after
     an unbalanced fence that runs to the end of the file are inside code.
  2. A link to a directory resolves to that directory's `README.md`, then
     `index.md`, testing eligibility per candidate. A link to a parent
     directory now resolves where the earlier reader missed it.
  3. A link that climbs above its own repository root and re-enters through
     the checkout's directory name is reported as leaving the enrolled roots,
     as before. It is never turned into a repository-local edge.
  4. Malformed percent-encoding in a link is a `link-href-malformed` finding.
     It no longer throws out of the graph build.
  5. The workspace graph, not repository artifacts, additionally carries
     wikilink edges and cross-repository Markdown-link edges, de-duplicated.

## 0.2.0-alpha.7

- Add a guided owner-agent upgrade skill and read-only `upgrade explain`
  reports derived from saved plans. Retain consent and provenance limits,
  distinguish staged installation from adoption, and route unsupported
  workspaces through their existing operator procedure.

- Add explicit saved-plan local upgrade transactions with private receipts,
  existing commit hooks and recovery inspection. Refuse unsupported Git
  attributes before generated writes and explain abandoned preparation state.
- `lock write` now preserves valid migration and template history and refuses
  a malformed previous lock. Inspect and repair or separately archive the
  invalid lock before retrying; history is no longer silently overwritten.

- Add a source-only Astro reference consumer for build-time presentation tokens,
  no-script reading/navigation, local-only form validation and cross-browser proof.
  Keep public-page mechanics consumer-owned; add no Astro runtime dependency.
- Patch the existing fast-uri dependency and override to 3.1.7. Clarify ordinary
  web-link navigation versus native host navigation requests.

- Validate proposed and retained adoption configurations together with their
  policy before writing; refuse an existing default policy during blank init.
  Compare manifests using their serialized JSON representation so omitted
  optional fields do not make freshly generated output stale.
- Migration: unset or correct globally exported `MNSTRY_ATELIER_ACTOR` values
  that are not declared in the current policy. Invalid explicit selectors now
  refuse even shared-only and legacy-warning checks.

- Correct shared-only attribution so ambient platform identities cannot invent
  an ownership requirement or trigger a network lookup. Preserve legacy-warning
  semantics for derived identities; Sync remains strict. Match platform logins
  only to declared logins, refuse prototype-name omissions and duplicate repos.
- Share manifest generation between project and upgrade, store a relative graph
  path, and compare parsed content independently of object-key order.
- Resolve preview commands through the scoped package from root or parent installs;
  qualify both layouts with installed health/page smoke tests. Existing preview
  configs require an explicit user update.
- Validate retained adoption policy/lock state before writing, refuse implicit
  drift acceptance, detect null-digest policy drift, and refuse init collisions
  so retries cannot overwrite authored files or reset the lock.

- Repair starter document classifications, shared adoption policy validity and
  initial adoption locks. Existing locks are retained so adoption cannot accept
  managed-file drift implicitly.
- Resolve template previews through the locally installed scoped package.
- Refuse unknown or ambiguous actor declarations, prioritize platform login over
  Git metadata, and never infer the current operator from commit history. Shared
  policy declarations do not require ownership of private repos outside the
  configured workspace. These checks remain attribution, not authentication.
- Check the generated projection manifest as well as its HTML for staleness.

- Add evidence-thresholded skill stewardship and exact-plan local projections;
  refuse unmanaged collisions, managed drift and cross-workspace confirmations.
- Add bounded immutable source copies and extraction attempt receipts, retaining
  originals and separating byte integrity from semantic acceptance.
- Add inert guide offers, revocable engagement and exact-payload consent contracts.
  No remote execution, commercial authority or proprietary implementation ships.
  See issues #33 and #34 and the skill stewardship and intake/guide documentation.

- Add experimental source-bound coauthor sessions, a private draft store, JSON
  stdin CLI and portable guided-coauthor skill. Preserve original answers,
  confirmation, durable receipts, bounded recovery and source-change refusal;
  no canonical source edits or publication authority are introduced.
- Add an external-project adapter starter with declared source boundaries,
  namespaced synthetic protocols, local-state exclusions and compatibility policy.
- Add evidence-bound local review runs, per-claim decisions, source-owner
  handoffs, passage responses and reading-position recovery. Current decisions
  refuse changed evidence and stale versions; local typed names remain asserted
  identities and no source edits are applied automatically.
- Report installed provenance as declared origin, observed bytes or verified
  checkout binding. Compare working bytes with commit objects, including Git
  index hints, sanitize remote metadata, and fail exact-source checks when the
  binding is unresolved. Piped provenance output is no longer truncated.
- Remove unsupported numeric claim confidence and explain legacy readiness
  scores as input completeness. Supply the required run import-safety field.
- Add pack lifecycle qualification and dry-run migration guidance plus explicit,
  disclosure-checked historical inspection bundles that never transfer approval.
- Extend the existing installed consumer gate across moved source layouts,
  durable contributions, stale refusal and inspection-only portability.

## 0.2.0-alpha.6

- Share project-location parsing with extension-pack commands, including
  repeated `--repo-path NAME=PATH` overrides and both argument forms. Malformed
  shared options now fail before local-state creation. Add path-free resolution
  diagnostics with `config check --explain`; read boundaries remain declared
  by the project.
- Add Deliverable Zero for Atelier Sync: explicit single-repository
  enrollment, a pinned direct-process Git adapter, executable repository
  completeness observations, fast-forward-only reconciliation, per-repository
  locking, hash-chained local operation traces, pause/resume control, and a
  two-phase user-confirmed commit-and-publish path. No desktop shell, watcher
  dependency, semantic conflict resolution, force operation, browser apply
  endpoint, telemetry, or hidden upload is introduced.
- Raise the Sync Git floor to 2.40 so default global and system attributes can
  be observed, bind publication to the single resolved push URL, refuse URL
  rewrite ambiguity, strip every inherited `GIT_*` process control, keep
  read-only commands mutation-free, and return non-zero exits for paused status
  and failed publication.

## 0.2.0-alpha.5

- Harden boundary enforcement so path globs use segment-aware matching, an
  explicitly empty or malformed content-rule policy is invalid, staged and
  pushed binary evidence is scanned within bounded budgets, incomplete Git
  reads fail closed, linked worktrees install hooks in the correct Git common
  directory, and `boundary audit` defaults to the current working tree with an
  explicit `--head` snapshot mode.
- Consolidate graph classification in one canonical engine. Markdown without a
  `kg` block is now represented as `unclassified` with a private audience and
  diagnostics; empty, partial, or malformed declarations remain blocking.
  Generated projection directories remain derived from the file-class manifest
  so graph validation and generated-only upgrade recovery cannot drift apart.
- Bind release egress verification to the exact `npm pack` inventory, including
  test-shaped paths that are actually published, and make the legacy egress
  checker a thin delegate to the canonical scanner. Packed fixture-suppression
  markers are refused and reviewed local-computed suppressions are counted.
- Harden `atelier dev` so it binds only to loopback, requires a generated
  `atelier.manifest.json`, serves only enrolled safe static files after
  realpath validation, and applies host, fetch-site, origin, method, and nonce
  checks to the relevant read and mutation routes.
- Make collaboration records fail closed with typed corrupt-record results,
  bounded ledger reads, POSIX no-follow and cross-platform state-leaf identity
  validation, content-bound event identifiers, write locking, explicit
  compaction, and one-pass proposal-list materialization. Compatibility
  snapshots are best-effort projections of committed events rather than a
  second authority. Proposal authority now follows declared capabilities and
  apply endpoints rather than action-like words, and the never-released
  provider-analysis experiment was removed before it became part of a
  published API.
- Render expected project and JSON failures as typed, actionable CLI messages
  without stacks by default; set `ATELIER_DEBUG=1` to include diagnostic stacks.
- Strengthen release proof with negative-control mutations and a bare consumer
  that installs without publisher overrides, validates its dependency tree,
  and imports every declared package export. A candidate is packed once, bound
  by SHA-256, and passed unchanged through tarball audit, consumer, and branded
  distribution gates. The trusted-publishing workflow publishes that same
  retained, audited tarball rather than repacking the source directory.
- Pin every JavaScript subpath and named export from `v0.2.0-alpha.4` in a
  registry-verified compatibility baseline with immutable tag-commit and
  public-artifact provenance. Release tooling refuses removals, provenance
  drift, and binding modified source to an already-tagged package version.
- Add a portable `atelier disclosure check` command that scans tracked or
  staged consumer content, requires private denylist coverage by default, and
  refuses tracked repository-local denylist files. Portable and repository
  sweeps now detect the full bounded family of private-key headers and refuse
  binary or invalid-UTF-8 evidence instead of omitting it. Fork sweeps require
  the trusted denylist secret and cannot fall back to the untrusted checkout.
  Repository release sweeps also inspect every bounded blob introduced by the
  commit range, so content added and deleted before the final tree cannot
  become public history unseen.
- Add public agent instructions and mirrored skills for extracting reusable
  mechanisms from private implementations without carrying tenant material
  into Atelier, plus a managed local-service contract for durable loopback
  authoring and review tools.
- Document the client-zero adapter rule that exact package identity, installed
  dependency resolution, CLI version, and `atelier.lock.json` must agree. This
  prevents a stale sibling checkout from satisfying a current adapter proof.
- Declare the audited `fast-uri` pin as a direct runtime dependency so packed
  offline consumer installs resolve the same dependency closure as the source
  checkout.

## 0.2.0-alpha.4

Presentation release. No contract changes and no runtime behaviour changes:
documents valid against `0.2.0-alpha.0` remain valid.

- **The README now explains the system before the package.** It begins with
  the repository as a durable substrate, then shows how ontology, enforcement,
  governed projections, and a local runtime make the same work usable by
  people, teams, agents, and tools.
- **The story progresses with the reader.** Stewards and collaborators get the
  purpose and working loop first; builders get the graph and library surfaces;
  technical readers retain the exact, test-gated claims, limitations, and
  conformance boundaries.
- **Methodology authoring is presented as the proving ground, not the
  category.** The package can support any file-based body of work whose
  structure, relationships, disclosure, and readiness must remain portable and
  enforceable.
- **Package and installation metadata match the new public presentation.** The
  prerelease remains explicitly pinned, and the coordinated MNSTRY developer
  documentation carries the same conceptual spine.
- **Bundled client instructions match the released CLI.** The Codex and Claude
  open-Atelier skills use `atelier dev` and point registry users to the scoped,
  collision-free install path.

## 0.2.0-alpha.3

Documentation and metadata release. No contract changes and no runtime
behaviour changes: documents valid against `0.2.0-alpha.0` remain valid.

- **The package's promises are now under a gate.** The checkable claims,
  the will-not-do list, the conformance/admission separation, and the
  audience/visibility rule live canonically in `docs/blocks/`, the README
  embeds them verbatim between markers, and a test fails when they drift.
  Promises converge by machinery; framing diverges by audience.
- **The README is restructured as a depth ramp** — category and trust
  posture first, the working loop with its visible result second, the
  checkable claims third, boundaries fourth, architecture fifth, reference
  last — and a new "Where the Atelier stops" section states the boundary
  with MNSTRY's managed platform as a literal table.
- **Overbroad claims are corrected.** "Trustworthy enough for whatever you
  govern with it" is gone from the README and `docs/design.md` — controls
  shaped for one demanding case do not establish adequacy everywhere; the
  agent-runtime passage now states the narrow, testable control rather
  than a general safety claim; "does not contact external services" now
  carries its documented `gh` exception inline; contract and test counts
  are stated by command, not by number; the contributions text now matches
  `CONTRIBUTING.md`'s outside-PRs-not-open-yet posture; and
  `docs/continuity.md` speaks of npm publication in the present tense.
- **`npx` examples use the collision-free `mnstry-atelier` form.** The
  unscoped npm name `atelier` belongs to an unrelated third-party package,
  so a bare `npx atelier` outside an installed workspace runs someone
  else's code. Every `npx` example on every surface now uses the branded
  binary, `atelier` remains the documented command inside installed
  workspaces, and `docs/install.md` no longer calls `mnstry-atelier` a
  legacy alias — it is the safe form.
- **npm metadata describes the package from the outside.** A concrete
  description, registry keywords, and a homepage that resolves to the
  published documentation page.

## 0.2.0-alpha.2

Documentation and release-lane release. No contract changes and no runtime
behaviour changes: documents valid against `0.2.0-alpha.0` remain valid.

- **The README is rebuilt around the system rather than its first
  application.** New `docs/design.md` states the design in five movements —
  a repository with an ontology, rules that refuse, collaboration as governed
  disclosure, a local runtime for humans and for agents, and a platform for
  your own tool — each ending with the command that proves it. Methodology
  authoring is stated as the first application, not the ceiling.
- **Publishing is automated on tag push** via npm trusted publishing (OIDC),
  so releases carry a provenance attestation and no registry token is stored
  anywhere. Two fail-closed guards: the tagged commit must be an ancestor of
  `main`, and the tag must equal `package.json`'s version.
- **The disclosure scanner no longer flags the OIDC permission key.**
  `id-token` is a GitHub Actions permission, not a credential; the exemption
  is the literal `id-` prefix only, and every other compound still matches.
- **`0.2.0` was published in error and unpublished the same day.** A
  `npm version patch` against an alpha resolves the prerelease to `0.2.0`
  rather than advancing it, and `git push --follow-tags` delivered the tag
  even though branch protection rejected the commit, so a release published
  from a commit that never landed on `main`. That number is permanently
  retired on npm. The ancestry guard above exists so this cannot recur.

## 0.2.0-alpha.1

First release published to the npm registry, under `@mnstry/atelier` with
public access. Prior versions were installable only from the repository.

- **Removed `docs/format-ontologies.md`.** It documented mnstry.org's
  editorial composition system rather than the Atelier, and named a private
  repository, an unpublished package with a version pin, and dated internal
  review decisions. Nothing referenced it. No private repository content was
  exposed by it.
- **A request can no longer end the local sidecar.** An unusable proposal id
  or an unreadable proposal file used to throw out of the request handler and
  exit the process; both are now answered with a response, and a busy port is
  reported instead of crashing. Regression tests cover both shapes.
- **Claims narrowed to what the gates enforce.** `boundary check` and `doctor`
  may call the `gh` CLI to resolve a GitHub login when no actor is configured;
  the egress gate scans `src/`, `bin/`, `scripts/` and `examples/` and does not
  model `child_process`; the compatibility differ does not resolve `$ref`
  pointers. All three are stated in the README rather than implied away.
- **Install path corrected.** The registry is now the channel of record.
  `v0.2.0-alpha.0` remains the contract epoch marker that
  `contracts/compat-baseline.json` pins to, and is not an install target.
- **Agent skills no longer suggest `npx atelier`**, which resolves to an
  unrelated third-party package on npm.
- **Removed the undocumented bare `mnstry` bin alias.** The package installs
  `atelier` (primary) and `mnstry-atelier` (legacy alias). It no longer claims
  the bare `mnstry` command name, which no documentation mentioned and nothing
  used, and which belongs to whatever MNSTRY ships under that name in the
  future rather than to this authoring kit.

This release also carries the open-source readiness work that landed between
the epoch tag and the public flip, previously listed as unreleased:

- `SECURITY.md` states the vulnerability reporting
  channel, what counts as a vulnerability against this package's claims
  (egress, boundary guard, disclosure scanners, audience/visibility,
  attestation, upgrade, contract compatibility), and what is deliberately out
  of scope — the loopback sidecar's on-host trust boundary is the design, not
  a finding. It ships in the tarball alongside `NOTICE` and `TRADEMARKS.md`,
  so a consumer who only has the package still has a reporting path.
- `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1) governs conduct;
  `CONTRIBUTING.md` continues to govern contributions, and boundary
  violations stay an operational matter handled there rather than a conduct
  dispute.
- The DCO sign-off that `CONTRIBUTING.md` requires is now enforced by a `dco`
  workflow instead of being documentation only. Merge commits are exempt —
  a contributor cannot sign a merge a maintainer made.
- Issue forms and a pull-request template carry the disclosure rules to the
  point of submission: no client material, no private methodology, no key
  material, no absolute home paths. The issue chooser routes vulnerabilities
  to private reporting and routes contract, dependency, guard, and network
  changes to the conversation-first proposal form. Blank issues are off.
- Dependabot watches npm and the SHA-pinned actions weekly. Its pull requests
  receive Dependabot-scoped secrets rather than Actions secrets, so the
  denylist must also be stored as a Dependabot secret or every Dependabot
  pull request blocks on `secret-sweep` exactly as a fork does.

## 0.2.0-alpha.0

- **Breaking:** the internal analysis-engine codename is fully removed from
  the contract surface. The adapter contract is `analysis-adapter@v1`
  (schema const `analysis-adapter-manifest@v1`, provider const `analysis`,
  output root `.mnstry/atelier/analysis`); the lock and migration schemas
  say `analysisExecution`; the readiness contract's section and the claim
  proposer enum value are `analysis`; the package export is
  `./analysis/adapter`; the CLI command is `analysis` (alias `analyze`).
  The `v0.2.0-alpha.0` baseline tag is re-cut at this commit — it was hours
  old, unpublished, and had no external consumer.
- **Security:** an independent external audit deleted both enforcement sites
  of the public-projectability boundary with every gate green — the invalid
  fixtures named for the property fail earlier, at resolution, so the branch
  had no witness. Resolved-private and resolved-sensitive fixtures now assert
  the registered `is not public-projectable` reason, and the export path uses
  the tested projection-policy verdict instead of a near-copy that could
  drift.
- **Security:** the served CSP authorized two Google Fonts origins nothing in
  the kit uses. Workspace HTML is author-controlled, so the dead permission
  was an exfiltration channel; it is removed and the security test refuses
  any external origin in the policy.
- The egress gate detects the shapes the same audit showed it missed —
  `https.get`, `http2.connect`, dynamic import of a URL, beacons, XHR/Image,
  third-party HTTP client imports, CSP directives naming external origins,
  and markup resource attributes — and its scan-path list names directories
  that exist (eight of eleven were `src/` subdirectories listed as top level,
  silently scanning nothing). Every previously-missed probe is pinned in a
  permanent test.
- `LICENSE` ships the full Apache-2.0 text instead of the 18-line short-form
  notice, so the section 6 that `TRADEMARKS.md` cites exists. CI actions are
  pinned to commit SHAs, the `fast-uri` advisory is closed with an override,
  and `portableText` scrubs Linux and Windows home paths, not only macOS.
- The `typecheck` script is renamed `syntax:check` — it runs `node --check`
  and never was a type system. The quickstart's boundary check step works on
  the sample workspace it creates, the fresh-clone denylist skip is
  documented, and the unread `#atelier-data` script block is gone.
- Every attacker-reachable label is sanitized, including the key path: a key
  file whose *name* carried an escape sequence could erase the key-identity
  line and rewrite it, and an over-long basename wrapped the header so the
  true provenance landed on a later visual line.
- The key-material patterns match material rather than prose. A document may
  discuss `privateKeyJwk` or show a redacted example and still be attachable
  to a feedback report; the scalar floor is the length of a real key, so a
  short identifier under a member named `d` no longer fires. A JSON
  attachment is scanned as the structure it decodes to as well as the text it
  is, so escaped member names cannot smuggle a key past the scan.
- **Security:** the widened private-key pattern repeated a repeated group,
  which is quadratic — 256 KiB of header-shaped text took about ten seconds
  to reject, reachable through `--message`, a capped `--context`, and the
  release audit. The repetition is bounded at four algorithm words, which
  still matches every real header, and a timing guard pins it.
- **Security:** JWK private key material had no coverage anywhere, though it
  is the only key format the kit writes. The private scalar and the
  `privateKeyJwk` wrapper are now banned values, the repo sweep looks for the
  scalar, and the release audit rejects any packed JSON that carries one —
  not only announcements documents.
- Attacker-controlled labels are sanitized before they reach a terminal. A
  keyId carrying an escape sequence could erase the `!! UNVERIFIED` warning
  above it and print a forged listing in its place; keyIds, algorithms, and
  announcement filenames are now capped and stripped of control characters.
- `announcements verify` and `show` name the key that vouched for a document,
  as `list` already did — `show` prints it before any attacker-authored
  content, and `verify --json` carries the key path, keyId, and whether the
  anchor was explicit.
- `atelier feedback` refuses a `--context` that is not a regular file (a FIFO
  or character device never returned from the read, so the size cap could not
  fire) and bounds `--message` the way file inputs were already bounded.
- The release audit decodes packed files strictly: a NUL-free binary used to
  scan as harmless text through a lossy decode while still carrying
  recoverable content.
- **Security:** the private-key disclosure pattern matched only the bare
  PKCS#8 header, so an ssh-keygen OPENSSH private key — and the RSA, EC, DSA,
  ENCRYPTED, and PGP block headers — passed the support-bundle scan, the
  repo-wide sweep, and the tarball audit untouched. It now matches any PEM
  private-key header. The banned-value email pattern also backtracked for
  about a minute on large non-email input and is bounded to the RFC 5321
  local-part and domain limits.
- `atelier feedback create` refuses `--context` and `--message-file` input
  over 262144 bytes or that is not valid UTF-8 rather than embedding it, and
  warns when the report lands where `.atelier-local/` is not git-ignored. The
  success message states that the scan is a backstop, not clearance to share.
- `atelier announcements list` takes its trust anchor from the committed
  MNSTRY key, never from the directory being listed: `--dir` relocates only
  where documents are read. Every run names the key and keyId it verified
  against. A tree carrying its own key can no longer present forged
  announcements as verified.
- A git-ignored `.kg.json` sidecar can no longer enroll a file in the census
  or describe one. Membership is a function of tracked state alone, so a
  clean checkout and a working tree build the same graph.
- The announcements documents and public key now ship in the package, so
  `announcements verify` works for consumers; the release audit asserts the
  key is present, rejects any announcements document carrying a private key
  member, and refuses to pack a binary file it cannot content-scan.
- The knowledge-graph census is now sidecar-first: a `.kg.json` sidecar
  attaches any sibling file — JSON, YAML, CSV, binaries — as a first-class
  node with its own audience, without atelier ever parsing the foreign
  format. Document extensions keep their existing semantics, and non-Markdown
  documents still fail closed without a sidecar.
- Adds `atelier feedback` — a local, never-sent feedback report on the
  support-bundle chassis: assembled under ignored `.atelier-local/feedback/`,
  scanned against the banned key and value patterns before writing, refused
  on any match. The kit has no send path; sharing is always the user's act.
- Adds the signed announcements channel: pull-only JSON documents under
  `announcements/`, signed with the published MNSTRY announcements key and
  verified by `atelier announcements list|verify|show`. The kit never
  fetches them; receiving an announcement is the `git pull` you chose to
  run. Generic detached document signing joins `@mnstry/atelier/attestation`.
- `TRADEMARKS.md` gains the quiet-software clause (no commercially motivated
  interruptions for anything carrying the MNSTRY marks, MNSTRY bound to the same
  standard) and the applications attribution rule for apps without a CLI.
  A `NOTICE` file ships in the tarball; Apache-2.0 section 4(d) makes its
  reproduction a license obligation in every derivative redistribution.
- **Breaking:** the `atelier-export@v1` runtime owner vocabulary is now
  vendor-neutral. The closed `runtimeOwnerName` enum, the `RUNTIME_OWNERS`
  constant, the bundled readiness protocols, and the fixtures all move to the
  domain terms `identity`, `catalog`, `commitments`, `events`, `projection`,
  `consent`, `messaging`, `providers`, `audit` (see `docs/ontology.md`).
  Documents and validators from earlier tags do not interoperate across this
  change; regenerate exports rather than hand-editing owner values.
- **Breaking:** `protocol.outputs` on bundled readiness protocols is now the
  contract's object shape (`{ runSchema, artifacts }`) instead of an informal
  array of artifact slugs, and the undeclared `outputArtifacts` key is gone.
  All twelve bundled protocols now validate against
  `atelier-readiness-protocol@v1`.
- **Breaking:** every document contract enters the contract-stability epoch:
  each schema declares an optional root `contractVersion` and a reserved
  optional `ext` extension container on every closed object, and bundled
  readiness protocols emit `contractVersion: "1.0.0"`. Validators pinned to
  earlier tags reject documents that carry the new fields. See
  `docs/contract-stability.md`.
- **Breaking:** the `atelier-claim@v1` provider enum gains
  `atelier-readiness`, so claims emitted by readiness runs validate against
  the standalone claim contract. Claim validators pinned to earlier tags
  reject the new provider.
- **Breaking:** the analysis adapter manifest schema const is now
  `analysis-adapter-manifest@v1` (was
  `mnstry.atelier-analysis-adapter-manifest@v1`), matching the published
  contract and fixtures. Local manifests emitted before this change must
  update their `schema` field.
- **Breaking:** boundary promote events are now recorded with schema
  `git-promote-event@v1` (was `mnstry.git-promote-event@v1`), matching the
  published contract. Previously recorded ledger lines carrying the old
  const are not rewritten.
- **Breaking:** the agent-harness context envelope schema const is now
  `atelier-context@v1` (was `mnstry.atelier-context@v1`), matching the local
  sidecar contract.
- **Breaking:** the alignment projection ships no default root-graph name
  list; the default is empty and workspaces supply their own via
  `sduiMap.rootGraphs` in project configuration. Nodes previously classified
  by the built-in name list no longer match without configuration.
- **Breaking:** every command that resolves a project now
  validates loaded config files fail-closed. Unknown keys that earlier
  releases silently ignored are rejected, `ext` must be an object whose
  members are namespaced objects, and the closed sub-objects (`roots`,
  `graph`, `projection`, `alignment`, `runtime`, `boundaries`, `setup`)
  reject additional properties. A config with a misspelled or stray key now
  fails at CLI entry with the offending key named, instead of running with
  that key quietly dropped.
- Adds `atelier-attestation@v1`, a contract for recording admission
  decisions: issuer, attested payload with an RFC 8785 (JCS) + SHA-256
  payload hash, an admission-scoped verdict (a conformance-scoped verdict is
  structurally unexpressible), and a required-but-nullable signature where
  null means advisory and non-authoritative. See `docs/attestation.md`.
- Adds the contract compatibility gate: `scripts/check-contract-compat.mjs`
  (`npm run contract:compat`) validates the current fixture and
  generated-document corpus against validators from the baseline tag recorded
  in `contracts/compat-baseline.json`. The gate is inert until the first
  post-epoch tag is recorded as the baseline.
- Adds `docs/ontology.md` — the public export vocabulary: the nine runtime
  owners, the object classes and collections they govern, the six runtime
  targets, and the audience/visibility boundary — and
  `docs/contract-stability.md` — the stability epoch, `contractVersion`,
  `ext` and must-ignore rules, the widening ban, the deprecation policy, and
  the compatibility gate.
- Expunges client-zero-identifying names from tests, fixtures, docs, and the
  release audit. Name-based scrub patterns now load from the gitignored
  `release-denylist.local.json`; when that file is absent the audit warns and
  applies structural checks only, and the readiness-pack neutrality test skips
  the name assertions.

- Staged boundary guard now separates boundary-field *initialization* from
  *change*. A field added with no prior value, set to a non-disclosing default,
  commits without a review marker; widening, narrowing, and removal still
  require one. This removes the deadlock where the kit's own front-matter
  tooling produced changes the kit's own gate refused.
- `semantic-field-change-needs-review` findings now name the file and the exact
  field transition instead of failing a whole repo with one opaque message.
- Review markers are now scoped to the file they appear in. A marker in a
  sibling file no longer approves an unrelated boundary change.
- Graph and sidecar walks now skip git-ignored paths via one batched
  `git ls-files --others --ignored --exclude-standard --directory` per repo
  root, so committed graph artifacts describe the repository rather than one
  machine's working tree. Multi-machine workspaces no longer churn.
- Adds `test/graph-determinism.test.mjs`, a mutation-tested regression guard
  that builds twice with git-ignored junk planted in between and fails on any
  byte change to a committed artifact.
- Adds the reserved repo kind `external` for git folders a workspace
  acknowledges but does not manage. External repos imply no read boundary, are
  excluded from graph walking, sidecar requirements, projection, the staged
  guard, and hook installation, and must not appear in repo-access or boundary
  policy. Undeclared git folders remain an error, and the message now names
  `external` as the resolution.
- `atelier graph` prints the remote host of each external repo so a workspace
  surfaces where its unmanaged folders push.
- **Breaking:** `fileClasses` is now required in the kit manifest. Every file
  the kit ships or generates is classified `source`, `generated-projection`, or
  `distributed-runtime-copy`, and a runtime copy must declare the repo role in
  which it is canonical. Adds `classifyPath(path, { repoRole })` so sync loops,
  merge policies, upgrade tooling, and CI guards read one declaration instead of
  each keeping a list that drifts.
- The graph walker's generated-file skip list and the boundary policy's glob
  matcher are now derived from shared modules rather than restated inline, with
  a drift test asserting the kit keeps no second copy of either.
- Repo entries accept `identity` (provider + stable id) and `aliases` (former
  names), so a repository survives a rename. Adds
  `resolveRepoIdentity(cloneDir)`, which resolves from the provider's stable id,
  then a recorded identity, then declared aliases — and never from a root commit
  or a folder name.
- `atelier doctor` now audits repo identity: upstream renames, stale config
  names, deprecated aliases, clones that are secretly the same repository, and
  repos with no recorded id or no origin remote.
- Adds boundary-policy `contentRules` and `contentRuleExceptions`. Rules judge
  added lines and added file paths rather than the whole tree, so a pre-existing
  accepted usage no longer blocks every push of everything in a repo. Exceptions
  are reviewable policy config — per repo, per path, per rule, each requiring a
  reason — instead of hardcoded pathspecs inside a fleet-wide guard script.
  Blanket wildcards are rejected.
- Adds `atelier boundary push-check`, which reads pre-push ref updates from
  stdin and judges only the pushed range (new branches diff against the empty
  tree), and `atelier boundary audit`, the whole-tree view that reports without
  blocking. The installed `pre-push` hook now uses `push-check`.
- The push guard fails closed when it cannot identify the repo it is running in,
  and matches its repo through symlinked paths and subdirectories.
- Adds extension packs. A project declares namespaced protocol packs under
  `ext["mnstry.atelier"].extensionPacks`, and the loader admits each one
  through a fixed fail-closed pipeline: entry shape, enablement, schema
  validation, identity, reserved-namespace rules, fixture and protocol path
  guards confined to the pack directory, the nine-point protocol safety
  posture, collision rules against the bundled pack, and lock pin-and-verify.
  Enablement is disable-only: the machine-local overlay can switch a declared
  pack off but can never switch an undeclared one on. Protocol resolution runs
  through an explicit registry — bundled protocols keep resolving by id, slug,
  or namespaced id, while pack protocols resolve by full namespaced id only,
  so a pack can never shadow or squat a bundled slug.
- Adds `atelier extension-pack validate` and `atelier extension-pack list`,
  which report per pack with version, resolved path, digest, protocol count,
  and lock status. Exit 0 means every enabled pack loaded clean, 1 that one
  failed, 2 a usage or project resolution error.
- Readiness composes pack protocols alongside the bundled twelve.
  `readiness protocols --project`, `readiness journey`, and `readiness run`
  resolve pack protocols through the project registry, and the tenant packet
  carries a generic per-pack contribution under `ext` built from run fields
  alone, where only `required`-gate pack protocols can block export and
  `advisory` ones report without blocking.
- `atelier lock write` and `lock check` now cover extension packs. The lock
  records each pack's version and content digest, `lock check` reports drift
  in both directions (declared but unlocked, locked but changed), and the new
  `sync-extension-packs` upgrade migration re-verifies and re-pins declared
  packs. Locking loads packs in throwing mode, so a broken pack cannot be
  recorded.
- Adds attestation signing: `atelier attestation hash|sign|verify|keygen`,
  with RFC 8785 (JCS) canonicalization, sha-256 payload hashes, and ed25519 or
  es256 keys. `keygen` writes the signing key file at mode 0600, refuses to
  overwrite an existing one, and prints only the public key document; the
  default signing key file is gitignored. Adds `TRADEMARKS.md`, the normative
  home of the required attribution string, the naming rules for distributions,
  the sanctioned compatibility claim, and the reservation of "certified" and
  "admitted" to holders of a verifying signed attestation. `TRADEMARKS.md`
  ships in the published tarball and the release audit fails without it.
- The workspace projection reads `ext["mnstry.atelier"].distribution` for
  branding: `name` and `eyebrow` feed the title and eyebrow line, and `theme`
  overrides five CSS custom properties. Theme values must be hex colors —
  they are interpolated into a style block, so a non-hex value fails the build
  rather than reaching the page. Default output is unchanged, and the
  "MNSTRY Tenant Readiness" heading stays as it is because it names the
  bundled pack.
- Adds the `distribution` workspace template
  (`atelier init --template distribution`), which scaffolds a workspace
  carrying the branding block and the attribution line. Fixes a bug where an
  unrecognized `--template` silently produced a blank scaffold: init now exits
  1, names the valid templates, and writes nothing. The blank scaffold is
  reached by omitting `--template`.
- Adds `atelier distribution check`, which verifies a distribution package's
  attribution markers mechanically: the root `README.md` must contain the
  exact byte string `powered by MNSTRY Atelier` (blocking), and each
  extension-pack manifest is reported for the advisory
  `ext["mnstry.atelier/attribution"]` key. Its messages point at
  `TRADEMARKS.md` and `docs/attestation.md` rather than restating policy.
- Adds the exported CLI entry `@mnstry/atelier/cli`. `runCli({ argv, brand })`
  returns an exit code instead of calling `process.exit`, so a distribution
  wrapper is a brand object and one line of dispatch. Attribution is derived,
  not configurable: `runCli` renders `powered by MNSTRY Atelier <version>` in
  `--version` and help output whenever the brand is not the default, and the
  brand object has no field that could omit or reword it. Default-brand output
  is byte-identical apart from the new commands listed in help.
- Adds `docs/distributions.md` — the three-tier model, the invariant that a
  distribution adds and rebrands but never alters root semantics, the three
  attribution surfaces, a build walkthrough, and the
  `ext["mnstry.atelier"].distribution` field reference — plus
  `examples/loomworks-studio/`, a complete reference distribution exercised by
  the new `distribution:smoke` publish gate.

## 0.1.0-alpha.2

- Adds bundled `mnstry-readiness-pack@v1` with twelve claim-first readiness
  protocols for MNSTRY tenant preparation.
- Adds readiness protocol and readiness run contracts with AJV fixtures.
- Adds `atelier readiness protocols`, `journey`, `run`, `packet`, and
  `export --dry-run` commands.
- Adds tenant-readiness journey data to generated local projections.
- Adds neutral Codex and Claude readiness skill wrappers.
- Keeps readiness output local, proposal-first, non-importing, non-mutating,
  no-send, and free of project-specific package content.

## 0.1.0-alpha.0

- Introduces the alpha `@mnstry/atelier` package.
- Adds the `mnstry atelier ...` and `mnstry-atelier ...` local CLI entrypoints.
- Adds `atelier-export@v1` schema validation.
- Adds dry-run validation for export artifacts.
- Adds fictional sample fixtures and fail-closed negative fixtures.
- Keeps runtime import, runtime mutation, telemetry, and external egress out of
  scope.
