import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Shared contract corpus: one entry per validated document shape, consumed by
// test/contract-registry.test.mjs (fixture wiring for otherwise-unreferenced
// contracts) and scripts/check-contract-compat.mjs (epoch compatibility gate).
//
// Entry shape:
// - name           stable entry id (unique)
// - contractFile   repo-relative contract path
// - docPointer     optional JSON pointer fragment ('#/$defs/...') when the
//                  validated document shape is a subschema rather than the root
// - fixtureRoot    repo-relative directory containing valid/ and invalid/ subdirs
// - validFiles     explicit repo-relative valid documents (used instead of
//                  fixtureRoot when fixtures live in place next to other assets)
// - invalidFiles   explicit repo-relative invalid documents
// - registry       true when test/contract-registry.test.mjs owns positive and
//                  negative coverage for the entry (contracts with no dedicated
//                  test file); entries covered by an existing dedicated test
//                  carry registry: false and exist for the compat gate
// - loadGeneratedDocs  optional async loader returning generated documents that
//                  must also satisfy the contract (generated docs drift first)
//
// The semantic profile (contracts/mnstry-atelier-semantic-profile.v1.json) is a
// document, not a schema, and is deliberately absent.

export const CONTRACT_CORPUS = [
  { name: 'atelier-graphmark', contractFile: 'contracts/atelier-graphmark.v1.schema.json', fixtureRoot: 'fixtures/atelier-graphmark', registry: true },
  { name: 'atelier-evidence-navigation', contractFile: 'contracts/atelier-evidence-navigation.v1.schema.json', fixtureRoot: 'fixtures/evidence-navigation', registry: false },
  { name: 'atelier-personal-workspace-manifest', contractFile: 'contracts/atelier-personal-workspace-manifest.v1.schema.json', fixtureRoot: 'fixtures/atelier-personal-workspace-contract/manifest', registry: true },
  { name: 'atelier-personal-workspace-overlay', contractFile: 'contracts/atelier-personal-workspace-overlay.v1.schema.json', validFiles: ['fixtures/personal-workspace/overlay.json'], invalidFiles: ['authority-key.json', 'unknown-top-level-field.json', 'wrong-schema.json'].map((file) => `fixtures/atelier-personal-workspace-contract/overlay/invalid/${file}`), registry: true },
  { name: 'atelier-template-profile', contractFile: 'contracts/atelier-template-profile.v1.schema.json', validFiles: ['fixtures/templates/local-library.v1.json'], registry: false },
  ...['adoption-policy.v2', 'migration.v3', 'template-adoption.v1', 'upgrade-plan.v3'].map(shape => ({
    name: `atelier-template-${shape}`, contractFile: `contracts/atelier-${shape}.schema.json`,
    validFiles: [`fixtures/templates/upgrade-contracts/${shape}/valid.json`],
    invalidFiles: [`fixtures/templates/upgrade-contracts/${shape}/invalid.json`], registry: false,
  })),
  { name: 'atelier-decision-request', contractFile: 'contracts/atelier-decision-request.v1.schema.json', fixtureRoot: 'fixtures/decisions/request', registry: false },
  { name: 'atelier-decision-result', contractFile: 'contracts/atelier-decision-result.v1.schema.json', fixtureRoot: 'fixtures/decisions/result', registry: false },
  ...Object.entries({ interaction: ['observation', 'assessment', 'act', 'policy'], coordination: ['outcome', 'dependency', 'directive', 'disposition', 'recovery'] }).flatMap(([profile, shapes]) => shapes.map(shape => ({ name: `atelier-${profile}-${shape}`, contractFile: `contracts/atelier-${profile}.v1.schema.json`, docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-${profile}/${shape}`, registry: true }))),
  ...['definition', 'request'].map(shape => ({ name: `atelier-trackable-${shape}`, contractFile: 'contracts/atelier-trackable.v1.schema.json', docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-trackable/${shape}`, registry: true })),
  ...['case', 'decision'].map(shape => ({ name: `atelier-judgment-${shape}`, contractFile: 'contracts/atelier-judgment.v1.schema.json', docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-judgment/${shape}`, registry: false })),
  ...['state', 'plan', 'receipt', 'context-receipt'].map(shape => ({ name: `atelier-instruction-${shape}`, contractFile: 'contracts/atelier-instruction-adoption.v1.schema.json', docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-instruction-adoption/${shape}`, registry: false })),
  ...['catalog', 'binding'].map(shape => ({ name: `atelier-architecture-${shape}`, contractFile: 'contracts/atelier-architecture.v1.schema.json', docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-architecture/${shape}`, registry: false })),
  ...Object.entries({ knowledge: ['domain', 'domain-revision', 'contribution', 'evaluation', 'relation', 'review', 'withdrawal', 'activation', 'ledger'], build: ['objective', 'candidate', 'attempt', 'progress', 'gate', 'decision', 'delivery', 'ledger'], harness: ['handoff'] }).flatMap(([profile, shapes]) => shapes.map(shape => ({
    name: `atelier-${profile}-${shape}`, contractFile: `contracts/atelier-${profile}.v1.schema.json`,
    docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-${profile}-contract/${shape}`, registry: false,
  }))),
  ...['campaign', 'hypothesis', 'request', 'source', 'bundle', 'assessment', 'decision', 'withdrawal', 'feedback', 'legacy-assessment', 'ledger', 'handoff'].map(shape => ({
    name: `atelier-inquiry-${shape}`, contractFile: 'contracts/atelier-inquiry.v1.schema.json',
    docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-inquiry-contract/${shape}`, registry: true,
  })),
  ...['package', 'release', 'adoption', 'state', 'plan', 'event', 'journal', 'notice'].map(shape => ({
    name: `atelier-capability-${shape}`, contractFile: 'contracts/atelier-capability.v1.schema.json',
    docPointer: `#/$defs/${shape}`, fixtureRoot: `fixtures/atelier-capability-contract/${shape}`, registry: false,
  })),
  { name: 'check-result', contractFile: 'contracts/atelier-check-result.v1.schema.json', fixtureRoot: 'fixtures/atelier-check-result', registry: true },
  { name: 'knowledge-constraints', contractFile: 'contracts/atelier-knowledge-constraints.v1.schema.json', fixtureRoot: 'fixtures/atelier-knowledge-constraints', registry: true },
  { name: 'atelier-ingestion', contractFile: 'contracts/atelier-ingestion.v1.schema.json', fixtureRoot: 'fixtures/atelier-ingestion', registry: true },
  { name: 'atelier-learning', contractFile: 'contracts/atelier-learning.v1.schema.json', fixtureRoot: 'fixtures/atelier-learning', registry: true },
  { name: 'atelier-adoption-policy-v1', contractFile: 'contracts/atelier-adoption-policy.v1.schema.json', fixtureRoot: 'fixtures/atelier-upgrade-transaction/adoption-policy', registry: false },
  { name: 'atelier-migration-v2', contractFile: 'contracts/atelier-migration.v2.schema.json', fixtureRoot: 'fixtures/atelier-upgrade-transaction/migration', registry: false },
  { name: 'atelier-upgrade-plan-v2', contractFile: 'contracts/atelier-upgrade-plan.v2.schema.json', fixtureRoot: 'fixtures/atelier-upgrade-transaction/upgrade-plan', registry: false },
  { name: 'atelier-upgrade-receipt-v1', contractFile: 'contracts/atelier-upgrade-receipt.v1.schema.json', fixtureRoot: 'fixtures/atelier-upgrade-transaction/upgrade-receipt', registry: false },
  { name: 'atelier-presentation', contractFile: 'contracts/atelier-presentation.v1.schema.json', validFiles: ['fixtures/ui/presentation/reference.v1.json'], registry: false },
  { name: 'atelier-pane-presentation', contractFile: 'contracts/atelier-pane-presentation.v1.schema.json', validFiles: ['fixtures/ui/presentation/pane.v1.json'], registry: false },
  { name: 'atelier-vault-publication', contractFile: 'contracts/atelier-vault-publication.v1.schema.json', fixtureRoot: 'fixtures/atelier-vault-publication', registry: true },
  ...['guide', 'intake'].map(kind => ({
    name: `atelier-${kind}`, contractFile: `contracts/atelier-${kind}.v1.schema.json`,
    fixtureRoot: `fixtures/atelier-${kind}`, registry: true,
  })),
  ...[['audit', 'auditReport'], ['candidates', 'candidateReport'], ['plan', 'syncPlan'], ['lock', 'syncLock']].map(([kind, definition]) => ({
    name: `atelier-skill-${kind}`, contractFile: 'contracts/atelier-skill-steward.v1.schema.json',
    docPointer: `#/$defs/${definition}`, fixtureRoot: `fixtures/atelier-skill-steward/${kind}`, registry: true,
  })),
  ...[
    ['observation-receipt', 'observationReceipt'],
    ['candidates', 'candidateReport'],
    ['baseline', 'baselineDocument'],
    ['baseline-status', 'baselineStatus'],
  ].map(([kind, definition]) => ({
    name: `atelier-instructions-${kind}`, contractFile: 'contracts/atelier-instructions-steward.v1.schema.json',
    docPointer: `#/$defs/${definition}`, fixtureRoot: `fixtures/atelier-instructions-steward/${kind}`, registry: true,
  })),
  {name: 'atelier-coauthor', contractFile: 'contracts/atelier-coauthor.v1.schema.json', fixtureRoot: 'fixtures/atelier-coauthor', registry: true},
  {name: 'atelier-review', contractFile: 'contracts/atelier-review.v1.schema.json', fixtureRoot: 'fixtures/atelier-review', registry: false},
  {
    name: 'atelier-repository-observation',
    contractFile: 'contracts/atelier-repository-observation.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-repository-observation',
    registry: true,
  },
  {
    name: 'atelier-lock',
    contractFile: 'contracts/atelier-lock.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-lock',
    registry: false,
  },
  {
    name: 'atelier-migration',
    contractFile: 'contracts/atelier-migration.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-migration',
    registry: false,
  },
  {
    name: 'atelier-boundary-policy',
    contractFile: 'contracts/atelier-boundary-policy.v1.schema.json',
    fixtureRoot: 'fixtures/boundary-policy',
    registry: false,
  },
  { name: 'atelier-boundary-delegations', contractFile: 'contracts/atelier-boundary-delegations.v1.schema.json', fixtureRoot: 'fixtures/boundary-delegations', registry: true },
  { name: 'atelier-boundary-owner-keys', contractFile: 'contracts/atelier-boundary-owner-keys.v1.schema.json', fixtureRoot: 'fixtures/boundary-owner-keys', registry: true },
  {
    name: 'atelier-export',
    contractFile: 'contracts/atelier-export.v1.schema.json',
    validFiles: ['fixtures/atelier-export/sample-studio-offer.v1.json'],
    registry: false,
  },
  {
    name: 'atelier-kit-manifest',
    contractFile: 'contracts/atelier-kit-manifest.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-kit-manifest',
    registry: false,
  },
  {
    name: 'atelier-extension-pack',
    contractFile: 'contracts/atelier-extension-pack.v1.schema.json',
    fixtureRoot: 'fixtures/readiness-protocols/extension-pack',
    registry: false,
  },
  {
    name: 'atelier-readiness-protocol',
    contractFile: 'contracts/atelier-readiness-protocol.v1.schema.json',
    fixtureRoot: 'fixtures/readiness-protocols/protocol',
    registry: false,
    loadGeneratedDocs: async () =>
      (await import('../readiness-protocols/bundled-pack.mjs')).bundledReadinessProtocols,
  },
  {
    name: 'atelier-readiness-run',
    contractFile: 'contracts/atelier-readiness-run.v1.schema.json',
    fixtureRoot: 'fixtures/readiness-protocols/run',
    registry: false,
  },
  {
    name: 'atelier-attestation',
    contractFile: 'contracts/atelier-attestation.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-attestation',
    registry: false,
  },
  {
    name: 'atelier-claim',
    contractFile: 'contracts/atelier-claim.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-claim',
    registry: true,
  },
  {
    name: 'atelier-project-config',
    contractFile: 'contracts/atelier-project-config.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-project-config',
    registry: true,
  },
  {
    name: 'atelier-readiness',
    contractFile: 'contracts/atelier-readiness.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-readiness',
    registry: true,
  },
  {
    name: 'atelier-action-intent',
    contractFile: 'contracts/atelier-action-intent.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-action-intent',
    registry: true,
  },
  {
    name: 'atelier-analysis-adapter',
    contractFile: 'contracts/atelier-analysis-adapter.v1.schema.json',
    fixtureRoot: 'fixtures/atelier-analysis-adapter',
    registry: true,
  },
  {
    name: 'knowledge-source-sidecar',
    contractFile: 'contracts/knowledge-source-sidecar.v1.schema.json',
    fixtureRoot: 'fixtures/knowledge-source-sidecar',
    registry: true,
  },
  {
    name: 'knowledge-source-sidecar-v2',
    contractFile: 'contracts/knowledge-source-sidecar.v2.schema.json',
    fixtureRoot: 'fixtures/knowledge-source-sidecar-v2',
    registry: true,
  },
  {
    name: 'git-promote-event',
    contractFile: 'contracts/git-promote-event.v1.schema.json',
    validFiles: ['fixtures/git-promote/private-to-team.v1.json'],
    invalidFiles: ['fixtures/git-promote/invalid/provision-named-revocable.v1.json'],
    registry: true,
  },
  {
    name: 'analysis-adapter-manifest',
    contractFile: 'contracts/analysis-adapter.v1.schema.json',
    docPointer: '#/$defs/manifest',
    validFiles: [
      'fixtures/analysis-adapter/manifest.disabled.v1.json',
      'fixtures/analysis-adapter/manifest.enabled-local.v1.json',
    ],
    invalidFiles: ['fixtures/analysis-adapter/invalid/manifest-hidden-provider.v1.json'],
    registry: true,
  },
  // Obsidian projection contracts. test/obsidian-contract.test.mjs owns their
  // positive and negative coverage (several refusals are semantic, beyond what
  // a schema matcher can express), so they carry registry: false.
  ...[
    'corpus-profile', 'scope', 'source-snapshot', 'generation-manifest', 'publication-journal', 'service-state',
    'edit-operation', 'apply-policy', 'proposal-receipt', 'acceptance-receipt', 'ext-settings',
  ].map((shape) => ({
    name: `atelier-obsidian-${shape}`, contractFile: `contracts/atelier-obsidian-${shape}.v1.schema.json`,
    fixtureRoot: `fixtures/obsidian/contracts/${shape}`, registry: false,
  })),
  // Vault layout 2's manifest: a new major, beside v1, which stays unchanged
  // and still validates every generation an earlier release wrote.
  {
    name: 'atelier-obsidian-generation-manifest-v2', contractFile: 'contracts/atelier-obsidian-generation-manifest.v2.schema.json',
    fixtureRoot: 'fixtures/obsidian/contracts/generation-manifest-v2', registry: false,
  },
  {
    name: 'analysis-adapter-claim-output',
    contractFile: 'contracts/analysis-adapter.v1.schema.json',
    docPointer: '#/$defs/claimOutput',
    validFiles: ['fixtures/analysis-adapter/output.claims.v1.json'],
    invalidFiles: [
      'fixtures/analysis-adapter/invalid/output-frontmatter-mutation.v1.json',
      'fixtures/analysis-adapter/invalid/output-native-graph.v1.json',
    ],
    registry: true,
  },
]

export const CORPUS_ROOT = fileURLToPath(new URL('../..', import.meta.url))

function listJsonFiles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => path.join(dir, name))
}

export function corpusValidFiles(entry, root = CORPUS_ROOT) {
  if (entry.validFiles) return entry.validFiles.map((file) => path.join(root, file))
  return listJsonFiles(path.join(root, entry.fixtureRoot, 'valid'))
}

export function corpusInvalidFiles(entry, root = CORPUS_ROOT) {
  if (entry.invalidFiles) return entry.invalidFiles.map((file) => path.join(root, file))
  if (!entry.fixtureRoot) return []
  return listJsonFiles(path.join(root, entry.fixtureRoot, 'invalid'))
}
