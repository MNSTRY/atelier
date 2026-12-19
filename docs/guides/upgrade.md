# Upgrade Guide

For an owner asking their agent to prepare an update, start with
[guided upgrades](guided-upgrades.md). It separates release selection and staged
installation from the exact local transaction and the owner's adoption decision.

Use this guide when upgrading a copied private-domain or shared-project starter
workspace between Atelier package releases. The flow is local-only: it does not
provision repositories, contact a Git host, mutate the MNSTRY runtime, or write
through a browser view.

## Upgrading to 0.5.2

For a combined update and retrospective request, finish the existing updater's
checks first. After successful installation, read the new `atelier-workspace`
skill in the installed package for the active host and follow
[Run a private retrospective](workspace.md#run-a-private-retrospective).
The package update alone does not update your instructions or skills.

## Upgrading to 0.3.0

No breaking export removals (`v0.2.0-alpha.4` through `v0.2.0-alpha.25` subpaths
and contracts remain compatible). `0.3.0` advances the package off the alpha
prerelease line (`0.2.0` is unavailable on npm), adds GraphMark, ships `.d.mts`
TypeScript declarations for consumed surfaces, adds `contracts/stability-manifest.v1.json`,
and splits fresh-clone `npm test` from the fail-closed maintainer
`test:private-boundary` check.

## Upgrading to 0.2.0-alpha.25

No export changes. A personal workspace whose enrolled repositories have no
tracked `atelier.project.json` composes exactly as before, with the same
generation id. Where a repository tracks one that declares a single knowledge
folder, only that folder enters the composed graph, so the next composition
produces a new generation. A configuration declaring several folders, a folder
outside the repository, or a missing or linked folder now refuses
`project-config-unsupported`.

## Upgrading to 0.2.0-alpha.24

No existing export changes. The new `@mnstry/atelier/impeccable` and
`@mnstry/atelier/impeccable/wasm` subpaths are Node-only and additive. Adopting
the governed Impeccable capability package is a separate, explicit step through
capability stewardship; nothing is installed or adopted by upgrading. Boundary
policy v1 files continue to validate.

## Upgrading to 0.2.0-alpha.23

Element scrollbars now contain local stacking layers within their viewport and
frame. Keep persistent chrome and outer overlay portals outside that frame.
The existing sibling-thumb markup and theme variables remain unchanged.
Engines without relational-selector support retain native scrolling.

## Upgrading to 0.2.0-alpha.22

Document overlay scrollbars now stay anchored to the viewport and follow window scroll events. The public API is unchanged.

## Upgrading to 0.2.0-alpha.21

Opt in at the host scroll viewport with the shared scrollbar primitive. Use the thumb and hover custom properties to bind the active theme. Existing native scrolling remains available for touch and forced colors.

## Upgrading to 0.2.0-alpha.20

Carousel autoplay now runs from load whether or not the carousel is on screen,
and page scrolling no longer holds it: a vertical wheel or swipe that starts on
the carousel is treated as scrolling the page. Sideways wheels and swipes,
presses, taps, keyboard focus and expanded slides still hold it. No markup or
stored record changes.

## Upgrading to 0.2.0-alpha.19

In `data-select="visible"` carousels, loop copies are no longer inert: they
stay clickable but out of the tab order and the accessibility tree. Opening a
`<details>` in a copy opens it on the real slide instead. No markup or stored
record changes.

## Upgrading to 0.2.0-alpha.18

Carousel autoplay no longer holds on hover; it holds for a press, keyboard
focus, a wheel or an expanded slide and resumes after `data-resume` ms. A site
that relied on hover to pause autoplay should rely on the pause control. No
stored record changes format.

## Upgrading to 0.2.0-alpha.17

This release only adds `@mnstry/atelier/ui/primitives` and
`@mnstry/atelier/ui/primitives/browser`; nothing existing changes and no stored
record changes format. The alpha.15 graph workspace names that alpha.16 kept
for one release are still accepted here; their removal moves to a later release.

## Upgrading to 0.2.0-alpha.16

This release renames two graph workspace names; nothing else changes and no
stored record changes format.

- The room `constellation` is now `map`, and the middle recipe and theme layer
  `coach` is now `distribution`. Use `room: 'map'`,
  `composeRecipes({ distribution })`, `planMap`, `createMap`, and the shell
  handle's `map` and `backToMap`. Provenance now reads `setBy: 'distribution'`;
  code that compared `setBy` values with `'coach'` must compare with
  `'distribution'`.
- The alpha.15 names still work in this release and are removed in the next:
  `room: 'constellation'`, `composeRecipes({ coach })` (do not pass both),
  `planConstellation`, `createConstellation`, `constellation`,
  `backToConstellation` and the `.constellation` class. Styles that target
  `.atelier-gw .constellation` should move to `.atelier-gw .map`.

## Upgrading to 0.2.0-alpha.15

This release adds the graph workspace (`@mnstry/atelier/graph-workspace` and
`@mnstry/atelier/graph-workspace/browser`) and the graph view, access and
source-contribution modules. Existing consumers do not need to change. No schema
or stored record format changes, with one effect on Knowledge Health:

- Knowledge Health regenerates its rule identity for the knowledge-graph file:
  the `check` each assessment carries names a new `version` and `sourceTree`.
  The rule it applies is unchanged. A workshop contribution started on
  0.2.0-alpha.14, completed or not, cannot start Review on this release
  (`finding changed; refresh before selecting a new draft`); start Review
  before upgrading, or record a new contribution.

## Upgrading to 0.2.0-alpha.14

`atelier upgrade closure --npm-root ABSOLUTE_NPM_ROOT` plans a check of a staged
candidate's own dependency closure before an upgrade. It reads the candidate's
lockfile and manifests only and runs no npm command. Exit code 3 is a completed
plan and exit code 2 a refusal; the command never exits 0, because a plan is not
proof of an offline reinstall. It refuses `--__proto__` as an unsupported flag.
See [Consumer dependency closure plan](#consumer-dependency-closure-plan).

This release also introduces `@mnstry/atelier/ui`, a tenant-neutral control
grammar for local Atelier tooling and compatible downstream interfaces. Existing
consumers do not need to change. Consumers that adopt it map the
`--system-control-*` custom properties to their own theme.

No schema or stored record format changes in this release. The boundary checks
now judge work they used to miss, so a commit or push that passed on
0.2.0-alpha.13 can be refused, and a few other results change:

- Reinstall the boundary hooks with `atelier boundary install-hooks`. The new
  pre-push hook passes the remote Git names, so history held only by another
  remote is judged on its way to a new one. The push check judges every commit
  the remote's tracking refs do not hold, each against its parent, binaries
  included. A push carrying more than 1000 such commits or more than the
  evidence budget is refused with `content-scan-incomplete`; push it in
  smaller parts.
- The pre-commit check reads the index and work tree Git names, so
  `git commit -a`, `git commit <paths>` and commits from a linked worktree are
  judged. It blocks with `pre-commit-repo-unresolved` when no single declared
  repository is being committed, as the push check does.
- The content scan pins its diff format, so an external diff, a textconv
  driver, changed prefixes or quoted paths no longer leave a change unscanned.
  A staged or pushed deletion of a binary file no longer blocks.
- The semantic-field review takes only an added review marker as approval; a
  removed marker, or one in a file name, approves nothing. `atelier upgrade`
  applies the same rule.
- `extract-structure` refuses `parallel: true` with `NATIVE_WORKERS_UNATTESTED`.
- Knowledge Health regenerates its rule identity for the two graph files: the
  `check` each assessment carries names a new `version`, `sourceTree` and
  `graphBlob`. The rule it applies is unchanged. A workshop contribution
  started on 0.2.0-alpha.13, completed or not, cannot start Review on this
  release (`finding changed; refresh before selecting a new draft`); start
  Review before upgrading, or record a new contribution.
- `runMaintenanceService` from `@mnstry/atelier/obsidian` refuses a project
  loader that answers with a promise when no `locateProject` is given
  (`service-loader-not-synchronous`); on 0.2.0-alpha.13 such a service
  protected no repository. Pass a synchronous `locateProject`, which answers
  a project naming its folder, to keep an asynchronous loader (see
  [Obsidian](obsidian.md)).

A package update supplies no interpretation approval, source-write permission,
publication authority or runtime activation. Rehearse this exact installed
version in a disposable workspace before client use.

## Upgrading to 0.2.0-alpha.13

The public [Knowledge Health workshop](../knowledge-health/quickstart.md)
uses an invented local workspace. Participants can retain their original words,
a separate interpretation and a `note`, `perspective-only`, `disagreement` or
`pause` response. Review is a separate optional session. A selected draft can
produce one retained copy-only source-owner proposal; retries and reopen read
back its original receipt instead of appending another proposal. A source owner
reviews the proposal and edits the declaration with normal repository tools,
then reads it back and reassesses. The browser host grants no source-apply route.

`atelier knowledge semantic` exposes the existing semantic runner's eleven
operations through JSON stdin. It retains the runner's refusal codes and saved
failure details. The [semantic operation contract](../reference/semantic-operation.md)
remains authoritative; this release adds no schema or package export.

Existing source and local history remain owned by their original repositories.
A package update supplies no interpretation approval, source-write permission,
Obsidian host qualification, publication authority or runtime activation. Rehearse
this exact installed version in a disposable workspace before client use.

## Upgrading to 0.2.0-alpha.13 (contract & template notes)

The bundled readiness pack retains its original v1 content and digest. Existing
locks, including the prior alpha.10 release fixture, can prepare and apply both
ordinary v2 and template v3 exact plans without first rewriting the lock.
Discovery Harness is the architecture name; the persisted readiness entry still
uses Discovery Engine. Actual external pack changes still require their own
adoption procedure and are not accepted by either participant.

The next release adds the responsibility workflows, source-current ingestion,
Trackables, governed instruction adoption and local template profiles. Template
adoption uses the existing exact-plan transaction engine with explicit v2 policy
and v3 plans; existing policies are never converted automatically. See
[template profiles](../reference/template-profile.md) and [template adoption](template-upgrades.md).
Optional advisory decisions require no provider installation or activation.

New Trackable journals retain resolved calendar occurrences and byte-bound state.
Legacy v1 journals remain available as chain-verified exports when state replay
cannot be established. Preserve historical records and use the documented
[Trackables](../reference/trackables.md) host limits before adopting a new profile.
Regenerate local graph/projection artifacts through the ordinary upgrade process
and qualify each consuming host independently. A package update supplies no
publication permission or runtime activation.

## Upgrading to 0.2.0-alpha.12

This release makes the first open of an Obsidian view automatic and ships
Atelier's own plugin. `open` adds the view's vault to Obsidian itself, whether
Obsidian is running or not, and publishes without quitting it; a closed
Obsidian is started so your other vaults reopen. Vaults are laid out
readably: folders mirror your repository and file names are note titles,
with identity kept in a properties block; a vault published by an earlier
release is laid out again once, keeping held edits. Each managed vault gets
the Atelier plugin (one trust prompt per vault) with a status bar. A
maintenance service of an earlier release is replaced by `open` under the
consent already recorded. No project or machine setting needs to change.
Machine settings stay v1; generation manifests move to v2 (below).

Node.js 24 (24.13.1 or later) is now supported alongside Node.js 22, and
both write byte-identical graph files, so people on either can share a
repository. `atelier dev` on a port that is already taken now says
`port-in-use` and names `--port=<free port>`; before, it printed an internal
error. A script that read that failure's exit code sees 2 instead of 1.

## Upgrading to 0.2.0-alpha.11

This release tightens the Obsidian projection's app checks after independent
review of 0.2.0-alpha.10: Atelier never coordinates with an Obsidian whose version it
has not checked, the advice for a refused publication is true for every cause
and appears in `status` as well as `open`, Linux resolves an app started
through a differently named launcher, and the process check has a timeout.
No project or machine setting needs to change.

## Upgrading to 0.2.0-alpha.10

This release fixes the first activation of the Obsidian projection. In
0.2.0-alpha.9 the check for a running Obsidian matched Atelier's own maintenance
service, so with Obsidian quit no view was ever published, and an Obsidian
with no vault open was reported as an unsupported version. To publish a view
for the first time, quit Obsidian, let the service publish, then run
`atelier obsidian open --scope ID --adapter=obsidian-cli`. No project or
machine setting needs to change.

## Upgrading to 0.2.0-alpha.9

This release fixes a defect in 0.2.0-alpha.8: the Obsidian maintenance service
could not start from the published package (`atelier obsidian service start`
reported `start-failed` with `service-exited-13`). Upgrade from 0.2.0-alpha.8
directly; nothing else changes and no project or machine setting needs to be
touched. 0.2.0-alpha.8 is deprecated.

## Upgrading to 0.2.0-alpha.8

This release adds typed advisory decision contracts and an experimental,
opt-in Obsidian projection. Nothing is published for a project that does not
enable `ext["mnstry.atelier.obsidian"]`; see [obsidian.md](obsidian.md).

The link resolver that produces `links_to` edges changed in five classes
(links inside code and front matter, directory links, links that climb above
the repository root, malformed percent-encoding, and workspace-only wikilink
and cross-repository edges). Regenerate committed graph artifacts after
upgrading and review the difference; the classes are listed in the changelog
and in [obsidian-contract.md](../reference/obsidian-contract.md).

## Upgrading to 0.2.0-alpha.7

This release adds optional evidence-bound local review and the external-project
starter. Existing v1 locks and readers remain compatible. To use bound review,
explicitly qualify each pack for the new root version, regenerate the graph and
projection, and create a fresh run. Historical runs retain their original
snapshot and never acquire renewed approval from an upgrade. See
[local review](local-review.md) for the complete workflow.

## Upgrading to 0.2.0-alpha.6

This release adds Atelier Sync Deliverable Zero: a headless, local repository
supervisor with explicit enrollment, complete repository observations,
fast-forward-only reconciliation, pause/resume control, hash-chained local
operation traces, and two-phase user-confirmed commit and publication. It does
not add a desktop shell, semantic conflict resolution, force operations,
telemetry, or unattended semantic writes.

Consumers that adopt the new runtime should enroll one repository explicitly,
treat watchers as hints rather than truth, require a fresh complete observation
before each confirmed mutation, and keep commit and publication as separate
user decisions. Existing consumers that do not import the runtime subpaths are
contract-compatible and need only update their pinned dependency.

## Upgrading to 0.2.0-alpha.5

This release hardens public/private boundary enforcement, local serving,
collaboration-ledger integrity, disclosure review, and release provenance.
Documents valid against `0.2.0-alpha.0` remain contract-compatible, but some
previously tolerated unsafe or ambiguous states now fail closed.

- Projects using `atelier dev` must provide a generated
  `atelier.manifest.json`; only enrolled, safe, realpath-validated static files
  are served, and the sidecar accepts loopback traffic only.
- Empty or malformed content-rule policies, incomplete Git reads, corrupt or
  oversized collaboration ledgers, and unsafe manifest entries are now
  blocking errors with typed CLI diagnostics.
- Run `atelier disclosure check` before sharing tracked or staged content. A
  private denylist is required by default and must remain outside the public
  repository.
- Release candidates are packed once, SHA-256-bound, and the exact audited
  tarball is the artifact sent through npm trusted publishing.

Re-run the boundary, disclosure, graph, readiness, and lock checks below after
updating. If `atelier dev` previously served files without a manifest, generate
and review the manifest before restarting it.

## Upgrading to 0.2.0-alpha.4

This is a presentation release. There are no contract changes and no runtime
behaviour changes: documents valid against `0.2.0-alpha.0` remain valid, and
`npm run contract:compat` is clean against the same epoch baseline. The README,
package metadata, and public documentation now describe the Atelier as a
repository substrate for people, agents, teams, and tools. Upgrading is a
dependency bump.

## Upgrading to 0.2.0-alpha.3

No contract changes and no runtime behaviour changes: documents valid against
`0.2.0-alpha.0` remain valid, and `npm run contract:compat` is clean against
the same epoch baseline. Upgrading is a dependency bump.

One thing worth knowing, because it changes what you type. Outside an
installed workspace, use `npx mnstry-atelier` rather than `npx atelier`: the
unscoped npm name `atelier` belongs to an unrelated third-party package, so a
bare `npx atelier` there runs someone else's code. Inside an installed
workspace both names resolve from `node_modules/.bin`, so npm scripts and
workspace shells need no change.

## Upgrading to 0.2.0-alpha.2

No contract changes and no runtime behaviour changes: documents valid against
`0.2.0-alpha.0` remain valid, and `npm run contract:compat` is clean against
the same epoch baseline. Upgrading is a dependency bump.

Note on version numbering: `0.2.0` was published in error and unpublished the
same day. If a lockfile anywhere pins `0.2.0`, repin it to `0.2.0-alpha.2` —
that number is permanently retired on npm and will not resolve.

## Upgrading to 0.2.0-alpha.1

No contract changes and no authored-content changes: documents valid against
`0.2.0-alpha.0` remain valid, and `npm run contract:compat` is clean against
the same epoch baseline. Upgrading is a dependency bump.

Two things worth knowing. The package is now on the npm registry, so the
install command changes from a Git reference to `@mnstry/atelier@0.2.0-alpha.2`
— keep the `@mnstry/` scope, since the unscoped name belongs to an unrelated
package. And a local sidecar that previously exited on a malformed request now
answers it, so anything that supervised `atelier dev` through restarts can stop
compensating for that.

## Upgrading to 0.2.0-alpha.0

This release breaks the export vocabulary. The runtime owner names are now
the vendor-neutral domain terms `identity`, `catalog`, `commitments`,
`events`, `projection`, `consent`, `messaging`, `providers`, and `audit`
(defined in `docs/reference/ontology.md`), and documents written against
`v0.1.0-alpha.2` do not validate here. Regenerate exports and projections rather than hand-editing
them, and update any consumer that pins an owner name. `CHANGELOG.md` lists
every breaking change in this release, including the contract-stability epoch
(`contractVersion`, `ext`) and the schema const alignments.

Contract compatibility is now gated. `npm run contract:compat` validates the
current corpus against the validators of the baseline recorded in
`contracts/compat-baseline.json`. The baseline is set at release time: cutting
a tag sets `baselineTag` to that tag in the release commit, so the following
development cycle is checked against the released validators. Until the first
post-epoch tag is cut the baseline is null and the gate is inert by design.
See `docs/reference/contract-stability.md`.

## Before You Upgrade

- Start from a clean Git status in the copied workspace.
- Confirm Node.js matches the package range: `>=22.18.0 <23 || >=24.13.1 <25`.
- Keep this package root and copied starter workspaces separate.
- Keep upgrade diffs generic: placeholders only, no project-specific private
  material, transcripts, support bundles, local absolute paths, local agent
  state, keys, or credential assignments.

## Refresh The Atelier Lockfile

`atelier.lock.json` records the installed Atelier package version, source,
contract versions, template lineage, extension packs, and applied migrations.
New workspaces get this file from `atelier init`. Existing workspaces can
backfill it without changing source content:

```bash
atelier lock write --project ./atelier.project.json
atelier lock check --project ./atelier.project.json
```

For registry installs, pin the exact version and record the resolved version
in the lockfile:

```bash
npm install --save-dev @mnstry/atelier@0.5.2
npx mnstry-atelier lock write --project ./atelier.project.json
```

For Git installs, pin the release tag rather than a branch, so the lock file
records exactly what was reviewed:

```bash
npm install --save-dev "git+https://github.com/MNSTRY/atelier.git#v0.5.2"
npx mnstry-atelier lock write --project ./atelier.project.json
```

Before accepting upstream changes, run the non-mutating upgrade planner:

```bash
atelier upgrade --dry-run --project ./atelier.project.json
```

Apply upgrades only after reviewing the plan:

```bash
atelier upgrade --apply --project ./atelier.project.json
```

The apply path creates a branch, refuses unsafe dirty state, regenerates
projections, runs checks, and leaves a reviewable commit.

## Re-run Local Checks

Run checks from the copied workspace after refreshing dependencies:

```bash
atelier graph --project ./atelier.project.json
atelier project --project ./atelier.project.json
atelier readiness --project ./atelier.project.json
atelier lock check --project ./atelier.project.json
atelier upgrade --dry-run --project ./atelier.project.json
atelier boundary check --project ./atelier.project.json
atelier boundary check --staged --project ./atelier.project.json
```

Generated `atelier-output/` files are projections. Treat source files,
`atelier.project.json`, `repo-access.v1.json`, `boundary-policy.v1.json`, and
`atelier.lock.json` as the review authority.

`atelier` is the primary command. `mnstry-atelier` remains a legacy alias for
older workspaces and should not be used in new docs or package scripts.

## Boundary Review

- Verify every repo in `atelier.project.json` is covered by `repo-access.v1.json`.
- Verify private-domain repos still use `readBoundary: "private"`.
- Verify shared-project repos do not contain private or sensitive source nodes.
- Verify local source front matter uses `kg.audience`, not `kg.visibility`.
- Verify upgrade diffs do not add project-specific private material to package
  docs, fixtures, or templates.

When unsure, fail closed: keep source in the private-domain workspace and move
only a reviewed summary into the shared-project workspace through ordinary Git
review.

## Exact installed source and review history

`atelier lock provenance --exact-source-required` and
`atelier lock check --exact-source-required` refuse unverified bindings.
Supported npm lock metadata is a declaration matched to the exact installation
slot, including nested instances; a SHA in that declaration is not proof of the
installed bytes. Linked/unsupported stores remain unresolved when no trustworthy
instance evidence is available. Tarball/registry integrity is reported when
available, without inventing a Git origin. Dirty, ignored or untracked executable
inputs prevent verified checkout qualification. Inventory excludes Git metadata
and dependency trees; two observed byte inventories must agree and match the commit tree, including when Git index hints conceal changes. A verified clean
checkout does not authenticate an upstream publisher.

Review snapshots and decisions are separate from historical v1 locks. See
[pack lifecycle](../reference/extension-pack-lifecycle.md) and
[inspection portability](../reference/review-portability.md) before replacing packs or moving
state. Updating a package or a digest never silently renews old approval.

## Exact local candidate transactions

For the bounded, manually confirmed single-repository workflow, see
[Local exact-plan upgrades](exact-upgrades.md). The `upgrade plan --save`,
`upgrade apply --plan ... --confirm ...`, `upgrade status`, and recovery dry-run
commands are separate from the legacy flag-based migration workflow above.
They preserve history and honor existing commit hooks; they do not install a
new package or activate a runtime.

## Consumer dependency closure plan

`atelier upgrade closure --npm-root ABSOLUTE_NPM_ROOT` plans a check of a staged
candidate's own dependency closure. A consumer does not inherit a dependency
publisher's npm `overrides`, so the candidate's own lockfile is what counts.

The command reads these files and no others:

- the candidate's `package.json` and `package-lock.json`;
- the installed `package.json` of every lockfile copy of the selected package;
- `package.json` in each directory above the npm root, up to the filesystem
  root, to refuse a parent that declares workspaces. When the npm root is under
  your home directory, that includes a `package.json` in the home directory;
- Atelier's own `package.json`. The CLI reads it on every run for its version;
  this plan also takes the default package name from it when `--package` is
  not given.

It does not run npm, use the network, read npm configuration or credentials, or
write anything. The directory need not be an Atelier workspace, and `--npm-root`
has no default.

Every run prints exactly one JSON document with `"proof": "not-run"`, including
a run whose arguments are refused. A completed plan holds:

- the lockfile's SHA-256, version and entry count;
- entries by source (`npm`, `git`, `local_path`, `link`, `bundled` and
  `unclassified`, an installed entry with no `resolved`); the counts add up to
  the entry count;
- the registry hosts the lockfile names, and separately the URL schemes (`http`,
  `https`) it uses;
- the number of registry tarballs an offline proof would need;
- lockfile entries whose `os`, `cpu` or `libc` excludes this host;
- the selected package's lockfile copies, and under `manifests` the path, name,
  version and SHA-256 of each installed manifest that was read;
- the selected package's exact `overrides` that were checked against every
  installed copy, the ones with no copy, and the ones left unchecked: a
  version-selector key, a nested override, a value that is not an exact
  version, or a package that a link provides (`link-only`, or `linked-copy`
  when a registry copy is installed beside the link);
- every refusal, with its code, one `reason`, a message and a next step.

A refused plan holds its refusals and whatever else was established. A refusal
of the arguments, the npm root or the shape of the lockfile stops the plan
there, so it holds nothing about the lockfile's entries; any other refusal is
listed beside the rest of the classification.

Exit code 3 means a completed plan. Exit code 2 means a refusal: the JSON
document, then `[code] message` with a `Next:` step on standard error. The
command never exits 0: a plan is not a pass, and this command does not prove an
offline reinstall.

Overrides are taken from the installed manifest only when it is the package the
lockfile records: each copy's manifest must declare the selected name and the
version of its own lockfile entry, and all copies must be at one version with
the same overrides. Otherwise the plan is refused and no override is reported
as checked.

Refusals reuse existing codes:

- `usage`: the input is not supported. Reasons: `npm-root-required`,
  `npm-root-not-absolute`, `npm-root-not-directory`, `npm-root-linked` (the
  path is a link or passes through one; the refusal prints the directory's
  `realPath` to pass instead), `argument-unsupported` (an unknown flag, an
  extra argument, a flag with no value, an empty `--package` or
  `--registry-host`, or a flag given more than once; an empty value after
  `--npm-root=` is `npm-root-required`), `manifest-missing`, `lockfile-missing`,
  `lockfile-invalid` (not a JSON object, or a `packages` entry that is not an
  object), `lockfile-version` (version 1, or no `packages` map), `workspaces`,
  `prefix-mismatch` (a parent directory declares workspaces) and
  `linked-node-modules`.
- `consumer-closure-incomplete`: an offline reinstall could not be proven for a
  lockfile entry. Reasons: `missing-integrity`, `git-source`, `other-host`,
  `outside-project`, `link-target-missing` (a link that names no folder),
  `zero-copies`, `selected-package-unreadable`, `selected-package-mismatch`
  (an installed manifest that is not the package its lockfile entry records)
  and `selected-copies-differ`.
- `override-not-inherited`: reason `copy-off-pin`. A copy is installed at a
  version other than the selected package's exact pin. More than one copy, all
  at the pin, is reported and not refused.

Options:

- `--package NAME` selects the package whose overrides are checked. It defaults
  to `@mnstry/atelier`.
- `--registry-host HOST[,HOST]` names the approved registry hosts. A tarball on
  any other host, or at a URL with no readable host, is then refused. Without
  it, hosts are reported and `approvedRegistryVerified` is `false`, because the
  plan does not read npm configuration.

Give each option once, with a value, after the word `closure`. An option with
an empty value is refused; leave the option out to use its default.

Limits:

- The plan cannot run `npm prefix`, so `prefixVerified` is always `false`.
  Instead it requires `--npm-root` to be the directory's real path and refuses
  any parent directory of it that declares workspaces, whether or not that
  parent's workspaces include the candidate. A path that is a link, or passes
  through one, is refused, with its `realPath` in the JSON result. On macOS,
  `/tmp` is a link into `/private` and `$TMPDIR` passes through `/var`, another
  such link, so a candidate staged there needs its real path (for example
  `pwd -P` from inside it).
- Containment of links and local files is checked by path, without following
  links. The folder a link points to is not opened: an override for a package
  that a link provides is listed as unchecked, never as checked.
- Approving a host does not verify the transport. A host is matched by its
  exact name and port, whatever the scheme; `registrySchemes` counts `http`
  and `https` separately.
- The manifest binding compares the name and version the installed manifest
  declares. It does not verify the installed files against the lockfile's
  `integrity`.
- Platform evidence uses this process's `os` and `cpu`; `libc` is unknown
  unless a caller of `planConsumerClosure` supplies it.
- A flag with no value placed before the word `closure` (for example
  `atelier upgrade --package closure`) takes `closure` as its value, so the
  ordinary upgrade command runs instead of this one.
- `lockTreeDifferences`, the comparison of two `npm ls` trees, is in the source
  but is not exported from the package and no command uses it.
