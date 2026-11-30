#!/usr/bin/env node
// atelier check --changed (RFC-0001 phase 3): one harness-neutral edit-time
// check. Any caller can run it after files change. It never writes source or
// artifacts and never uses the network. It reports; the git hooks and CI stay
// the enforcement authority. Output is atelier-check-result@v1.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildGraph } from '../graph/graph.mjs'
import { inspectGraphStructure } from '../graph/structure.mjs'
import { checkBoundaryPolicy, loadBoundaryPolicy } from '../boundary/policy.mjs'
import { DEFAULT_CONSTRAINTS_FILE, DEFAULT_PLAN_FILE, knowledgeConstraintFindings } from '../knowledge/constraints.mjs'
import { commandProject, firstString, parseArgs } from '../project/config.mjs'
import { sanitizedGitEnvironment } from '../runtime/git-adapter.mjs'
import { pathRedactor } from '../runtime/path-labels.mjs'

export const CHECK_RESULT_SCHEMA = 'atelier-check-result@v1'
const MAX_INPUT_BYTES = 1024 * 1024
const MAX_PATHS = 10000
const AUTHORITY = 'Feedback after a write. It cannot undo one. The git hooks and CI remain the enforcement authority.'
// Attribution is a commit-time question; offline edit-time checks cannot settle it.
const COMMIT_GATE_CODES = new Set(['actor-resolution-refused', 'private-domain-actor-unverified', 'private-domain-actor-mismatch', 'private-domain-delegated-operator'])
// Git reads here take no optional locks (a status refresh would rewrite the
// index and could collide with a concurrent commit) and never fetch lazily.
const quietGitEnvironment = () => ({ ...sanitizedGitEnvironment(), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' })
// Findings that concern the rule files as a pair: either file's edit can cause them.
const RULE_PAIR_CODES = new Set(['knowledge-constraints-stale', 'knowledge-constraints-unbound'])

class Refusal extends Error {}

function emit(result, json) {
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  else {
    console.log(`[check] ${result.verdict} · ${result.counts.errors} errors · ${result.counts.warnings} warnings · ${result.changed.count} changed`)
    for (const item of result.findings) console.log(`${item.severity} ${item.code}${item.path ? ` ${item.path}` : ''}${item.message ? `: ${item.message}` : ''}`)
    if (result.omitted.outsideChangedSet) console.log(`${result.omitted.outsideChangedSet} finding(s) about files outside the changed set are counted, not shown (${result.omitted.codes.join(', ')})`)
    if (result.refusal) console.log(`refused: ${result.refusal}`)
  }
  process.exitCode = result.verdict === 'refused' ? 2 : result.verdict === 'findings' && result.counts.errors ? 1 : 0
}

function readInput(args) {
  if (args['paths-from'] !== undefined && args.stdin) throw new Refusal('use --paths-from FILE or --stdin, not both')
  // Bounded for any source: a pipe, FIFO or device reports no size up front.
  const readBounded = (fd) => {
    const chunks = []
    let size = 0
    const buffer = Buffer.alloc(65536)
    for (;;) {
      let read
      try {
        read = fs.readSync(fd, buffer, 0, buffer.length, null)
      } catch (error) {
        if (error.code === 'EAGAIN') continue
        if (error.code === 'EOF') break
        throw error
      }
      if (!read) break
      size += read
      if (size > MAX_INPUT_BYTES) throw new Refusal(`changed paths exceed ${MAX_INPUT_BYTES} bytes`)
      chunks.push(Buffer.from(buffer.subarray(0, read)))
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  let text = null
  if (args.stdin) text = readBounded(0)
  else if (args['paths-from'] !== undefined) {
    if (typeof args['paths-from'] !== 'string' || !args['paths-from']) throw new Refusal('--paths-from needs a file name')
    const fd = fs.openSync(args['paths-from'], 'r')
    try {
      text = readBounded(fd)
    } finally {
      fs.closeSync(fd)
    }
  }
  if (text === null) return null
  // One path per line, exactly: leading and trailing spaces are part of a file name.
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line)).filter((line) => line.length > 0)
  if (lines.length > MAX_PATHS) throw new Refusal(`more than ${MAX_PATHS} changed paths`)
  if (lines.some((line) => line.includes('\0'))) throw new Refusal('changed paths may not contain NUL')
  return lines
}

// Compare paths after resolving symlinks (macOS temp folders, linked
// checkouts), falling back to the parent for a deleted file.
function canonical(file) {
  try {
    return fs.realpathSync.native(file)
  } catch {
    try {
      return path.join(fs.realpathSync.native(path.dirname(file)), path.basename(file))
    } catch {
      return path.resolve(file)
    }
  }
}

// Present means any entry, including a dangling symlink.
const present = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined

const inside = (root, file) => {
  const rel = path.relative(root, file)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// Every changed, deleted or untracked non-ignored file under the project
// config folder and each managed repo, whether or not that folder is itself
// a repository root.
function changedFromWorkingTree(roots) {
  const changed = new Set()
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', env: quietGitEnvironment() })
    if (top.status !== 0) continue
    const topLevel = top.stdout.replace(/\r?\n$/, '')
    const status = spawnSync('git', ['-C', root, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', '.'], { encoding: 'utf8', env: quietGitEnvironment(), maxBuffer: 64 * 1024 * 1024 })
    if (status.status !== 0) throw new Refusal('a working tree could not be read')
    for (const entry of status.stdout.split('\0').filter(Boolean)) changed.add(canonical(path.join(topLevel, entry.slice(3))))
  }
  return changed
}

// Repo-qualified paths named in a graph error: the leading `repo/path:` of a
// record error, or both sides of a duplicate id.
function graphErrorPaths(message, repoByName) {
  const named = []
  const duplicate = /^duplicate kg\.id ".*?" in (.+)$/.exec(message)
  if (duplicate) {
    const rest = duplicate[1]
    for (const name of repoByName.keys()) {
      const at = rest.lastIndexOf(` and ${name}/`)
      if (at > 0) {
        named.push(rest.slice(0, at), rest.slice(at + 5))
        break
      }
    }
  } else {
    const match = /^([^/:]+)\/([^:]+):/.exec(message)
    if (match) named.push(`${match[1]}/${match[2]}`)
  }
  return named.flatMap((display) => {
    const slash = display.indexOf('/')
    const repo = slash > 0 ? repoByName.get(display.slice(0, slash)) : null
    return repo ? [{ display, absolute: path.join(repo.path, display.slice(slash + 1)) }] : []
  })
}

function run(argv) {
  const args = parseArgs(argv)
  const json = Boolean(args.json)
  const allowed = new Set(['_', 'changed', 'paths-from', 'stdin', 'json', 'project', 'project-config', 'repo-path', 'actor'])
  const base = { schema: CHECK_RESULT_SCHEMA, verdict: 'refused', changed: { source: null, count: 0 }, checks: {}, findings: [],
    counts: { errors: 0, warnings: 0 }, omitted: { outsideChangedSet: 0, deferredToCommitGate: 0, codes: [] }, authority: AUTHORITY }
  try {
    if (!args.changed || args._.length) throw new Refusal('usage: atelier check --changed [--paths-from FILE | --stdin] [--json]')
    if (Object.keys(args).some((key) => !allowed.has(key))) throw new Refusal('unknown option; see atelier check --help')
    const project = commandProject({ argv })
    const repos = (project.repos ?? []).filter((repo) => !repo.external && repo.path)
    const roots = [project.configDir, ...repos.map((repo) => repo.path)].map((root) => path.resolve(root))
    const input = readInput(args)
    let changed
    if (input) {
      changed = new Set()
      for (const line of input) {
        // Exact first: spaces can be part of a name. A padded line that names
        // no file falls back to its trimmed form when that one exists.
        const trimmed = line.trim()
        const exists = (name) => fs.lstatSync(path.resolve(process.cwd(), name), { throwIfNoEntry: false }) !== undefined
        const chosen = trimmed !== line && trimmed && !exists(line) && exists(trimmed) ? trimmed : line
        const absolute = path.resolve(process.cwd(), chosen)
        // Containment is judged where the path sits (its real folder plus its
        // own name), so an in-repo symlink to elsewhere is still in the project.
        const located = path.join(canonical(path.dirname(absolute)), path.basename(absolute))
        if (!roots.some((root) => inside(canonical(root), located))) throw new Refusal('a changed path is outside the project')
        changed.add(canonical(absolute))
      }
    } else changed = changedFromWorkingTree([...new Set(roots)])
    const result = { ...base, changed: { source: input ? 'input' : 'working-tree', count: changed.size } }

    // Shown messages never carry this machine's absolute paths.
    const redact = pathRedactor([[project.configDir, '.'], ...repos.map((repo) => [repo.path, repo.name]), [os.homedir(), '~']]
      .flatMap(([from, to]) => [[path.resolve(from), to], [canonical(from), to]])
      .filter(([from]) => from && from !== path.parse(from).root))
    const repoByName = new Map(repos.map((repo) => [repo.name, repo]))
    const all = []
    // A finding is shown when a file it is about is in the changed set. One
    // that is about no file at all (a broken policy, an unreadable repo) is
    // always shown. One that is about a record or file this check cannot
    // place (an external repo, an unrecognised path) is counted, never shown.
    // A finding about several records whose members did not all change gets a
    // message naming only the changed ones (partialMessage), so it never
    // carries an unchanged file's path or a record id outside the changed set.
    const add = (item, files = [], { anchored = false, partialMessage = null } = {}) => {
      const located = [files].flat().filter((file) => file && file.absolute)
        .map((file) => ({ display: file.display ?? null, absolute: canonical(file.absolute), group: file.group ?? file.display ?? file.absolute, node: file.node ?? null }))
      all.push({ ...item, files: located, anchored: anchored || located.length > 0, partialMessage })
    }
    const at = (absolute, display = null, node = null) => (absolute ? { absolute, display, node, group: node ?? display ?? absolute } : null)
    // A non-Markdown record is described by its sidecar (<file>.kg.json), so a
    // finding about the record is also about the sidecar that may have caused it.
    const withSidecar = (file) => (file && !/\.md$/i.test(file.absolute) && !/\.kg\.json$/i.test(file.absolute)
      ? [file, { ...file, absolute: `${file.absolute}.kg.json`, display: file.display ? `${file.display}.kg.json` : null }]
      : [file])
    const graph = buildGraph(project)
    const nodePath = new Map(graph.nodes.map((node) => [node.id, repoByName.get(node.repo) ? path.join(repoByName.get(node.repo).path, node.path) : null]))
    for (const message of graph.errors) {
      const named = graphErrorPaths(message, repoByName)
      const anchored = /^duplicate kg\.id /.test(message) || /^[^/:\s]+\/[^:]+:/.test(message)
      const duplicateId = /^duplicate kg\.id "(.*?)" in /.exec(message)?.[1]
      add({ severity: 'error', code: 'graph-invalid', message, path: named[0]?.display ?? null }, named.map((file) => ({ ...file, group: file.display })).flatMap(withSidecar), {
        anchored,
        partialMessage: duplicateId === undefined ? null : (touched) => `duplicate kg.id "${duplicateId}" in ${touched[0].display.replace(/\.kg\.json$/, '')} and in another record outside the changed set`,
      })
    }
    result.checks.graph = 'ran'
    if (!graph.errors.length) {
      // One finding, however many records it spans; shown if any of them changed.
      for (const finding of inspectGraphStructure(graph)) {
        add({ severity: 'warning', code: finding.code, message: finding.message, node: finding.nodes[0] ?? null, path: null }, finding.nodes.flatMap((id) => withSidecar(at(nodePath.get(id), null, id))), {
          anchored: true,
          partialMessage: (touched) => {
            const ids = [...new Set(touched.map((file) => file.node))].sort()
            return `${finding.code}: declared ${finding.predicate} relations involve ${finding.nodes.length} records, including ${ids.join(', ')}; the others are outside the changed set`
          },
        })
      }
      result.checks.structure = 'ran'
    } else result.checks.structure = 'skipped-graph-invalid'

    const constraints = knowledgeConstraintFindings(project)
    result.checks.constraints = constraints.length || present(path.join(project.configDir, DEFAULT_CONSTRAINTS_FILE)) ? 'ran' : 'not-configured'
    for (const finding of constraints) {
      const files = RULE_PAIR_CODES.has(finding.code) ? [DEFAULT_CONSTRAINTS_FILE, DEFAULT_PLAN_FILE] : finding.path ? [finding.path] : []
      const located = finding.node ? withSidecar(at(nodePath.get(finding.node))) : files.map((file) => at(path.join(project.configDir, file), finding.path ?? file))
      add({ severity: finding.severity, code: finding.code, message: finding.message, node: finding.node ?? null, path: finding.path ?? null }, located, { anchored: Boolean(finding.node || files.length) })
    }

    const loaded = loadBoundaryPolicy(project)
    if (loaded.ok) {
      const report = checkBoundaryPolicy({ project, policy: loaded.policy, workingTree: true, allowNetworkActorResolution: false, actor: firstString(args.actor) })
      for (const finding of report.findings) {
        if (COMMIT_GATE_CODES.has(finding.code)) {
          result.omitted.deferredToCommitGate += 1
          continue
        }
        if (finding.code === 'knowledge-graph-invalid') continue // already reported above
        const repo = finding.repo ? repoByName.get(finding.repo) : null
        const absolute = repo && finding.path ? path.join(repo.path, finding.path) : null
        add({ severity: finding.severity === 'error' ? 'error' : 'warning', code: finding.code, message: finding.message, node: finding.node ?? null, path: finding.path ? `${finding.repo ?? ''}/${finding.path}` : null }, withSidecar(at(absolute, finding.path ? `${finding.repo ?? ''}/${finding.path}` : null)), { anchored: Boolean(finding.path || finding.node) })
      }
      result.checks.boundary = 'ran'
    } else if (present(loaded.policyPath)) {
      // Present but unreadable is not "not configured": the edit may have broken
      // it. Always shown, because it switches off the whole boundary check.
      result.checks.boundary = 'invalid'
      add({ severity: 'error', code: 'boundary-policy-invalid', message: 'the boundary policy could not be read; the boundary check did not run', path: path.relative(project.configDir, loaded.policyPath).split(path.sep).join('/') })
    } else result.checks.boundary = 'not-configured'

    // Every error counts toward the verdict, wherever it is: a clean committed
    // tree has none, so an error elsewhere was most likely caused by this edit.
    // Only findings about the changed set are shown; the rest are counted.
    const omittedCodes = new Set()
    for (const item of all) {
      if (item.severity === 'error') result.counts.errors += 1
      else if (item.severity === 'warning') result.counts.warnings += 1
      const touchedFiles = item.files.filter((file) => changed.has(file.absolute))
      const touched = touchedFiles[0]
      if (!item.anchored || touched) {
        const groups = new Set(item.files.map((file) => file.group))
        const touchedGroups = new Set(touchedFiles.map((file) => file.group))
        const partial = touched && item.partialMessage && touchedGroups.size < groups.size
        const message = partial ? item.partialMessage(touchedFiles) : item.message
        const node = partial ? touchedFiles.find((file) => file.node)?.node ?? null : item.node ?? null
        result.findings.push({ severity: item.severity, code: item.code, path: touched?.display ?? item.path ?? null, node, message: message == null ? null : redact(message) })
      } else if (item.severity === 'error' || item.severity === 'warning') {
        result.omitted.outsideChangedSet += 1
        omittedCodes.add(item.code)
      }
    }
    result.omitted.codes = [...omittedCodes].sort()
    result.findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || String(a.code).localeCompare(String(b.code)) || String(a.path).localeCompare(String(b.path)))
    result.verdict = result.counts.errors || result.counts.warnings ? 'findings' : 'ok'
    emit(result, json)
  } catch (error) {
    emit({ ...base, refusal: error instanceof Refusal ? error.message : 'the check could not run' }, json)
  }
}

run(process.argv.slice(2))
