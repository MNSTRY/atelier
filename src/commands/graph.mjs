#!/usr/bin/env node
import fs from 'node:fs'
import { buildCanonicalGraph, runGraphCommand } from '../graph/graph.mjs'
import { projectGraphArtifact, strictLinkErrorsFromResult, validateGraphFlags } from '../graph/cli-helpers.mjs'
import { inspectGraphStructure } from '../graph/structure.mjs'
import { knowledgeConstraintFindings } from '../knowledge/constraints.mjs'
import { commandProject } from '../project/config.mjs'

// Structural findings are printed beside the graph. They never enter the
// artifact and never change the exit code; runGraphCommand owns both. They are
// read from the artifact runGraphCommand just wrote or confirmed current (it
// exits on an error or a stale artifact), so the graph is not built again.
function printStructureWarnings(argv) {
  let graph
  try {
    graph = JSON.parse(fs.readFileSync(commandProject({ argv }).graphPath, 'utf8'))
  } catch {
    return
  }
  if (graph.errors?.length) return
  for (const finding of inspectGraphStructure(graph)) console.warn(`warning: ${finding.message}`)
}

// --validate (RFC-0001 phase 3): build in memory and write nothing. Unlike
// --check it does not compare against the committed artifact, so a valid edit
// that has not been rebuilt yet passes. Exit 1 only on errors.
function validate(argv) {
  const flagError = validateGraphFlags(argv, { allowValidate: true })
  if (flagError) {
    console.error(flagError)
    process.exitCode = 2
    return
  }
  const strictLinks = argv.includes('--strict-links')
  const project = commandProject({ argv: argv.filter((arg) => arg !== '--validate' && arg !== '--strict-links') })
  const canonical = buildCanonicalGraph(project)
  const graph = projectGraphArtifact(project, canonical)
  const strictLinkErrors = strictLinkErrorsFromResult(canonical)
  let errors = graph.errors.length
  for (const message of graph.errors) console.error(message)
  if (strictLinks && strictLinkErrors.length) {
    errors += strictLinkErrors.length
    for (const message of strictLinkErrors) console.error(message)
  }
  if (!graph.errors.length) {
    for (const finding of inspectGraphStructure(graph)) console.warn(`warning: ${finding.message}`)
    for (const finding of knowledgeConstraintFindings(project)) {
      if (finding.severity === 'error') {
        errors += 1
        console.error(`${finding.code}: ${finding.message}`)
      } else console.warn(`warning: ${finding.message}`)
    }
  }
  console.log(`knowledge graph: ${graph.counts.nodes} nodes · ${graph.counts.edges} edges · ${errors} errors (validated, not written)`)
  process.exitCode = errors ? 1 : 0
}

const argv = process.argv.slice(2)
if (argv.includes('--validate')) {
  if (argv.includes('--check')) {
    console.error('graph: use --check or --validate, not both')
    process.exitCode = 2
  } else validate(argv)
} else {
  runGraphCommand(argv)
  printStructureWarnings(argv)
}
