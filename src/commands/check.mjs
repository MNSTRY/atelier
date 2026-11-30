#!/usr/bin/env node
// atelier check --changed (RFC-0001 phase 3): one harness-neutral edit-time
// check. Any caller can run it after files change. It never writes source or
// artifacts and never uses the network. It reports; the git hooks and CI stay
// the enforcement authority. Output is atelier-check-result@v1.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildGraph } from '../graph/graph.mjs'
import { inspectGraphStructure } from '../graph/structure.mjs'
import { checkBoundaryPolicy, loadBoundaryPolicy } from '../boundary/policy.mjs'
import { knowledgeConstraintFindings } from '../knowledge/constraints.mjs'
import { commandProject, firstString, parseArgs } from '../project/config.mjs'
import { sanitizedGitEnvironment } from '../runtime/git-adapter.mjs'

export const CHECK_RESULT_SCHEMA = 'atelier-check-result@v1'
const MAX_INPUT_BYTES = 1024 * 1024
const MAX_PATHS = 10000
const AUTHORITY = 'Feedback after a write. It cannot undo one. The git hooks and CI remain the enforcement authority.'
// Attribution is a commit-time question; offline edit-time checks cannot settle it.
const COMMIT_GATE_CODES = new Set(['actor-resolution-refused', 'private-domain-actor-unverified', 'private-domain-actor-mismatch', 'private-domain-delegated-operator'])

class Refusal extends Error {}

function emit(result, json) {
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  else {
    console.log(`[check] ${result.verdict} · ${result.counts.errors} errors · ${result.counts.warnings} warnings · ${result.changed.count} changed`)
    for (const item of result.findings) console.log(`${item.severity} ${item.code}${item.path ? ` ${item.path}` : ''}${item.message ? `: ${item.message}` : ''}`)
    if (result.omitted.outsideChangedSet) console.log(`${result.omitted.outsideChangedSet} finding(s) about files outside the changed set are counted, not shown`)
    if (result.refusal) console.log(`refused: ${result.refusal}`)
  }
  process.exitCode = result.verdict === 'refused' ? 2 : result.verdict === 'findings' && result.counts.errors ? 1 : 0
}

function readInput(args) {
  if (args['paths-from'] !== undefined && args.stdin) throw new Refusal('use --paths-from FILE or --stdin, not both')
  let text = null
  if (args.stdin) {
    const chunks = []
    let size = 0
    const fd = 0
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
    text = Buffer.concat(chunks).toString('utf8')
  } else if (args['paths-from'] !== undefined) {
    if (typeof args['paths-from'] !== 'string' || !args['paths-from']) throw new Refusal('--paths-from needs a file name')
    const stat = fs.statSync(args['paths-from'])
    if (stat.size > MAX_INPUT_BYTES) throw new Refusal(`changed paths exceed ${MAX_INPUT_BYTES} bytes`)
    text = fs.readFileSync(args['paths-from'], 'utf8')
  }
  if (text === null) return null
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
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
    const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', env: sanitizedGitEnvironment() })
    if (top.status !== 0) continue
    const topLevel = top.stdout.replace(/\r?\n$/, '')
    const status = spawnSync('git', ['-C', root, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', '.'], { encoding: 'utf8', env: sanitizedGitEnvironment(), maxBuffer: 64 * 1024 * 1024 })
    if (status.status !== 0) throw new Refusal('a working tree could not be read')
    for (const entry of status.stdout.split('\0').filter(Boolean)) changed.add(canonical(path.join(topLevel, entry.slice(3))))
  }
  return changed
}

function run(argv) {
  const args = parseArgs(argv)
  const json = Boolean(args.json)
  const allowed = new Set(['_', 'changed', 'paths-from', 'stdin', 'json', 'project', 'project-config', 'repo-path', 'actor'])
  const base = { schema: CHECK_RESULT_SCHEMA, verdict: 'refused', changed: { source: null, count: 0 }, checks: {}, findings: [],
    counts: { errors: 0, warnings: 0 }, omitted: { outsideChangedSet: 0, deferredToCommitGate: 0 }, authority: AUTHORITY }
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
        const file = canonical(path.resolve(process.cwd(), line))
        if (!roots.some((root) => inside(canonical(root), file))) throw new Refusal('a changed path is outside the project')
        changed.add(file)
      }
    } else changed = changedFromWorkingTree([...new Set(roots)])
    const result = { ...base, changed: { source: input ? 'input' : 'working-tree', count: changed.size } }

    const repoByName = new Map(repos.map((repo) => [repo.name, repo]))
    const all = []
    const add = (item, absolute) => all.push({ ...item, absolute: absolute ? canonical(absolute) : null })
    const graph = buildGraph(project)
    const nodePath = new Map(graph.nodes.map((node) => [node.id, repoByName.get(node.repo) ? path.join(repoByName.get(node.repo).path, node.path) : null]))
    for (const message of graph.errors) {
      const match = /^([^/:]+)\/([^:]+):/.exec(message)
      const absolute = match && repoByName.get(match[1]) ? path.join(repoByName.get(match[1]).path, match[2]) : null
      add({ severity: 'error', code: 'graph-invalid', message, path: match ? `${match[1]}/${match[2]}` : null }, absolute)
    }
    result.checks.graph = 'ran'
    if (!graph.errors.length) {
      for (const finding of inspectGraphStructure(graph)) {
        for (const id of finding.nodes) add({ severity: 'warning', code: finding.code, message: finding.message, node: id, path: null }, nodePath.get(id) ?? null)
      }
      result.checks.structure = 'ran'
    } else result.checks.structure = 'skipped-graph-invalid'

    const constraints = knowledgeConstraintFindings(project)
    result.checks.constraints = constraints.length || fs.existsSync(path.join(project.configDir, 'knowledge-constraints.json')) ? 'ran' : 'not-configured'
    for (const finding of constraints) {
      const absolute = finding.node ? nodePath.get(finding.node) ?? null : finding.path ? path.join(project.configDir, finding.path) : null
      add({ severity: finding.severity, code: finding.code, message: finding.message, node: finding.node ?? null, path: finding.path ?? null }, absolute)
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
        add({ severity: finding.severity === 'error' ? 'error' : 'warning', code: finding.code, message: finding.message, node: finding.node ?? null, path: finding.path ? `${finding.repo ?? ''}/${finding.path}` : null }, absolute)
      }
      result.checks.boundary = 'ran'
    } else result.checks.boundary = 'not-configured'

    // Every error counts toward the verdict, wherever it is: a clean committed
    // tree has none, so an error elsewhere was most likely caused by this edit.
    // Only findings about the changed set are shown; the rest are counted.
    for (const item of all) {
      if (item.severity === 'error') result.counts.errors += 1
      else if (item.severity === 'warning') result.counts.warnings += 1
      if (item.absolute && changed.has(item.absolute)) {
        const { absolute, ...shown } = item
        result.findings.push({ severity: shown.severity, code: shown.code, path: shown.path ?? null, node: shown.node ?? null, message: shown.message ?? null })
      } else if (item.severity === 'error' || item.severity === 'warning') result.omitted.outsideChangedSet += 1
    }
    result.findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || String(a.code).localeCompare(String(b.code)) || String(a.path).localeCompare(String(b.path)))
    result.verdict = result.counts.errors || result.counts.warnings ? 'findings' : 'ok'
    emit(result, json)
  } catch (error) {
    emit({ ...base, refusal: error instanceof Refusal ? error.message : 'the check could not run' }, json)
  }
}

run(process.argv.slice(2))
