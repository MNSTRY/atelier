import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { CONTRACT_CORPUS, CORPUS_ROOT, corpusInvalidFiles, corpusValidFiles } from '../src/contracts/corpus.mjs'
import { validateProjectConfigDoc } from '../src/project/config.mjs'

// Expected-failure matchers per corpus entry; every invalid fixture must fail
// for its registered reason, not merely fail.
const INVALID_EXPECTATIONS = new Map([
  ...Object.entries({ interaction: ['observation', 'assessment', 'act', 'policy'], coordination: ['outcome', 'dependency', 'directive', 'disposition', 'recovery'] }).flatMap(([profile, shapes]) => shapes.map(shape => [`atelier-${profile}-${shape}`, new Map([['document.json', /must NOT have additional properties/]])])),
  ...['definition', 'request'].map(shape => [`atelier-trackable-${shape}`, new Map([['document.json', /must NOT have additional properties/]])]),
  ...['campaign', 'hypothesis', 'request', 'source', 'bundle', 'assessment', 'decision', 'withdrawal', 'feedback', 'legacy-assessment', 'ledger', 'handoff'].map(shape => [`atelier-inquiry-${shape}`, new Map([['document.json', /must NOT have additional properties/]])]),
  ['atelier-boundary-delegations', new Map([['push-operation.v1.json', /operations.*must be equal to one of the allowed values/], ['unsigned.v1.json', /signature.*must be object/], ['authority-key.v1.json', /must NOT have additional properties/]])],
  ['atelier-boundary-owner-keys', new Map([['wrong-curve.v1.json', /crv.*must be equal to constant/], ['wrong-algorithm.v1.json', /algorithm.*must be equal to constant/]])],
  ['check-result', new Map([
    ['unknown-verdict.v1.json', /\/verdict must be equal to one of the allowed values/],
    ['source-text-field.v1.json', /\/findings\/0 must NOT have additional properties/],
    ['missing-omitted.v1.json', /must have required property 'omitted'/],
    ['unknown-check.v1.json', /\/checks must NOT have additional properties/],
  ])],
  ['knowledge-constraints', new Map([
    ['wrong-schema-const.v1.json', /\/schema must be equal to constant/],
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
    ['missing-scope.v1.json', /must have required property 'scope'/],
    ['closed-related.v1.json', /\/predicates\/0\/predicate must be equal to one of the allowed values/],
    ['missing-external-disposition.v1.json', /\/predicates\/0 must have required property 'external'/],
    ['missing-untagged-disposition.v1.json', /\/predicates\/0 must have required property 'untagged'/],
    ['open-closure.v1.json', /\/predicates\/0\/closure must be equal to constant/],
    ['zero-minimum.v1.json', /\/required\/0\/min must be >= 1/],
    ['single-exclusive-concept.v1.json', /\/exclusive\/0\/concepts must NOT have fewer than 2 items/],
    ['empty-statuses.v1.json', /\/scope\/statuses must NOT have fewer than 1 items/],
  ])],
  ['atelier-graphmark', new Map([
    ['not-evidence.v1.json', /\/kg\/type must be equal to constant/],
    ['bad-digest.v1.json', /\/target\/contentDigest must match pattern/],
    ['missing-selector.v1.json', /\/target must have required property 'selector'/],
    ['missing-graphmark-tag.v1.json', /\/tags must contain at least 1 valid item/],
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
    ['abbreviated-revision.v1.json', /\/target\/revision must match pattern/],
    ['undefined-selector-type.v1.json', /\/target\/selector\/type must be equal to one of the allowed values/],
    ['non-canonical-object-id.v1.json', /\/target\/objectId must match pattern/],
    ['blank-summary.v1.json', /\/summary must match pattern/],
  ])],
  ['atelier-ingestion', new Map([['authority.json', /must NOT have additional properties/]])],
  ['atelier-learning', new Map([['authority.json', /must NOT have additional properties/]])],
  ['atelier-vault-publication', new Map([['publication.json', /expectedRevision.*must be >= 0/]])],
  ['atelier-guide', new Map([['authority.v1.json', /must NOT have additional properties/]])],
  ['atelier-intake', new Map([['authority.v1.json', /semanticAcceptance.*must be equal to constant/]])],
  ['atelier-personal-workspace-manifest', new Map([['authority-key.json', /^\/repos\/0 must NOT have additional properties/m], ['nonempty-ext.json', /^\/ext must NOT have more than 0 properties/m], ['wrong-schema.json', /^\/schema must be equal to constant/m]])],
  ['atelier-personal-workspace-overlay', new Map([['authority-key.json', /^\/annotations\/0 must NOT have additional properties/m], ['unknown-top-level-field.json', /^\/ must NOT have additional properties/m], ['wrong-schema.json', /^\/schema must be equal to constant/m]])],
  ['atelier-skill-audit', new Map([['source-mutation.v1.json', /sourceMutation.*must be equal to constant/]])],
  ['atelier-skill-candidates', new Map([['workflow-key.v1.json', /workflowKey.*must match pattern/]])],
  ['atelier-skill-plan', new Map([['delete-action.v1.json', /type.*must be equal to one of the allowed values/]])],
  ['atelier-skill-lock', new Map([['bad-digest.v1.json', /catalogDigest.*must match pattern/]])],
  ['atelier-instructions-observation-receipt', new Map([['extra-field.v1.json', /observation must NOT have additional properties/]])],
  ['atelier-instructions-candidates', new Map([['source-mutation.v1.json', /sourceMutation.*must be equal to constant/]])],
  ['atelier-instructions-baseline', new Map([['bad-git-head.v1.json', /\/gitHead.*must match/]])],
  ['atelier-instructions-baseline-status', new Map([['bad-status.v1.json', /\/status must be equal to one of the allowed values/]])],
  ['atelier-coauthor', new Map([
    ['authority.v1.json', /must NOT have additional properties/],
  ])],
  ['atelier-repository-observation', new Map([
    ['complete-with-blocker.v1.json', /\/blockers.*must NOT have more than 0 items/],
  ])],
  ['atelier-claim', new Map([
    ['unknown-provider.v1.json', /\/provider.*must be equal to one of the allowed values/],
    ['wrong-schema-const.v1.json', /\/schema.*must be equal to constant/],
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
  ])],
  ['atelier-project-config', new Map([
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
    ['missing-repos-and-alignment.v1.json', /must match a schema in anyOf/],
    ['absolute-repo-path.v1.json', /\/repos\/0\/path.*must NOT be valid/],
    ['external-kind-read-boundary.v1.json', /\/repos\/0.*must NOT be valid/],
    ['ext-not-object.v1.json', /\/ext must be object/],
  ])],
  ['atelier-readiness', new Map([
    ['dry-run-only-false.v1.json', /\/runtimeDryRun\/dryRunOnly.*must be equal to constant/],
    ['support-bundle-send-path.v1.json', /\/supportBundle\/sendPath.*must be equal to constant/],
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
  ])],
  ['atelier-action-intent', new Map([
    ['runtime-mutation-authority.v1.json', /\/authority\/runtimeMutation.*must be equal to constant/],
    ['writes-beyond-clipboard.v1.json', /\/writes\/1.*must be equal to constant/],
    ['unknown-top-level-field.v1.json', /must NOT have additional properties/],
  ])],
  ['atelier-analysis-adapter', new Map([
    ['inert-with-execute-command.v1.json', /\/execution\/executeCommand.*must be null/],
    ['hidden-model-provider.v1.json', /\/execution\/hiddenModelProvider.*must be equal to constant/],
    ['proposals-with-runtime-import.v1.json', /\/proposals\/0.*must NOT be valid/],
  ])],
  ['knowledge-source-sidecar', new Map([
    ['legacy-visibility-field.v1.json', /\/kg.*must NOT have additional properties/],
    ['unknown-relation-kind.v1.json', /\/kg\/relations.*must NOT have additional properties/],
    ['missing-audience.v1.json', /must have required property 'audience'/],
  ])],
  ['knowledge-source-sidecar-v2', new Map([
    ['unknown-status.v2.json', /\/kg\/status.*must be equal to one of the allowed values/],
  ])],
  ['git-promote-event', new Map([
    ['provision-named-revocable.v1.json', /\/event\/(type|disclosure_class|revocable).*must be equal to constant/],
  ])],
  ['analysis-adapter-manifest', new Map([
    ['manifest-hidden-provider.v1.json', /\/harness\/hiddenModelProvider.*must be equal to constant/],
  ])],
  ['analysis-adapter-claim-output', new Map([
    ['output-frontmatter-mutation.v1.json', /\/0.*must NOT be valid/],
    ['output-native-graph.v1.json', /must be array/],
  ])],
])

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function formatErrors(validate) {
  return (validate.errors ?? [])
    .map((error) => `${error.instancePath || '/'} ${error.message}`)
    .join('\n')
}

function compileEntry(entry) {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: false,
  })
  addFormats(ajv)
  const schema = readJson(path.join(CORPUS_ROOT, entry.contractFile))
  if (!entry.docPointer) return ajv.compile(schema)
  // Validate a $defs subschema by re-rooting it in a wrapper; the contract's
  // internal refs are all '#/$defs/...' so they resolve against the wrapper.
  return ajv.compile({ $schema: schema.$schema, $defs: schema.$defs, $ref: entry.docPointer })
}

const registryEntries = CONTRACT_CORPUS.filter((entry) => entry.registry)

test('registry covers every corpus entry without a dedicated contract test', () => {
  assert.notEqual(registryEntries.length, 0)
  for (const name of INVALID_EXPECTATIONS.keys()) {
    assert.ok(registryEntries.some((entry) => entry.name === name), `expectations registered for unknown corpus entry ${name}`)
  }
})

for (const entry of registryEntries) {
  test(`${entry.name} contract accepts valid fixtures`, () => {
    const validate = compileEntry(entry)
    const files = corpusValidFiles(entry)
    assert.notEqual(files.length, 0, `${entry.name} needs at least one valid fixture`)
    for (const file of files) {
      const doc = readJson(file)
      assert.equal(validate(doc), true, `${path.basename(file)} failed:\n${formatErrors(validate)}`)
    }
  })

  test(`${entry.name} contract rejects invalid fixtures for the registered reasons`, () => {
    const validate = compileEntry(entry)
    const files = corpusInvalidFiles(entry)
    assert.notEqual(files.length, 0, `${entry.name} needs at least one invalid fixture`)
    const expectations = INVALID_EXPECTATIONS.get(entry.name)
    assert.ok(expectations, `missing invalid expectations for ${entry.name}`)
    for (const file of files) {
      const basename = path.basename(file)
      const expected = expectations.get(basename)
      assert.ok(expected, `missing expected failure matcher for ${basename}`)
      const doc = readJson(file)
      assert.equal(validate(doc), false, `${basename} unexpectedly passed`)
      const errors = formatErrors(validate)
      assert.match(errors, expected, `${basename} failed for the wrong reason:\n${errors}`)
    }
  })
}

// The project-config contract shadows a hand-rolled validator that is what
// actually runs; the schema and validateProjectConfigDoc must agree on every
// fixture in both directions.
test('project-config schema and validateProjectConfigDoc agree on all fixtures', () => {
  const entry = CONTRACT_CORPUS.find((item) => item.name === 'atelier-project-config')
  assert.ok(entry)
  const validate = compileEntry(entry)
  for (const file of corpusValidFiles(entry)) {
    const doc = readJson(file)
    assert.equal(validate(doc), true, `${path.basename(file)} rejected by schema:\n${formatErrors(validate)}`)
    assert.deepEqual(validateProjectConfigDoc(doc), [], `${path.basename(file)} rejected by validateProjectConfigDoc`)
  }
  for (const file of corpusInvalidFiles(entry)) {
    const doc = readJson(file)
    assert.equal(validate(doc), false, `${path.basename(file)} accepted by schema`)
    const errors = validateProjectConfigDoc(doc)
    assert.ok(errors.length > 0, `${path.basename(file)} accepted by validateProjectConfigDoc`)
  }
})
