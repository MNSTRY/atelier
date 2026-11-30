# Edit-time check for any harness

`atelier check --changed` is one command that any caller can run after files
change: an agent harness, an editor task, a file watcher, CI, or a person at a
terminal. Atelier does not need to know which. It writes nothing, uses no
network, and returns a closed JSON result, `atelier-check-result@v1`.

It is feedback after a write. It cannot undo a write. The git hooks
(`atelier boundary install-hooks`) and CI stay the enforcement authority, and
they call the same validators.

## What it runs

- graph validation, without comparing against the committed graph artifact;
- the structural warnings (self-relations, ordering cycles, superseded records
  still active);
- knowledge constraints, when the workspace has a `knowledge-constraints.json`.

Boundary placement rules (forbidden paths, content rules, audiences, actor
attribution) are not judged at edit time. The installed pre-commit hook
enforces them on the staged change, unchanged. Judging an unstaged working
tree without running Git's filters and hooks or touching its index storage
needs its own design and is left to a later RFC.

## Calling it

```sh
# Derive the changed set from the working tree
atelier check --changed --json

# Or pass the paths your tool just wrote, one per line
printf 'records/telescope.md\n' | atelier check --changed --stdin --json
atelier check --changed --paths-from changed.txt --json
```

Paths are data, one per line, read exactly: leading and trailing spaces are
part of a name, and a padded line that names no file falls back to its
trimmed form only when that file exists. Paths are resolved against the
current directory, must sit inside the project config folder or a managed
repo, and are never passed to a shell. Any other input refuses.

| Exit code | Meaning |
| --- | --- |
| `0` | No errors. There may be warnings. |
| `1` | At least one error. |
| `2` | The check could not run, or its input was refused. |

## What the result shows

Only findings about the changed set are shown, with their code, path or record
id, and message. A finding that names no file is always shown, and a finding
about several records names only the ones that changed. Findings about other files are counted in
`omitted.outsideChangedSet`, with their codes in `omitted.codes`, and their
files and messages are never shown, because the result may be handed to a
hosted model. An error anywhere still sets the exit code: a clean committed
tree has none, so an error elsewhere was most likely caused by the change.

The check writes nothing. Its only Git call lists changed files, without
optional locks, so it never refreshes or locks the real index while a commit
is in progress, and never fetches missing objects. Shown messages have this
machine's absolute paths replaced by the project and repo names, and any
other absolute path by `<path>`.

## Wiring it into a harness

Any integration does three things:

1. Run the command after any action that changes files.
2. Pass the changed paths as data, or let the command derive them.
3. Return the result to the agent as feedback and ask it to repair what is
   reported.

Resolve `atelier` from the project's own install (`./node_modules/.bin/atelier`
or a pinned global), never through on-demand package resolution.

A harness with no hook mechanism still gets the check: the bundled
`atelier-knowledge-setup` skill tells the agent to run the command itself after
editing governed files.

Atelier ships no host-specific hook as part of this contract. Example wirings
for particular harnesses may be added under `examples/`, each labelled with the
host and version it was exercised on. A harness without an example is not
unsupported: the command and the skill instruction still apply.

## Cost

The command builds the graph more than once per run. On large workspaces, run
it once per task rather than after every single edit.
