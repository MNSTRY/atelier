import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { constants as osConstants } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_BRAND = Object.freeze({ command: 'atelier', displayName: 'MNSTRY Atelier', version: null })

export const commandMap = new Map([
  ['contract', ['src/check-atelier-export-contract.mjs']],
  ['init', ['src/commands/init.mjs']],
  ['setup', ['src/commands/setup.mjs', 'setup']],
  ['adopt', ['src/commands/setup.mjs', 'adopt']],
  ['export', ['src/validate-atelier-export-dry-run.mjs']],
  ['export:dry-run', ['src/validate-atelier-export-dry-run.mjs']],
  ['dry-run', ['src/validate-atelier-export-dry-run.mjs']],
  ['graph', ['src/commands/graph.mjs']],
  ['graphmark', ['src/commands/graphmark.mjs']],
  ['knowledge', ['src/commands/knowledge.mjs']],
  ['workspace', ['src/commands/workspace.mjs']],
  ['enroll', ['src/commands/enroll.mjs']],
  ['project', ['src/commands/project.mjs']],
  ['build', ['src/commands/project.mjs']],
  ['dev', ['src/commands/server.mjs']],
  ['server', ['src/commands/server.mjs']],
  ['readiness', ['src/commands/readiness.mjs']],
  ['generated', ['src/commands/readiness.mjs', '--check']],
  ['generated:check', ['src/commands/readiness.mjs', '--check']],
  ['doctor', ['src/commands/setup.mjs', 'doctor']],
  ['context', ['src/commands/context.mjs']],
  ['resolve', ['src/commands/context.mjs', 'resolve']],
  ['capabilities', ['src/commands/context.mjs', 'capabilities']],
  ['proposal', ['src/commands/context.mjs', 'proposal']],
  ['support', ['src/commands/support.mjs']],
  ['support:bundle', ['src/commands/support.mjs']],
  ['egress', ['src/commands/egress.mjs']],
  ['egress:check', ['src/commands/egress.mjs']],
  ['check', ['src/commands/check.mjs']],
  ['boundary', ['src/commands/boundary.mjs']],
  ['boundary:check', ['src/commands/boundary.mjs', 'check']],
  ['boundary:doctor', ['src/commands/boundary.mjs', 'doctor']],
  ['boundary:push-check', ['src/commands/boundary.mjs', 'push-check']],
  ['boundary:audit', ['src/commands/boundary.mjs', 'audit']],
  ['boundary:install-hooks', ['src/commands/boundary.mjs', 'install-hooks']],
  ['promote', ['src/commands/promote.mjs']],
  ['upgrade', ['src/commands/upgrade.mjs']],
  ['lock', ['src/commands/lock.mjs']],
  ['lock:check', ['src/commands/lock.mjs', 'check']],
  ['lock:write', ['src/commands/lock.mjs', 'write']],
  ['analysis', ['src/commands/analysis.mjs']],
  ['analyze', ['src/commands/analysis.mjs']],
  ['config', ['src/commands/config.mjs']],
  ['config:check', ['src/commands/config.mjs']],
  ['manifest', ['src/commands/config.mjs']],
  ['extension', ['src/commands/extension.mjs']],
  ['extension:init', ['src/commands/extension.mjs', 'init']],
  ['extension:validate', ['src/commands/extension.mjs', 'validate']],
  ['extension:seal', ['src/commands/extension.mjs', 'seal']],
  ['extension:bundle', ['src/commands/extension.mjs', 'bundle']],
  ['extension-pack', ['src/commands/extension-pack.mjs']],
  ['extension-pack:validate', ['src/commands/extension-pack.mjs', 'validate']],
  ['extension-pack:list', ['src/commands/extension-pack.mjs', 'list']],
  ['distribution', ['src/commands/distribution.mjs']],
  ['distribution:check', ['src/commands/distribution.mjs', 'check']],
  ['disclosure', ['src/commands/disclosure.mjs']],
  ['disclosure:check', ['src/commands/disclosure.mjs', 'check']],
  ['attestation', ['src/commands/attestation.mjs']],
  ['feedback', ['src/commands/feedback.mjs']],
  ['contribute', ['src/commands/contribute.mjs']],
  ['feedback:check', ['src/commands/feedback.mjs', 'check']],
  ['announcements', ['src/commands/announcements.mjs']],
  ['announcements:list', ['src/commands/announcements.mjs', 'list']],
  ['sync', ['src/commands/sync.mjs']],
  ['review', ['src/commands/review.mjs']],
  ['coauthor', ['src/commands/coauthor.mjs']],
  ['architecture', ['src/commands/architecture.mjs']],
  ['trackable', ['src/commands/trackable.mjs']],
  ['practice', ['src/commands/practice.mjs']],
  ['instructions', ['src/commands/instructions.mjs']],
  ['skills', ['src/commands/skills.mjs']],
  ['capability', ['src/commands/capability.mjs']],
  ['inquiry', ['src/commands/inquiry.mjs']],
  ['harness', ['src/commands/harness.mjs']],
  ['learn', ['src/commands/learn.mjs']],
  ['ingest', ['src/commands/ingest.mjs']],
  ['obsidian', ['src/commands/obsidian.mjs']],
])

function isDefaultBrand(brand) {
  return brand.command === DEFAULT_BRAND.command && brand.displayName === DEFAULT_BRAND.displayName
}

function validateBrand(brand) {
  if (!brand || typeof brand !== 'object') throw new Error('brand must be an object')
  if (typeof brand.command !== 'string' || !/^[a-z][a-z0-9-]*$/.test(brand.command)) {
    throw new Error(`brand.command must match /^[a-z][a-z0-9-]*$/: ${String(brand.command)}`)
  }
  if (typeof brand.displayName !== 'string' || brand.displayName.length === 0) {
    throw new Error('brand.displayName must be a non-empty string')
  }
  // Control characters (C0 including ESC, and DEL) in a display name can
  // forge or corrupt terminal output (ANSI injection), so they are rejected.
  // The message deliberately never echoes the offending value.
  if (/[\u0000-\u001f\u007f]/.test(brand.displayName)) {
    throw new Error('brand.displayName must not contain control characters')
  }
}

export function buildHelpText(brand = DEFAULT_BRAND, atelierVersion = null) {
  const header = isDefaultBrand(brand)
    ? `MNSTRY Atelier

Usage:
  atelier <command> [args]
  mnstry-atelier <command> [args]   # supported npm alias
  mnstry atelier <command> [args]   # compatibility`
    : `${brand.displayName}
powered by MNSTRY Atelier ${atelierVersion}

Usage:
  ${brand.command} <command> [args]`
  return `${header}

Core commands:
  init                            Create a blank-slate project from a template.
  adopt                           Add Atelier to an existing repo/workspace.
  workspace status|discover|orient Inspect working context, possibilities and gaps.
  workspace verify|recover|review Check evidence, recovery and reported use.
  workspace retrospective         Review change and practice privately.
  setup --yes                     Repair ignored local machine state.
  graph [--check]                 Build or check the knowledge graph.
  graphmark check [--json]        Verify GraphMark records: contract, edition and audience.
  knowledge check|context|evaluate Check an ontology plan and select bounded evidence.
  knowledge dashboard|session     Inspect guided work and retain private drafts.
  knowledge semantic OPERATION    Record a host-run semantic extraction for review.
  enroll documents                Write private sidecars for documents missing one.
  project [--check]               Build or check the workspace projection.
  build [--check]                 Build or check a realm portal.
  dev                             Run the local Atelier sidecar.
  readiness [--check]             Build or check readiness.
  readiness protocols             List bundled MNSTRY readiness protocols.
  readiness journey               Show the MNSTRY tenant-readiness journey.
  readiness run PROTOCOL_ID       Run a claim-first readiness protocol.
  readiness packet                Generate an ignored tenant-readiness draft.
  readiness export --dry-run      Preview readiness export blockers.
  generated check                 Run terminal generated-artifact freshness.
  context flow ...                Resolve session-bound harness context.
  export --dry-run FILE           Validate atelier-export@v1 dry-run artifact.
  support bundle --dry-run        Preview a no-send support bundle.
  feedback --message TEXT         Write a local, never-sent feedback report.
  contribute                      Explore voluntary ways to help, offline.
  announcements list              List and verify MNSTRY announcements.
  sync enroll                     Explicitly enroll one repository for supervision.
  sync status                     Fully observe the enrolled repository.
  sync reconcile                  Fetch and perform only proven fast-forwards.
  sync plan                       Prepare one bounded, reviewable commit plan.
  sync commit                     Execute an exactly confirmed commit plan.
  sync run --once                 Run one full-state supervisor cycle.
  obsidian status|open|apply      Maintain and open Obsidian views of the corpus; apply edits made in them.
  egress check                    Check extracted Atelier paths for forbidden egress.
  check --changed                 Edit-time feedback for changed files; writes nothing, offline.
  boundary check                  Enforce private/shared repo placement rules.
  boundary audit                  Report content-rule matches tree-wide without blocking.
  boundary install-hooks          Install staged/private-domain Git guards.
  promote                         Record a git.promote disclosure event.
  upgrade plan --save             Save an exact local candidate plan.
  upgrade explain --plan          Explain saved changes and consent without writes.
  upgrade apply --plan --confirm   Apply the selected plan through commit hooks.
  upgrade status|recover          Inspect receipts or preview recovery.
  upgrade closure --npm-root      Plan a consumer dependency-closure check; reads only, proves nothing.
  upgrade --dry-run               Plan a legacy package/template upgrade.
  upgrade --apply                 Apply a branch-based reviewable upgrade.
  lock check|write                Verify or create atelier.lock.json.
  lock provenance                Inspect actual installed package identity.
  review run|history|handoff       Evidence-bound local human review.
  review export|inspect|packs      Preview inspection bundles and pack lifecycle.
  coauthor start|read|event|recover Save and resume private authoring drafts.
  architecture catalog|entry|resolve Inspect responsibility names and consumer bindings.
  trackable preview|execute|view     Follow adopted definitions and occurrence evidence.
  practice plan|apply|status|context Adopt scoped instruction guidance and inspect use.
  instructions status|sync|remove|audit|observe|candidates|baseline Manage tooling block & governed instructions.
  skills audit|observe|candidates|sync Audit and manage local skill projections.
  capability seal|plan|apply|status Publish local capability bundles and govern adoption.
  harness                         Govern knowledge and build workflows.
  inquiry append|handoff|status|graph Run the local Discovery and Research Harness workflow.
  learn capture|propose|decide|activate|withdraw Manage scoped lessons and their evidence.
  ingest plan|run|status|query     Preserve selected sources and search bounded evidence.
  config check                    Validate project config.
  extension init                 Scaffold a custom database extension.
  extension validate             Check extension source and release digests.
  extension seal                 Seal reviewed extension edits.
  extension bundle               Export a sealed host-registration bundle.
  extension-pack validate         Validate declared extension packs.
  extension-pack list             List declared extension packs.
  distribution check              Check a distribution for MNSTRY attribution.
  disclosure check                Scan tracked or staged content for disclosure risks.

Attestation commands:
  attestation hash FILE           Print the canonical payload hash of a payload.
  attestation sign FILE           Sign an unsigned attestation with a signing key file.
  attestation verify FILE         Verify an attestation against a public key file.
  attestation keygen --key-id ID  Generate a signing key pair.

Commands whose usage names --project accept --project=PATH or --project PATH.
The project resolver also accepts --project-config=PATH and
MNSTRY_ATELIER_PROJECT_CONFIG=PATH; each command's own help is authoritative.
Project-aware commands accept repeated --repo-path NAME=PATH or
--repo-path=NAME=PATH. Overrides change location, never declared read authority.
Run config check --explain for path-free resolution sources.
Machine-local repo paths belong in
.atelier-local/, atelier.local.json, or atelier.workspace.local.json.`
}

export function buildCommandHelpText(command, brand = DEFAULT_BRAND) {
  const c = brand.command
  const serverHelp = (name) => `Usage: ${c} ${name} [--project ./atelier.project.json] [--port=PORT] [--review] [--knowledge]

Serves the project's built projection on 127.0.0.1 in the foreground until stopped. It builds nothing: run ${c} graph, then ${c} build, with the same --project path first. The port is --port=PORT, else the PORT environment variable, else 8137; 0 picks a free port, and the address printed on start names it. --review also serves the local review workspace at /review (docs/guides/local-review.md). --knowledge adds guided knowledge dashboards and private coauthoring at /knowledge (docs/guides/knowledge-workspace.md).`
  const help = {
    capability: `Usage: ${c} capability seal|verify|inventory|plan|apply|status|observe|candidates|recover|fleet|graph|profiles
Run ${c} capability help for options. Releases stay local; adoption is per repository
and requires an exact plan digest. Installed bytes, host loading and successful
exercise are separate evidence. No model execution or tool permission grants.`,
    ingest: `Usage: ${c} ingest plan|run|status|query

Read one bounded UTF-8 JSON object {workspaceId,input} from stdin inside the intended Git workspace. Plans bind explicit sources, scope and budgets. Run performs bounded local text, CSV and JSON extraction. Query returns source-bound lexical evidence with partial coverage; it does not synthesize or accept claims. Private state stays in ignored .atelier-local/. See docs/guides/ingestion.md.`,
    learn: `Usage: ${c} learn capture|propose|decide|activate|withdraw|list|context|render|graph|export|plan

Read a bounded JSON object from stdin in the intended Git workspace. Every request includes workspaceId. Writes include actor, requestId, expectedRevision and input. Context and render include query. Local actor identity is asserted, not authenticated. State stays in ignored .atelier-local/. Accepted content becomes context only after explicit activation for a named harness; no permission grant, file installation or sending occurs. See docs/guides/learning.md.`,
    dev: serverHelp('dev'),
    server: serverHelp('server'),
    skills: `Usage: ${c} skills audit|observe|candidates|sync
Audit bundled skills or --root DIR [--peer DIR].
Sync previews by default; applying requires --apply --confirm PLAN_DIGEST.
Observations are local metadata, never automatic telemetry.`,
    instructions: `Usage: ${c} instructions status|sync|remove|audit|observe|candidates|baseline [options]
Inspect root agent instructions (AGENTS.md, CLAUDE.md, GEMINI.md), manage only
the bounded Atelier tooling block via --apply --confirm PLAN_DIGEST, run stateless
audits, record content-free observations, inspect candidates, and record local
reviewed baselines. Surrounding user content is never modified.`,
    coauthor: `Usage: ${c} coauthor start|read|event|recover

Read one JSON request from stdin (maximum 1 MiB). Start takes {"config":{"id":"SESSION","fields":[{"id":"FIELD","source":{"ref":"packet.md","digest":"SHA256"}}]}}. Read/recover take {"sessionId":"SESSION"}. Event takes {"sessionId":"SESSION","event":{"id":"UNIQUE","expectedRevision":0,"type":"answer","text":"ANSWER"}}. Run from the intended Git workspace with ignored .atelier-local/. Saves are private drafts, never canonical source edits.`,
    workspace: `Usage: ${c} workspace [status|discover|verify|recover|checkpoint] [--project FILE] [--json]
       ${c} workspace check-in --profile codex|claude [--json]
       ${c} workspace discover [--stdin] | orient [--question TEXT | --stdin]
       ${c} workspace impact --id RECORD [--stdin]
       ${c} workspace integrate --target AGENTS.md|CLAUDE.md|GEMINI.md
       ${c} workspace changes --stdin | review [--stdin] | contribute --stdin
       ${c} workspace retrospective [--stdin] | retrospective-feedback --stdin
       ${c} workspace feedback-note --stdin
       ${c} workspace develop [--stdin] | acceptance [--stdin] | follow-up --stdin

Local, read-only. Start at the intended project root. All except contribute, acceptance
and follow-up accept --project FILE and --expected BINDING (from status --json).
No parent search. develop compares practice examples and goals. acceptance lists
fresh-session trials or checks observations. follow-up drafts a public issue reply.
Only use a trusted, permitted project. Deep checks inspect enrolled sources; status,
check-in, integrate and orient without a question do not build a graph.
check-in locates the bundled skill and identifies safe setup previews for one host.
--stdin reads bounded
JSON: {"question":"..."}, use records, a checkpoint, observations or invented feedback.
retrospective accepts authorized observations and up to three private search questions.
retrospective-feedback previews only
selected aggregates. feedback-note previews one private message and can return a
confirmed compose link. It only inspects a project for optional Atelier metrics.
Nothing is sent. checkpoint emits JSON for changes. Reports can be private.
verify exits 1 on blocking mechanical issues. No host activation, acceptance, repair or sharing is inferred.
See docs/guides/workspace.md for input formats, integration, undo and return checks.`,
    knowledge: `Usage: ${c} knowledge check|context|evaluate|dashboard [--project FILE] [--plan FILE]
       ${c} knowledge session start|read|event|recover|list [--project FILE] [--plan FILE]
       ${c} knowledge semantic begin|status|reconcile|complete|proposals|contribution|relation|record|cascade|context|project

Start with ${c} init --template knowledge-workspace --target DIR.
check reports ontology-to-question coverage against the current canonical graph.
check also evaluates knowledge-constraints.json beside the project config when it exists, or --constraints FILE (experimental); a violated, stale or invalid constraints document exits 1.
context --question TEXT [--mode graph|lexical] [--origins LIST] [--max-bytes N] prints a bounded JSON packet of complete active Markdown sources.
evaluate compares lexical and graph selection on the plan's pinned evidence cases; exit 1 means missing or stale expected evidence, missing relationships, or an expected abstention that retrieved or omitted matching evidence.
The packet is local operator context, may contain private material, and grants no sharing or execution authority. Payload bytes are exact; token estimates are not measured usage. Session operations read JSON on stdin (except list); saved answers are private drafts.
semantic reads one JSON object {workspaceId, run, request} on stdin (at most 256 KiB) in the intended Git workspace, the one ingest uses. Each operation accepts exactly its documented request fields: required fields non-null, every field of its declared kind; anything else refuses as SEMANTIC_OPERATION_INVALID before anything is written. Formats such as timestamps are the runner's to check. Atelier calls no model: the host supplies its raw output, candidates and usage (null when unknown), and every interpretation stays pending until receiver records accept it; those records are caller assertions, not authenticated identity. Failures print {ok:false, code, error}, with recorded or captured details for reopening when the runner attached them. See docs/start/knowledge-setup.md, docs/guides/knowledge-workspace.md and docs/reference/semantic-operation.md.`,
    init: `Usage: ${c} init [--template private-domain|shared-project|sample-workspace|distribution|external-project|knowledge-workspace] [--target DIR] [--actor ID]

Creates tracked starter files and an Atelier lockfile. It does not install hooks unless asked separately. An unrecognized --template exits 1 and writes nothing; omit --template for the blank scaffold.`,
    adopt: `Usage: ${c} adopt [--profile single-repo|private-domain|shared-project|multi-repo|monorepo|control-workspace] [--target DIR] [--include PATTERN] [--exclude PATTERN] [--enroll-documents [--audience private]] [--yes]

Creates or checks a tracked atelier.project.json for an existing workspace and writes machine-local path bindings only to ignored local overlay files. --include and --exclude record setup.include and setup.exclude, path patterns relative to the project config that scope which files the knowledge graph reads. --enroll-documents then runs ${c} enroll documents.`,
    setup: `Usage: ${c} setup --yes [--project ./atelier.project.json]

Ensures ignored local Atelier state exists, verifies ignore coverage, and records unambiguous local repo path bindings.`,
    doctor: `Usage: ${c} doctor [--project ./atelier.project.json] [--fix] [--dry-run]

Reports project config, local overlay, and repo boundary readiness. --fix only repairs ignored local state.`,
    boundary: `Usage: ${c} boundary check|push-check|audit|install-hooks [--project ./atelier.project.json] [--staged] [--source=working-tree|head]

check --staged judges the staged diff. push-check reads pre-push ref updates on stdin and judges only the pushed range. audit scans the working tree by default and reports without blocking; --source=head selects the committed snapshot.`,
    graph: `Usage: ${c} graph [--check | --validate] [--strict-links] [--project ./atelier.project.json]

Builds or checks the project knowledge graph from tracked sources plus ignored local path bindings. --validate builds in memory, writes nothing, ignores whether the committed artifact is current, and exits 1 only on errors. --strict-links fails closed (exit 1) on unresolved, out-of-root, ambiguous, malformed, or non-UTF-8 inline, reference-style, or wikilink targets (ordinary links address enrolled documents; non-Markdown assets require embed syntax). Unknown flags exit 2.`,
    check: `Usage: ${c} check --changed [--paths-from FILE | --stdin] [--json] [--project ./atelier.project.json]

Edit-time feedback for any caller (an agent harness hook, an editor task, a watcher, CI or a person). Changed paths are read one per line from FILE or stdin, or derived from the working tree when neither is given. Runs graph validation, structural warnings and knowledge constraints, offline, writing nothing. Boundary placement rules are not judged here; the pre-commit hook enforces them. Output is atelier-check-result@v1. Exit 0 ok, 1 errors, 2 the check could not run. Findings about changed files are shown; findings about other files are counted with their codes; a finding about no file (an unreadable boundary policy, for example) is always shown. It reports after a write and cannot undo one: the git hooks and CI stay the enforcement authority.`,
    enroll: `Usage: ${c} enroll documents [--audience private] [--dry-run] [--json] [--project ./atelier.project.json]

Writes a minimal <file>.kg.json sidecar next to every .html, .pdf and .docx document the knowledge graph reads that has none, so ${c} graph can pass. Each sidecar classifies its document for --audience (default private), which the repository's boundary policy must allow, and keeps the domain, lifecycle and status the graph infers. An existing sidecar, even one Git ignores, is never changed, and sources are never changed. --dry-run lists what would be written.`,
    readiness: `Usage:
  ${c} readiness [--check] [--project ./atelier.project.json]
  ${c} readiness protocols [--json]
  ${c} readiness journey [--project ./atelier.project.json]
  ${c} readiness run mnstry.readiness:offer-map [--answers answers.json] [--project ./atelier.project.json]
  ${c} readiness packet [--project ./atelier.project.json]
  ${c} readiness export --dry-run [--project ./atelier.project.json]

Runs the bundled MNSTRY readiness pack claim-first. Protocol state and packet drafts stay in ignored .atelier-local/readiness/ unless explicitly materialized by a reviewed future flow.`,
    extension: `Usage:
  ${c} extension init --directory NEW_PATH [--id sample.counter] [--profile postgres-sql|drizzle-db-first|drizzle-code-first|prisma-7-postgres] [--json]
  ${c} extension validate --directory PATH [--json]
  ${c} extension seal --directory PATH [--json]
  ${c} extension bundle --directory PATH [--json]

Generate a customer-owned Postgres project or validate/seal its source digests. Init requires a new directory. These commands create no account, database, process, deployment or installation. See docs/guides/extensions.md.`,
    'extension-pack': `Usage:
  ${c} extension-pack validate [--json] [--project ./atelier.project.json]
  ${c} extension-pack list [--json] [--project ./atelier.project.json]

Loads every extension pack declared under ext["mnstry.atelier"].extensionPacks in the tracked project config and reports one line per pack. Packs load additively alongside the bundled MNSTRY protocols and can never replace them. list is the default subcommand. Shared --project-config and repeated --repo-path NAME=PATH options are supported in both space and equals forms.`,
    distribution: `Usage: ${c} distribution check [--target DIR] [--pack DIR]

Checks a distribution package for the required MNSTRY attribution markers. Blocking: the distribution README.md byte check, and a CLI probe that EXECUTES the target's declared bin with --version (spawned with the current Node, cwd set to the target — only run this against distributions you trust) and requires the attribution in its output; a target that looks like a distribution but declares no probe-able bin, or ships a malformed package.json, is also blocking. The extension-pack manifest attribution key is advisory and reported only. The normative wording lives in TRADEMARKS.md under "Required attribution"; see also docs/reference/attestation.md and docs/guides/distributions.md.`,
    disclosure: `Usage: ${c} disclosure check [--root DIR] [--staged] [--denylist FILE | --structural-only] [--fail-on-binary] [--untrusted]

Scans Git-tracked files, or staged index blobs with --staged, without following symlinks. A private denylist is required by default and must be supplied through ATELIER_DENYLIST_JSON, --denylist, or ignored .atelier-local/disclosure-denylist.json. --structural-only is the explicit no-denylist lane. --untrusted suppresses finding details.`,
    attestation: `Usage:
  ${c} attestation hash <payload.json>
  ${c} attestation sign <attestation.json> [--key FILE] [--out FILE]
  ${c} attestation verify <attestation.json> --public-key FILE [--payload FILE] [--json]
  ${c} attestation keygen --key-id ID [--algorithm ed25519|es256] [--out FILE]

Records and checks admission decisions. hash prints the canonical payload hash (RFC 8785 JCS, SHA-256). sign reads the local signing key file. verify reads a public key file and exits 1 when it judges the attestation invalid. keygen writes the signing key file mode 0600 on POSIX, refuses to overwrite, and prints only the public key document.`,
    contribute: `Usage: ${c} contribute [star|share|feedback|discovery|improve] [--json]
       ${c} contribute feedback|discovery --stdin [--json]

Optional ways to help the open-source Atelier project. No account or project
is needed to read this guide. Nothing is opened, recorded or sent by the command.
Only --stdin reads an invented example for local preview (one JSON object,
128 KiB maximum). Run a topic without --stdin for its fields and destination.
See docs/guides/reciprocity.md.`,
    feedback: `Usage:
  ${c} feedback create --message TEXT | --message-file PATH [--context FILE] [--include-gates]
  ${c} feedback check FILE

Assembles a local feedback report under ignored .atelier-local/feedback/ (mode 0600 on POSIX), scanned with the support-bundle banned key and value patterns before writing; any match refuses the write naming pattern label and location only. Files given to --message-file and --context must be valid UTF-8 text of at most 262144 bytes. The scan is a backstop, not clearance: read the whole report before sharing it. The kit has no send path — sharing the file is always the user's own explicit act.`,
    announcements: `Usage: ${c} announcements list [--dir DIR] [--public-key FILE] | verify <file> [--public-key FILE] [--json] | show <file> [--public-key FILE]

MNSTRY announcements are a pull-only channel: signed JSON documents under announcements/ in the repository. The trust anchor is always the committed MNSTRY key, or one you pass explicitly with --public-key; --dir changes only where documents are read from and never which key verifies them. Every run names the key and keyId it used. The kit never fetches anything — receiving announcements is the git pull you chose to run, and show refuses to print a body whose signature does not verify.`,
    obsidian: `Usage: ${c} obsidian status|settings|location|scope|view|audience|mode|policy|service|open|uninstall|plugin|apply|conflicts|apply-policy|selection|proposals [--project atelier.project.json | --personal-home DIR] [--data-root DIR] [--json] [--no-input]

  ${c} obsidian status
  ${c} obsidian settings
  ${c} obsidian location show | set DIR [--allow-synced-location]
  ${c} obsidian scope list | scope show ID
  ${c} obsidian view add ID (--all | --folder PATH [--folder PATH ...] [--repo R] | --tag T) [--expand DEPTH:MAX] [--default] [--allow-empty] [--yes]
  ${c} obsidian audience show | set me|A,B | clear
  ${c} obsidian mode show | set manual|automatic
  ${c} obsidian policy show | install FILE | revoke | digest FILE
  ${c} obsidian service start [--consent-actor ID] [--adapter=obsidian-cli] | status | stop | unit --print [--adapter=obsidian-cli]
  ${c} obsidian service unit --install [--consent-actor ID] [--adapter=obsidian-cli] | unit --remove
  ${c} obsidian open [--scope ID] [--consent-actor ID] [--allow-stale] [--restart-obsidian] [--wait-ms MS] [--adapter=obsidian-cli]
  ${c} obsidian uninstall
  ${c} obsidian plugin show [--scope ID] | on [--scope ID] [--adapter=obsidian-cli]
  ${c} obsidian apply list | show EDIT | run EDIT [--actor ID] | recover
  ${c} obsidian conflicts [ID]
  ${c} obsidian apply-policy create FILE | show | revoke
  ${c} obsidian selection resolve ID | persist ID [allow-empty] | show ID | list
  ${c} obsidian proposals list | show OPERATION

Every input is an argument. view add changes the project configuration, which you commit: it shows the change and how many notes the view would show, and asks a person at a terminal first (--yes answers beforehand); anyone else's command is their consent, and nothing is ever committed. With --json exactly one JSON document is printed, for a refusal too. status, settings, location show, scope, audience show, mode show, policy show, policy digest, plugin show and service status are read-only. open reports current only when the owned maintenance service ticked after the request, the view's trusted generation is the prepared one and reads back byte for byte, and the installed Obsidian meets the minimum version and answers for that vault; every other outcome is typed and exits 3. Reaching the installed app is never a default: open, service start and service unit need --adapter=obsidian-cli once for a workspace, which remembers it (never used under the test runner). service unit --install installs a login item on macOS (a launchd agent) or Linux (a systemd user unit) so maintenance starts when you log in, under a consent that covers startup; it runs the package installed in the project and is refused from a package runner's cache. Once installed, the service is started through it, and service start replaces a service of an earlier release. service unit --remove removes it and starts the service for this session only. uninstall removes the login item and stops the service, and keeps vaults, private state, the project file and Obsidian's vault list. Obsidian's own settings file is written only while no Obsidian runs, and every write is shown in open's answer: the view's vault is added to its list with a backup of the file as it was, its command line is turned on (cli: true), and for an Obsidian that never started the file is created. A running Obsidian that open cannot reach (its command line turned off, or no vault open) is quit and started again only with --restart-obsidian, which no other flag implies; otherwise open names that flag. --wait-ms bounds open's wait for maintenance's tick. The first start of the maintenance service records who allowed it: --consent-actor ID, or for a person at a terminal the account's name; --json, --no-input, CI or ATELIER_NONINTERACTIVE=1 mean nobody is at a terminal. Audiences (audience set me: only you, with the notes that carry no classification, which no other list shows), mode, the apply policy and what was decided are private machine settings, never project configuration and never a note. apply, conflicts, apply-policy, selection and proposals are contributed operations registered from modules shipped under src/runtime/obsidian/contributions/; the built-in names cannot be replaced. While no apply operation is registered every apply reports apply-unavailable. --personal-home DIR, given instead of --project, follows the generation last confirmed in that private home of a personal workspace; nothing here confirms one, and while none is confirmed and current nothing is published and status, open and service start refuse with the reason. Who may see its vaults stays this machine's audience setting: owner only when undecided; an explicit clear stays empty. Exit codes: 0 done, 1 internal error, 2 refusal or usage, 3 ran and the answer is not success.`,
    sync: `Usage:
  ${c} sync enroll --repo DIR [--project atelier.project.json] [--git ABSOLUTE_PATH]
  ${c} sync status --repo DIR
  ${c} sync reconcile --repo DIR [--retries 3]
  ${c} sync run --repo DIR [--once] [--interval 30]
  ${c} sync plan --repo DIR --path FILE [--path FILE] --message TEXT [--publish]
  ${c} sync commit --repo DIR --operation ID --confirm ID
  ${c} sync pause|freeze|resume --repo DIR
  ${c} sync trace --repo DIR

Enrolls exactly one repository and keeps Git plus readable files authoritative. Reconciliation observes the complete repository every cycle and performs only fast-forward updates. Commit creation is a two-phase user-confirmed operation: plan shows one bounded change set, and commit refuses unless the repository is unchanged and --confirm exactly repeats the operation id. No semantic conflict resolution, force operation, browser apply endpoint, telemetry, or desktop shell is present.`,
  }
  return help[command] || `Usage: ${c} ${command} [args]\n\nRun ${c} --help for the command list.`
}

export function buildVersionText(brand = DEFAULT_BRAND, atelierVersion = null) {
  if (isDefaultBrand(brand)) return `${atelierVersion}`
  return `${brand.displayName} ${brand.version ?? atelierVersion} — powered by MNSTRY Atelier ${atelierVersion}`
}

function normalizeArgs(argv) {
  const args = [...argv]
  if (args[0] === 'atelier') args.shift()
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') return { help: true, args }
  if (args[0] === '--version' || args[0] === '-v' || args[0] === 'version') return { version: true, args }

  if (args[0] === 'export' && args[1] === '--dry-run') args.splice(0, 2, 'export:dry-run')
  if (args[0] === 'generated' && args[1] === 'check') args.splice(0, 2, 'generated:check')
  if (args[0] === 'egress' && args[1] === 'check') args.splice(0, 2, 'egress:check')
  if (args[0] === 'boundary' && args[1] === 'check') args.splice(0, 2, 'boundary:check')
  if (args[0] === 'boundary' && args[1] === 'doctor') args.splice(0, 2, 'boundary:doctor')
  if (args[0] === 'boundary' && args[1] === 'push-check') args.splice(0, 2, 'boundary:push-check')
  if (args[0] === 'boundary' && args[1] === 'audit') args.splice(0, 2, 'boundary:audit')
  if (args[0] === 'boundary' && args[1] === 'install-hooks') args.splice(0, 2, 'boundary:install-hooks')
  if (args[0] === 'lock' && args[1] === 'check') args.splice(0, 2, 'lock:check')
  if (args[0] === 'lock' && args[1] === 'write') args.splice(0, 2, 'lock:write')
  if (args[0] === 'config' && args[1] === 'check') args.splice(0, 2, 'config:check')
  if (args[0] === 'extension-pack' && args[1] === 'validate') args.splice(0, 2, 'extension-pack:validate')
  if (args[0] === 'extension-pack' && args[1] === 'list') args.splice(0, 2, 'extension-pack:list')
  if (args[0] === 'distribution' && args[1] === 'check') args.splice(0, 2, 'distribution:check')
  if (args[0] === 'disclosure' && args[1] === 'check') args.splice(0, 2, 'disclosure:check')
  if (args[0] === 'support' && args[1] === 'bundle') args.splice(0, 2, 'support:bundle')
  if (args[0] === 'support:bundle' && args[1] === '--dry-run') args.splice(1, 1)
  return { help: false, args }
}

export async function runCli({
  argv,
  env = process.env,
  cwd = process.cwd(),
  brand = DEFAULT_BRAND,
  stdout = console.log,
  stderr = console.error,
  spawn = spawnSync,
}) {
  validateBrand(brand)
  const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
  const atelierVersion = packageJson.version

  const normalized = normalizeArgs(argv)
  if (normalized.help) {
    stdout(buildHelpText(brand, atelierVersion))
    return 0
  }
  if (normalized.version) {
    stdout(buildVersionText(brand, atelierVersion))
    return 0
  }

  const [command, ...rest] = normalized.args
  if (rest[0] === '--help' || rest[0] === '-h') {
    stdout(buildCommandHelpText(command.startsWith('extension:') ? 'extension' : command, brand))
    return 0
  }
  const target = commandMap.get(command)
  if (!target) {
    stderr(`Unknown ${brand.displayName} command: ${command}`)
    stdout(buildHelpText(brand, atelierVersion))
    return 1
  }

  const [script, ...prefixArgs] = target
  const scriptPath = path.join(packageRoot, script)
  const executorPath = path.join(packageRoot, 'src', 'cli', 'execute-command.mjs')
  if (!fs.existsSync(scriptPath)) {
    stderr(`${brand.displayName} command is not available in this package install: ${command}`)
    return 1
  }

  const result = spawn(process.execPath, [executorPath, scriptPath, ...prefixArgs, ...rest], {
    cwd,
    stdio: 'inherit',
    env: {
      ...env,
      MNSTRY_ATELIER_PACKAGE_ROOT: packageRoot,
    },
  })

  if (result.error) {
    stderr(result.error.message)
    return 1
  }
  if (typeof result.status === 'number') return result.status
  if (result.signal) {
    const signalNumber = osConstants.signals?.[result.signal]
    return typeof signalNumber === 'number' ? 128 + signalNumber : 1
  }
  return 1
}
