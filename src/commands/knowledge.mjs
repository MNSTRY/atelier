#!/usr/bin/env node
import { commandProject, parseArgs } from '../project/config.mjs'
import { buildCanonicalGraph, createGraphFileCache } from '../graph/graph.mjs'
import { inspectKnowledgePlan } from '../knowledge/plan.mjs'
import {
  DEFAULT_CONSTRAINTS_FILE,
  inspectKnowledgeConstraints,
  readKnowledgeConstraints,
  unreadableConstraintsReport,
} from '../knowledge/constraints.mjs'
import {
  createKnowledgeContext,
  encodeKnowledgeOutput,
  evaluateKnowledgeQuestions,
} from '../knowledge/context.mjs'
import {
  knowledgeDashboard,
  loadKnowledgeWorkspace,
  readKnowledgePlan,
} from '../knowledge/workspace.mjs'
import { createKnowledgeSessions } from '../knowledge/sessions.mjs'
import { runKnowledgeSemantic } from './knowledge-semantic.mjs'

// semantic reports its own typed failures and leaves untyped ones to the
// command executor, so it runs outside this command's message-only catch.
if (process.argv[2] === 'semantic') await runKnowledgeSemantic(process.argv.slice(3))
else try {
  const argv = process.argv.slice(2)
  const args = parseArgs(argv)
  const command = args._[0]
  if (
    !['check', 'context', 'evaluate', 'dashboard', 'session'].includes(
      command
    ) ||
    args._.length !== (command === 'session' ? 2 : 1)
  )
    throw new Error(
      'use knowledge check, context, evaluate, dashboard, session, or semantic; see knowledge --help'
    )
  const allowed = new Set([
    '_',
    'project',
    'project-config',
    'repo-path',
    'plan',
    ...(command === 'context' ? ['question', 'mode', 'max-bytes', 'origins'] : []),
    ...(command === 'check' ? ['constraints'] : []),
  ])
  if (Object.keys(args).some((key) => !allowed.has(key)))
    throw new Error('unknown knowledge option; see knowledge --help')
  const project = commandProject({ argv })
  if (command === 'session') {
    const operation = args._[1]
    if (!['start', 'read', 'event', 'recover', 'list'].includes(operation))
      throw new Error('unknown knowledge session operation')
    const sessions = createKnowledgeSessions(project, args.plan)
    let result
    if (operation === 'list') result = { ok: true, ...sessions.list() }
    else {
      const chunks = []
      let count = 0
      for await (const chunk of process.stdin) {
        count += chunk.length
        if (count > 1024 * 1024) throw new Error('request exceeds byte ceiling')
        chunks.push(chunk)
      }
      const input = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
      )
      if (operation === 'read') {
        if (!input || Object.keys(input).join(',') !== 'sessionId')
          throw new Error('read requires only sessionId')
        result = sessions.read(input.sessionId)
      } else result = sessions[operation](input)
    }
    process.stdout.write(encodeKnowledgeOutput(result))
  } else if (command === 'dashboard') {
    process.stdout.write(
      encodeKnowledgeOutput(
        knowledgeDashboard(loadKnowledgeWorkspace(project, args.plan))
      )
    )
  } else {
    const { plan, sha256, bindingSha256 } = readKnowledgePlan(project, args.plan)
    const cache = createGraphFileCache()
    const graph = buildCanonicalGraph(project, { fileCache: cache })
    if (command === 'check') {
      const result = inspectKnowledgePlan(plan, graph)
      // Opt-in (RFC-0001 phase 2): a workspace without a constraints document
      // gets byte-identical output. The key appears only when one is bound.
      if (
        args.constraints !== undefined &&
        (typeof args.constraints !== 'string' || !args.constraints)
      )
        throw new Error('--constraints needs a file name')
      // A document that exists but cannot be read or parsed is reported as
      // invalid beside the plan result; only a missing explicit file is an
      // argument error.
      let bound
      let unreadable = null
      try {
        bound = readKnowledgeConstraints(project, args.constraints ?? null)
      } catch (error) {
        if (args.constraints !== undefined && error?.code === 'ENOENT') throw error
        // A file-system error message carries the absolute path; report its code.
        unreadable = `${args.constraints ?? DEFAULT_CONSTRAINTS_FILE}: ${error?.code ? `cannot be read (${error.code})` : error.message}`
      }
      if (bound || unreadable) {
        console.error(
          'notice: knowledge constraints are experimental (atelier-knowledge-constraints@v1)'
        )
        result.constraints = unreadable
          ? { sha256: null, ...unreadableConstraintsReport(unreadable) }
          : {
              sha256: bound.sha256,
              ...inspectKnowledgeConstraints({
                plan,
                planSha256: bindingSha256,
                constraints: bound.constraints,
                graph,
              }),
            }
        // The top-level ok agrees with the exit code once constraints are bound.
        result.ok = result.ok && result.constraints.ok
      }
      process.stdout.write(encodeKnowledgeOutput(result))
      if (!result.ok) process.exitCode = 1
    } else {
      if (!graph.ok)
        throw new Error(
          'canonical graph is invalid; run atelier graph to inspect diagnostics'
        )
      const result =
        command === 'evaluate'
          ? evaluateKnowledgeQuestions({ project, plan, sha256, graph, cache })
          : createKnowledgeContext({
              project,
              plan,
              sha256,
              graph,
              cache,
              question: args.question,
              mode: args.mode || 'graph',
              maxBytes:
                args['max-bytes'] === undefined
                  ? plan.budget.maxContextBytes
                  : Number(args['max-bytes']),
              ...(args.origins !== undefined
                ? {
                    origins: (() => {
                      if (typeof args.origins !== 'string' || !args.origins.trim()) {
                        throw new Error('origins must be a comma-separated list of valid source origins')
                      }
                      const parts = args.origins.split(',').map((entry) => entry.trim())
                      if (parts.some((entry) => !entry)) {
                        throw new Error('origins must not contain empty entries')
                      }
                      return parts
                    })(),
                  }
                : {}),
            })
      // A bound constraints document labels this output and never blocks it
      // (RFC-0001 decision 2). The label goes to stderr: the context packet
      // measures its own bytes and is pinned by Knowledge Health.
      try {
        const bound = readKnowledgeConstraints(project)
        if (bound) {
          const report = inspectKnowledgeConstraints({
            plan,
            planSha256: bindingSha256,
            constraints: bound.constraints,
            graph,
          })
          if (!report.ok)
            console.error(
              `notice: knowledge constraints ${report.status}${report.violations.length ? ` (${report.violations.length} violation(s))` : ''}; run atelier knowledge check`
            )
        }
      } catch (error) {
        console.error(
          `notice: knowledge constraints could not be read: ${error?.code ? `(${error.code})` : error.message}`
        )
      }
      process.stdout.write(encodeKnowledgeOutput(result))
      if (
        command === 'evaluate' &&
        result.cases.some(
          (c) =>
            !c.runs.graph.expectedEvidencePresent || c.runs.graph.stale.length
        )
      )
        process.exitCode = 1
    }
  }
} catch (error) {
  console.error(`knowledge: ${error.message}`)
  process.exitCode = 1
}
