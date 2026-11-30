// Opt-in knowledge constraints (RFC-0001, phase 2). Experimental.
//
// A constraints document is bound to one exact knowledge plan and states rules
// over declared edges and concept tags. Concept tags are aboutness: a tag says
// what a record is about, not what kind of thing it is. Nothing here infers,
// merges or writes. A workspace without a constraints document is unaffected.
import fs from 'node:fs'
import path from 'node:path'
import { validateJsonSchema } from '../export/atelier-export-contract.mjs'
import { execFileSync } from 'node:child_process'
import { buildCanonicalGraph } from '../graph/graph.mjs'
import { openRegularFileNoFollow } from '../project/private-state.mjs'
import { digest, validateKnowledgePlan } from './plan.mjs'
import { readKnowledgePlan } from './workspace.mjs'

export const KNOWLEDGE_CONSTRAINTS_SCHEMA = 'atelier-knowledge-constraints@v1'
export const DEFAULT_CONSTRAINTS_FILE = 'knowledge-constraints.json'
export const CONSTRAINT_VIOLATION_CODES = Object.freeze([
  'exclusive-tags',
  'external-target',
  'limit-exceeded',
  'required-missing',
  'unmapped-edge',
  'untagged-endpoint',
])
const MAX_BYTES = 65536
const ASSURANCE = 'Experimental. Declared edges and concept tags only; a satisfied constraint does not establish meaning, truth or permission.'

const schema = JSON.parse(fs.readFileSync(new URL('../../contracts/atelier-knowledge-constraints.v1.schema.json', import.meta.url), 'utf8'))
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** Structural and referential validation against the bound plan. Returns error strings. */
export function validateKnowledgeConstraints(constraints, plan) {
  const errors = validateJsonSchema(schema, constraints)
  if (errors.length) return errors
  const planErrors = validateKnowledgePlan(plan)
  if (planErrors.length) return planErrors.map((error) => `bound plan is invalid: ${error}`)
  const unique = (values, label) => {
    if (new Set(values).size !== values.length) errors.push(`duplicate ${label}`)
  }
  const concepts = new Set(plan.concepts.map((concept) => concept.id))
  const relations = new Map(plan.relations.map((relation) => [relation.id, relation]))
  const predicates = constraints.predicates ?? []
  unique(predicates.map((entry) => entry.predicate), 'closed predicate')
  for (const entry of predicates) {
    if (!plan.relations.some((relation) => relation.predicate === entry.predicate)) {
      errors.push(`closed predicate ${entry.predicate} has no mapping in the plan; every tagged edge would be refused`)
    }
  }
  const rules = [...(constraints.required ?? []), ...(constraints.limits ?? []), ...(constraints.exclusive ?? [])]
  unique(rules.map((rule) => rule.id), 'constraint id')
  for (const rule of [...(constraints.required ?? []), ...(constraints.limits ?? [])]) {
    if (!relations.has(rule.relation)) errors.push(`constraint ${rule.id} references an unknown relation`)
  }
  for (const rule of constraints.exclusive ?? []) {
    if (rule.concepts.some((id) => !concepts.has(id))) errors.push(`constraint ${rule.id} references an unknown concept`)
  }
  return errors
}

/**
 * Read a constraints document beside the project config.
 *
 * Returns null when no file exists at the default name: the workspace has not
 * opted in. A name passed explicitly must exist. Symlinks are not followed.
 */
export function readKnowledgeConstraints(project, name = null) {
  const file = path.resolve(project.configDir, name ?? DEFAULT_CONSTRAINTS_FILE)
  if (name === null) {
    // lstat, not exists: a dangling symlink must refuse, not look like "not opted in".
    try {
      fs.lstatSync(file)
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
  }
  const fd = openRegularFileNoFollow(file)
  try {
    if (fs.fstatSync(fd).size > MAX_BYTES) throw new Error(`knowledge constraints exceed ${MAX_BYTES} bytes`)
    const buffer = Buffer.alloc(MAX_BYTES + 1)
    let count = 0
    while (count < buffer.length) {
      const read = fs.readSync(fd, buffer, count, buffer.length - count, null)
      if (!read) break
      count += read
    }
    if (count > MAX_BYTES) throw new Error(`knowledge constraints exceed ${MAX_BYTES} bytes`)
    const bytes = buffer.subarray(0, count)
    const constraints = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return { file, constraints, sha256: digest(bytes) }
  } finally {
    fs.closeSync(fd)
  }
}

function result(status, extra = {}) {
  return { ok: status === 'satisfied', status, errors: [], violations: [], ...extra, assurance: ASSURANCE }
}

/**
 * Evaluate constraints against a canonical graph. Pure: reads its arguments
 * and returns a report. `planSha256` is the digest of the plan's raw bytes.
 *
 * status: 'invalid' (document or references malformed), 'stale' (bound to a
 * different plan), 'unevaluated' (the graph itself has errors), 'violated',
 * or 'satisfied'. Only 'satisfied' is ok.
 */
export function inspectKnowledgeConstraints({ plan, planSha256, constraints, graph }) {
  const errors = validateKnowledgeConstraints(constraints, plan)
  if (errors.length) return result('invalid', { errors })
  if (constraints.plan.sha256 !== planSha256) {
    return result('stale', { errors: ['constraints are bound to a different knowledge plan; review them against the current plan and re-bind plan.sha256'] })
  }
  if (graph.errors?.length) return result('unevaluated', { errors: ['canonical graph is invalid; constraints were not evaluated'] })

  const statuses = new Set(constraints.scope.statuses)
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const inScope = (node) => statuses.has(node.status)
  const tagToConcept = new Map(plan.concepts.map((concept) => [concept.tag, concept.id]))
  const conceptsOf = new Map()
  for (const node of graph.nodes) {
    conceptsOf.set(node.id, new Set((node.tags ?? []).map((tag) => tagToConcept.get(tag)).filter(Boolean)))
  }
  const relations = new Map(plan.relations.map((relation) => [relation.id, relation]))
  const edges = []
  const seenEdges = new Set()
  for (const edge of graph.edges) {
    if (!edge.declared) continue
    const key = `${edge.type}\u0000${edge.source}\u0000${edge.target}`
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    edges.push(edge)
  }
  const counts = {
    recordsInScope: graph.nodes.filter(inScope).length,
    recordsOutOfScope: graph.nodes.filter((node) => !inScope(node)).length,
    edgesEvaluated: 0,
    edgesOutOfScope: 0,
    edgesUnevaluatedExternal: 0,
    edgesUntaggedAllowed: 0,
  }
  const violations = []

  for (const entry of constraints.predicates ?? []) {
    const mappings = plan.relations.filter((relation) => relation.predicate === entry.predicate)
    for (const edge of edges) {
      if (edge.type !== entry.predicate) continue
      const source = nodes.get(edge.source)
      if (!source || !inScope(source)) {
        counts.edgesOutOfScope += 1
        continue
      }
      const target = nodes.get(edge.target)
      if (!target) {
        if (entry.external === 'refuse') {
          violations.push({ code: 'external-target', predicate: entry.predicate, record: edge.source, target: edge.target,
            message: `${edge.source}: ${entry.predicate} target ${edge.target} has no local record and the predicate refuses external targets` })
        } else counts.edgesUnevaluatedExternal += 1
        continue
      }
      if (!inScope(target)) {
        counts.edgesOutOfScope += 1
        continue
      }
      const from = conceptsOf.get(source.id)
      const to = conceptsOf.get(target.id)
      if (!from.size || !to.size) {
        if (entry.untagged === 'refuse') {
          const which = !from.size ? edge.source : edge.target
          violations.push({ code: 'untagged-endpoint', predicate: entry.predicate, record: edge.source, target: edge.target,
            message: `${edge.source}: ${entry.predicate} edge to ${edge.target} cannot be checked because ${which} carries no concept tag from the plan` })
        } else counts.edgesUntaggedAllowed += 1
        continue
      }
      counts.edgesEvaluated += 1
      if (!mappings.some((mapping) => from.has(mapping.from) && to.has(mapping.to))) {
        violations.push({ code: 'unmapped-edge', predicate: entry.predicate, record: edge.source, target: edge.target,
          message: `${edge.source}: ${entry.predicate} edge to ${edge.target} matches no mapping the plan declares for ${entry.predicate}` })
      }
    }
  }

  // Distinct in-scope partners per record for one mapping, at one end.
  const partners = (relation, end) => {
    const own = end === 'from' ? relation.from : relation.to
    const other = end === 'from' ? relation.to : relation.from
    const found = new Map()
    for (const node of graph.nodes) {
      if (inScope(node) && conceptsOf.get(node.id).has(own)) found.set(node.id, new Set())
    }
    for (const edge of edges) {
      if (edge.type !== relation.predicate) continue
      const self = end === 'from' ? edge.source : edge.target
      const partner = nodes.get(end === 'from' ? edge.target : edge.source)
      if (!found.has(self) || !partner || partner.id === self || !inScope(partner) || !conceptsOf.get(partner.id).has(other)) continue
      found.get(self).add(partner.id)
    }
    return found
  }
  for (const rule of constraints.required ?? []) {
    const relation = relations.get(rule.relation)
    for (const [record, found] of partners(relation, rule.end)) {
      if (found.size < rule.min) {
        violations.push({ code: 'required-missing', id: rule.id, predicate: relation.predicate, record,
          message: `${record}: constraint ${rule.id} needs at least ${rule.min} ${relation.predicate} edge(s) for relation ${relation.id}; found ${found.size}` })
      }
    }
  }
  for (const rule of constraints.limits ?? []) {
    const relation = relations.get(rule.relation)
    for (const [record, found] of partners(relation, rule.end)) {
      if (found.size > rule.max) {
        violations.push({ code: 'limit-exceeded', id: rule.id, predicate: relation.predicate, record,
          message: `${record}: constraint ${rule.id} allows at most ${rule.max} ${relation.predicate} edge(s) for relation ${relation.id}; found ${found.size}` })
      }
    }
  }
  for (const rule of constraints.exclusive ?? []) {
    const listed = new Set(rule.concepts)
    for (const node of graph.nodes) {
      if (!inScope(node)) continue
      const carried = [...conceptsOf.get(node.id)].filter((id) => listed.has(id)).sort(compare)
      if (carried.length > 1) {
        violations.push({ code: 'exclusive-tags', id: rule.id, record: node.id,
          message: `${node.id}: constraint ${rule.id} does not allow one record to carry the tags for ${carried.join(' and ')}` })
      }
    }
  }

  violations.sort((a, b) => compare(a.code, b.code) || compare(a.id ?? '', b.id ?? '') || compare(a.predicate ?? '', b.predicate ?? '')
    || compare(a.record, b.record) || compare(a.target ?? '', b.target ?? ''))
  return result(violations.length ? 'violated' : 'satisfied', { violations, counts })
}

export const DEFAULT_PLAN_FILE = 'knowledge-plan.json'
const RULE_FILES = [DEFAULT_CONSTRAINTS_FILE, DEFAULT_PLAN_FILE]

// Staged changes to the rule files themselves, read from the git index of the
// repository holding the project config. Returns [] outside a work tree.
function stagedRuleChanges(project, gitExecutable) {
  let out
  try {
    out = execFileSync(gitExecutable, ['-C', project.configDir, 'diff', '--cached', '--name-status', '--no-renames', '-z', '--relative', '--', ...RULE_FILES], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return []
  }
  const parts = out.split('\0').filter(Boolean)
  const changes = []
  for (let i = 0; i + 1 < parts.length; i += 2) changes.push({ status: parts[i], file: parts[i + 1] })
  return changes
}

/**
 * Findings for a boundary or CI gate, in the boundary finding shape.
 *
 * Opt-in: with no constraints document beside the project config, the result
 * is [] (apart from a staged deletion of one, which is reported). A violated,
 * stale or invalid document, or one with no readable plan, is an error. A
 * graph error is left to the gate's own graph checks. With `staged`, a staged
 * change to the constraints document or the plan is a warning, so a change
 * that clears a violation by editing the rule is visible to the reviewer.
 */
export function knowledgeConstraintFindings(project, { staged = false, gitExecutable = 'git' } = {}) {
  const changes = staged ? stagedRuleChanges(project, gitExecutable) : []
  let bound
  let readError = null
  try {
    bound = readKnowledgeConstraints(project)
  } catch (error) {
    readError = error
  }
  const touchesConstraints = changes.some((change) => change.file === DEFAULT_CONSTRAINTS_FILE)
  // A workspace that has not opted in, and is not removing its constraints,
  // gets nothing: editing an ordinary knowledge plan is not news here.
  if (!bound && !readError && !touchesConstraints) return []
  const findings = changes.map((change) => {
    const removed = change.status === 'D' && change.file === DEFAULT_CONSTRAINTS_FILE
    return {
      severity: 'warning',
      code: removed ? 'knowledge-constraints-removed' : 'knowledge-rules-changed',
      path: change.file,
      message: removed
        ? `${change.file}: knowledge constraints are deleted in this change; their rules no longer apply`
        : `${change.file}: knowledge rules change in this change; review the rule edit together with any violation it clears`,
    }
  })
  if (readError) {
    findings.push({ severity: 'error', code: 'knowledge-constraints-invalid', path: DEFAULT_CONSTRAINTS_FILE, message: `${DEFAULT_CONSTRAINTS_FILE}: ${readError.message}` })
    return findings
  }
  if (!bound) return findings
  let source
  try {
    source = readKnowledgePlan(project, DEFAULT_PLAN_FILE)
  } catch (error) {
    findings.push({ severity: 'error', code: 'knowledge-constraints-unbound', path: DEFAULT_PLAN_FILE, message: `${DEFAULT_CONSTRAINTS_FILE} needs a readable ${DEFAULT_PLAN_FILE}: ${error.message}` })
    return findings
  }
  const graph = buildCanonicalGraph(project)
  const report = inspectKnowledgeConstraints({ plan: source.plan, planSha256: source.sha256, constraints: bound.constraints, graph })
  if (report.status === 'unevaluated' || report.ok) return findings
  if (report.status !== 'violated') {
    for (const message of report.errors) findings.push({ severity: 'error', code: `knowledge-constraints-${report.status}`, path: DEFAULT_CONSTRAINTS_FILE, message: `${DEFAULT_CONSTRAINTS_FILE}: ${message}` })
    return findings
  }
  for (const violation of report.violations) {
    findings.push({ severity: 'error', code: `knowledge-constraint-${violation.code}`, node: violation.record, message: violation.message, details: { constraint: violation.id ?? null, predicate: violation.predicate ?? null, target: violation.target ?? null } })
  }
  return findings
}

