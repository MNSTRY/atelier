#!/usr/bin/env node
import { buildGraph, runGraphCommand } from '../graph/graph.mjs'
import { inspectGraphStructure } from '../graph/structure.mjs'
import { commandProject } from '../project/config.mjs'

// Structural findings are printed beside the graph. They never enter the
// artifact and never change the exit code; runGraphCommand owns both.
function printStructureWarnings(argv) {
  let graph
  try {
    graph = buildGraph(commandProject({ argv }))
  } catch {
    return // runGraphCommand reports the same failure in its own words.
  }
  if (graph.errors.length) return
  for (const finding of inspectGraphStructure(graph)) console.warn(`warning: ${finding.message}`)
}

const argv = process.argv.slice(2)
printStructureWarnings(argv)
runGraphCommand(argv)
