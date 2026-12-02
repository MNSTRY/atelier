# Agent instructions harness

Your repository's `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` files belong to you.
Atelier never overwrites, replaces, or deletes user-owned instruction files, and
never creates new instruction files automatically.

Instead, `atelier instructions` manages only a bounded, self-describing tooling
block inside whichever root instruction files already exist, and provides a
stateless health audit you can run at any time.

## The bounded tooling block

When synced, Atelier inserts or updates a marker-delimited section containing
concise guidance telling coding agents how to invoke Atelier reliably (including
`npx --no-install mnstry-atelier`) and which read-only checks to run:

```markdown
<!-- atelier:tooling:start rev=1 sha256=... -->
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

## Commands

### Inspect status

```bash
atelier instructions status [--target FILE ...] [--json]
```

Read-only check across root `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` (or
explicit `--target` files). Reports each file's state (`absent`, `current`,
`stale`, `marker-repair`, `drifted`, `older-cli`, or `malformed`), symlink
aliases, and skipped `@AGENTS.md` imports without creating `.atelier-local/`.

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

## Host deduplication and safety

- **Claude import stubs and symlinks:** When `CLAUDE.md` imports `@AGENTS.md`
  (or symlinks to `AGENTS.md`) and `AGENTS.md` exists, default discovery targets
  `AGENTS.md` once so guidance is not injected twice. Passing
  `--target CLAUDE.md` explicitly surfaces a `double-load-risk` warning bound
  into `PLAN_DIGEST`.
- **Shared lock with `atelier practice`:** Both `atelier instructions` and
  `atelier practice` share `.atelier-local/capabilities/instructions/operation.lock`.
  Tooling writes refuse cleanly if a `practice` transaction is unsettled.
- **Report-only setup integrations:** `atelier adopt`, `atelier doctor`, and
  `atelier upgrade` surface an additive read-only `instructions` summary when
  relevant (for example, `atelier adopt` suggests `atelier instructions sync`,
  and `atelier upgrade` surfaces stale or drifted blocks) without ever writing
  or staging user instruction files automatically.
