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
- knowledge constraints, when the workspace has a `knowledge-constraints.json`;
- the boundary working-tree check, when the workspace has a boundary policy,
  with actor attribution left to the commit gate.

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
id, and message. A finding that names no file, such as an unreadable boundary
policy, is always shown. Findings about other files are counted in
`omitted.outsideChangedSet`, with their codes in `omitted.codes`, and their
files and messages are never shown, because the result may be handed to a
hosted model. An error anywhere still sets the exit code: a clean committed
tree has none, so an error elsewhere was most likely caused by the change.

A boundary policy that exists but cannot be read is reported as
`boundary-policy-invalid` with `checks.boundary` set to `invalid`, never as
`not-configured`.

The check adds or changes no file in the project or its `.git` folder (Git may
refresh the timestamp of an existing object or shared index it reads, as it
does for any read). Git runs without optional locks, so
it never refreshes or locks the real index while a commit is in progress, and
never fetches missing objects. The boundary part judges a temporary copy of
the index in the operating system's temporary folder, with its own object
directory, and removes it when it finishes. A run killed by a signal cannot
clean up; a later run removes what it left once it is an hour old and its
process is gone. Shown messages have this
machine's absolute paths replaced by the project and repo names.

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

The command builds the graph more than once per run, and when a boundary
policy is configured it also hashes every tracked, changed and untracked
non-ignored file into a temporary object directory. On large workspaces, run
it once per task rather than after every single edit. Git clean filters (for
example Git LFS) run as they would for `git add`, and may write to their own
stores.
