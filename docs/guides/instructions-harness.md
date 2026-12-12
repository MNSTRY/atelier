# Agent instructions harness

Your repository's `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` files belong to you.
Atelier never overwrites, replaces, or deletes user-owned instruction files, and
never creates new instruction files automatically.

Instead, `atelier instructions` combines two layers:

1. **Managed tooling block and stateless audits (default):** Maintain only a
   bounded, self-describing `atelier:tooling` block inside existing root files
   and run stateless health checks.
2. **Opt-in instruction governance:** Annotate your own named governed sections,
   record content-free observations locally, inspect evidence-thresholded
   improvement candidates, and track machine-local reviewed baselines without
   blocking normal Git edits.

## The bounded tooling block

When synced, Atelier inserts or updates a marker-delimited section containing
concise guidance telling coding agents how to invoke Atelier reliably (including
`npx --no-install mnstry-atelier`) and which read-only checks to run:

```markdown
<!-- atelier:tooling:start rev=2 sha256=... -->
...shipped Atelier tooling guidance...
<!-- atelier:tooling:end -->
```

- **No extra lockfile:** The start marker records the guidance revision (`rev`)
  and normalized body digest (`sha256`), so fresh clones and CI verify and
  upgrade the block without a separate lockfile.
- **Bit-for-bit surrounding preservation:** Everything outside the markers
  (including UTF-8 BOMs, CRLF/LF line endings, and your own rules) stays
  untouched.
- **Never downgrades:** If a repository carries a block from a newer `rev` than
  the installed CLI, `sync` refuses to downgrade and reports `older-cli`.

Revision 2 adds guidance for ordinary requests, resumption, discovery and
impact review using the [workspace commands](workspace.md). Revision 1 remains
recognizable. Preview the change before syncing. Existing files do not change
on package upgrade. A current block confirms bytes, not host activation.

## Core commands

### Inspect status

```bash
atelier instructions status [--target FILE ...] [--json]
```

Read-only check across root `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` (or
explicit `--target` files). Reports each file's state (`absent`, `current`,
`stale`, `marker-repair`, `drifted`, `older-cli`, or `malformed`), symlink
aliases, skipped `@AGENTS.md` imports, and any governed sections or practice
slots without creating `.atelier-local/`.

### Preview and apply tooling block updates

```bash
atelier instructions sync [--target FILE ...] [--json]
atelier instructions sync --apply --confirm PLAN_DIGEST [--replace-drifted] [--json]
```

Dry-run by default across all platforms. Applying changes requires `--apply`
and the exact `PLAN_DIGEST` from the preview (`sha256:...`), and on POSIX
publishes through atomic file exchange so an editor save arriving during apply
is never overwritten silently.

- If you hand-edited text inside the markers (`drifted`), `sync` blocks by
  default so your edits are never lost.
- Passing `--replace-drifted` writes and fsyncs the exact displaced block bytes
  into ignored `.atelier-local/instruction-steward/quarantine/` before
  replacing the block.
- On Windows or filesystems without atomic exchange, `sync` still returns the
  dry-run preview and refuses `--apply` explicitly.

### Remove the tooling block

```bash
atelier instructions remove [--target FILE ...] [--json]
atelier instructions remove --apply --confirm PLAN_DIGEST [--replace-drifted] [--json]
```

Removes only the bounded `atelier:tooling` markers and block contents while
leaving the rest of the file intact. Removal never deletes or moves the file
itself. Locally drifted or `older-cli` blocks require `--replace-drifted` and
are saved to quarantine before removal.

### Audit instruction health

```bash
atelier instructions audit [--target FILE ...] [--json]
```

Stateless, read-only health check that never acquires locks or creates local
directories:

- **Marker integrity (`error`, exit `1`):** Unclosed code fences at EOF,
  indented or mid-line tooling markers outside inline code spans, orphan or
  duplicate markers, nested `<!-- atelier:... -->` markers, or unresolved merge
  conflict markers inside the tooling block.
- **Governed unit integrity (`error` for `section`, `warning` for `practice`):**
  Validates opt-in `<!-- atelier:section:<id>:start|end -->` units for valid
  kebab-case IDs, overlaps, duplicates, conflict stanzas (without false-positive
  matches on setext headings), and raw `practice` `blockOf` divergence.
- **Cross-host parity (`warning`):** Across two or more canonical files, flags
  diverging `tooling` block presence/revisions across independent host files,
  diverging `bodyDigest`s for matching `section` IDs, and duplicated
  byte-identical host files. Host-specific sections unique to one file never warn.
- **CLI command references (`warning`):** Checks `atelier` and
  `mnstry-atelier` commands inside inline code spans and fenced blocks against
  the CLI command table while ignoring ordinary prose.
- **Relative file links (`warning`):** Resolves local Markdown links (including
  URI-encoded and repo-root `/...` paths) through symlinks and flags missing
  targets, dangling symlinks, or links escaping the repository root.
- **Host size budgets (`warning`):** Advises when `AGENTS.md` exceeds 32 KiB or
  `CLAUDE.md` / `GEMINI.md` exceeds 40 KiB.
- **Import-stub integrity (`warning`):** Flags `@AGENTS.md` stubs pointing to a
  missing target, circular `@AGENTS.md` / `@CLAUDE.md` imports, or double-load
  risk when both files carry tooling blocks.

## Opt-in governance loop

### 1. Named governed sections

To attach observations and per-unit change digests to specific sections of your
own instructions, delimit them explicitly inside existing instruction files:

```markdown
<!-- atelier:section:release-checks:start -->
Run `atelier check --changed` before committing documentation changes.
<!-- atelier:section:release-checks:end -->
```

Identifiers follow lowercase kebab-case (`^[a-z][a-z0-9-]{0,63}$`). Existing
`<!-- atelier:practice:<slot>:start|end -->` slots remain read-only aware under
the same parser without changing `atelier practice` behavior or contracts.

### 2. Record content-free observations

```bash
atelier instructions observe \
  --workflow docs.check \
  --signal missing-guidance \
  --target AGENTS.md \
  --section release-checks \
  --host claude \
  --outcome missing \
  --json
```

`observe` accepts only bounded, enumerated metadata (no prompts, transcripts,
summaries, or source excerpts). `outcome` (`success`, `failure`, `corrected`,
`missing`, `unknown`) is recorded metadata for reporting and does not gate
candidate thresholds directly. Observations live in git-ignored
`.atelier-local/instruction-steward/observations.ndjson` (10,000-event ceiling;
to reset a local ledger after archiving or resolving feedback, remove that
git-ignored file).

### 3. Surface evidence-thresholded candidates

```bash
atelier instructions candidates [--all] [--all-history] [--json]
```

Aggregates local observations deterministically without creating
`.atelier-local/` or editing files:

- Counts distinct UTC dates per signal to avoid single-session burst noise.
- Canonicalizes symlink targets at read time and checks live file/section
  presence (`targetPresent`, `sectionPresent`).
- Evaluates cross-workflow `retire` recommendations for sections when superseded
  across 2+ UTC days or unused across 3+ UTC days (vetoed by any
  `successful-follow` for that section in the active window).
- Evaluates workflow-scoped `reconcile`, `improve`, and `create` candidates at
  2–3+ distinct UTC days, surfacing secondary matches in `alsoEligible`.
- Windows observations per target after each file's recorded baseline timestamp
  (use `--all-history` to include pre-baseline history).

### 4. Track machine-local reviewed baselines

```bash
atelier instructions baseline status [--target FILE ...] [--replace] [--json]
atelier instructions baseline record --confirm REVIEW_DIGEST [--target FILE ...] [--replace] [--json]
```

Records per-file snapshots, alias mappings, governed-unit digests, and commit
context into git-ignored `.atelier-local/instruction-steward/baseline.json`:

- **Machine-local only:** `baseline status` never blocks Git commits (`needsReview: true`
  still exits `0`) and does not require a baseline to exist (`no-baseline` exits `0`).
- **Recognized tooling updates stay quiet:** Clean insertions, upgrades, marker
  repairs, or removals matching the shipped tooling ledger report
  `tooling-only-changed` (`needsReview: false`). Any hand-edit inside markers,
  unknown revision, rewritten checksum, surrounding prose edit, unit change,
  or alias retarget reports `changed` or `retargeted` (`needsReview: true`).
- **Recording resets candidate windows per file:** Confirming `baseline record`
  with `--confirm REVIEW_DIGEST` clears prior observation windows only for the
  reviewed file(s); pass `--replace` with `--confirm` from `baseline status --replace`
  to replace the full baseline set.

A portable recurring-task prompt for scheduled stewardship is:

> Audit this repository's agent instructions with `atelier instructions audit --json`,
> inspect `atelier instructions candidates --json` and `atelier instructions baseline status --json`,
> and propose reviewed, minimal instruction updates in a normal Git branch without
> capturing conversation prose or bypassing `--confirm`.

## Host deduplication and safety

- **Claude import stubs and symlinks:** When `CLAUDE.md` imports `@AGENTS.md`
  (or symlinks to `AGENTS.md`) and `AGENTS.md` exists, default `sync`/`remove`
  discovery targets `AGENTS.md` once so guidance is not injected twice. Passing
  `--target CLAUDE.md` explicitly surfaces a `double-load-risk` warning bound
  into `PLAN_DIGEST`. `baseline` tracks distinct canonical files including
  `@AGENTS.md` stubs alongside explicit symlink alias mappings.
- **Shared lock with `atelier practice`:** `atelier instructions sync`,
  `remove`, `baseline record`, and `atelier practice` share
  `.atelier-local/capabilities/instructions/operation.lock`. Tooling and baseline
  writes refuse cleanly if a `practice` transaction is unsettled.
- **Report-only setup integrations:** `atelier adopt`, `atelier doctor`, and
  `atelier upgrade` surface an additive read-only `instructions` summary when
  relevant (for example, `atelier adopt` suggests `atelier instructions sync`,
  and `atelier upgrade` surfaces stale or drifted blocks) without ever writing
  or staging user instruction files automatically.
