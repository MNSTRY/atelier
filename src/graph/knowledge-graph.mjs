import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { VALID_AUDIENCES } from '../projection/policy.mjs'
import { generatedProjectionBasenames, generatedProjectionDirectoryBasenames } from '../project/file-class.mjs'
import { gitIgnoreFilter } from '../project/git-ignore.mjs'
import { matchesPathPattern, normalizeRelPath } from '../project/path-match.mjs'

export const KNOWLEDGE_GRAPH_SCHEMA = 'mnstry.knowledge-graph@v1'
export const REPO_ACCESS_SCHEMA = 'mnstry.repo-access@v1'
export const SOURCE_SIDECAR_SCHEMA = 'mnstry.source-sidecar@v1'
const SOURCE_SIDECAR_V2_SCHEMA = 'mnstry.source-sidecar@v2'

export const DOC_EXTENSIONS = new Set(['.md', '.html', '.pdf', '.docx'])
export const VALID_RELATION_TYPES = new Set(['related', 'supports', 'supersedes', 'implements', 'depends_on', 'evidences', 'contradicts', 'belongs_to'])
export const JUDGMENT_RELATION_TYPES = new Set(['evidences', 'contradicts', 'supersedes'])
const VALID_SOURCE_ORIGINS_SET = new Set(['human-authored', 'collected-reference', 'machine-summary', 'machine-metadata', 'human-decision', 'unknown'])
export const SOURCE_ORIGINS = Object.freeze([...VALID_SOURCE_ORIGINS_SET])
export function isValidSourceOrigin(value) {
  return typeof value === 'string' && VALID_SOURCE_ORIGINS_SET.has(value)
}
export const VALID_STATUSES = new Set(['active', 'draft', 'archived', 'template'])
const EXTENDED_VALID_STATUSES = new Set([...VALID_STATUSES, 'superseded'])
export const VALID_KG_TYPES = new Set(['document', 'artifact', 'evidence', 'source', 'index', 'contract', 'guide', 'runbook', 'policy', 'report', 'prototype', 'research', 'decision', 'map', 'manifest', 'html', 'pdf', 'docx'])
export const VALID_SIDECAR_KG_TYPES = new Set(['html', 'pdf', 'docx', 'artifact', 'evidence', 'source', 'prototype', 'research', 'report', 'manifest'])

const SKIP_DIRS = new Set(['.git', '.agents', '.claude', '.github', 'node_modules', 'output', 'uploads', 'scripts', 'lib', ...generatedProjectionDirectoryBasenames()])
// Derived from the kit's file-class declaration, never restated here.
const GENERATED_FILES = generatedProjectionBasenames()
const PRIVATE_AUDIENCES = new Set(['private', 'sensitive'])
const AUDIENCE_READ_RANK = {
  public: 0,
  team: 1,
  operator: 2,
  staff: 2,
  private: 3,
  sensitive: 3,
}

const yamlString = (value) => JSON.stringify(String(value ?? ''))
const relPath = (root, abs) => path.relative(root, abs).split(path.sep).join('/')
const posixJoin = (...parts) => parts.filter(Boolean).join('/').replace(/\/+/g, '/')

export const slug = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export const titleCase = (value) =>
  String(value ?? '')
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (m) => m.toUpperCase())

export function fallbackId(repoName, rel, ext = path.extname(rel).toLowerCase()) {
  const suffix = ext && ext !== '.md' ? `-${ext.slice(1)}` : ''
  return `${repoName}:${slug(rel)}${suffix}`
}

export function portableText(value) {
  return String(value ?? '')
    .replace(/\/Users\/[^/\s`'")]+/g, '~')
    .replace(/\/home\/[^/\s`'")]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s`'")]+/g, '~')
}

export function readJsonFile(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function asString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function asStringArray(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter(Boolean)
}

function uniqueStringArrayErrors(value, label) {
  const errors = []
  if (!Array.isArray(value)) return [`${label} must be a list`]
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      errors.push(`${label} must contain non-empty strings`)
      continue
    }
    if (seen.has(item)) errors.push(`${label} must not contain duplicate "${item}"`)
    seen.add(item)
  }
  return errors
}

export function splitFrontmatter(raw) {
  const normalized = String(raw).replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) return null
  const rest = normalized.slice(4)
  const match = rest.match(/\n---\s*\n/)
  if (!match) return null
  const end = 4 + match.index
  const closeEnd = end + match[0].length
  return {
    yaml: normalized.slice(4, end),
    body: normalized.slice(closeEnd),
  }
}

function parseYamlScalar(value) {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return ''
  if (trimmed === '[]') return []
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed === 'null') return null
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1)
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((part) => parseYamlScalar(part))
      .filter((part) => part !== '')
  }
  return trimmed
}

function nextYamlValue(lines, fromIndex, indent) {
  for (let i = fromIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i]
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const nextIndent = raw.match(/^\s*/)[0].length
    if (nextIndent <= indent) return {}
    return raw.trim().startsWith('- ') ? [] : {}
  }
  return {}
}

export function parseYamlSubset(yaml) {
  const root = {}
  const stack = [{ indent: -1, value: root }]
  const lines = yaml.replace(/\t/g, '  ').replace(/\r\n/g, '\n').split('\n')

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = raw.match(/^\s*/)[0].length
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop()
    const parent = stack[stack.length - 1].value

    if (trimmed.startsWith('- ')) {
      if (Array.isArray(parent)) parent.push(parseYamlScalar(trimmed.slice(2)))
      continue
    }

    const match = trimmed.match(/^([^:]+):(.*)$/)
    if (!match) continue
    const key = match[1].trim()
    const valuePart = match[2].trim()
    if (!key || Array.isArray(parent)) continue
    if (valuePart) {
      parent[key] = parseYamlScalar(valuePart)
    } else {
      parent[key] = nextYamlValue(lines, i, indent)
      stack.push({ indent, value: parent[key] })
    }
  }

  return root
}

export function markdownMetadata(raw) {
  const fm = splitFrontmatter(raw)
  return fm ? parseYamlSubset(fm.yaml) : {}
}

function markdownFrontmatterState(raw) {
  const fm = splitFrontmatter(raw)
  if (!fm) return { kind: 'absent', metadata: {} }
  if (!fm.yaml.trim()) return { kind: 'empty', metadata: {} }

  const metadata = parseYamlSubset(fm.yaml)
  const lines = fm.yaml.replace(/\t/g, '  ').replace(/\r\n/g, '\n').split('\n')
  let malformed = false
  const containerIndents = [-1]
  const containerKinds = ['object']
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index]
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.match(/^\s*/)[0].length
    while (containerIndents.length > 1 && indent <= containerIndents.at(-1)) {
      containerIndents.pop()
      containerKinds.pop()
    }
    if (trimmed.startsWith('- ')) {
      if (containerKinds.at(-1) !== 'array' || !trimmed.slice(2).trim()) malformed = true
      continue
    }
    const match = trimmed.match(/^([^:]+):(.*)$/)
    if (!match || !match[1].trim()) {
      malformed = true
      continue
    }
    if (!match[2].trim()) {
      const next = nextYamlValue(lines, index, indent)
      containerIndents.push(indent)
      containerKinds.push(Array.isArray(next) ? 'array' : 'object')
    }
  }
  return { kind: malformed ? 'malformed' : 'valid', metadata }
}

function relationMap(value, { allowExt = false } = {}) {
  if (!isPlainObject(value)) return {}
  const relations = {}
  for (const [key, items] of Object.entries(value)) {
    if (allowExt && key === 'ext') continue
    // Preserve the original graph command's shorthand while emitting one
    // canonical shape: a scalar Markdown relation is a one-target list.
    relations[key] = Array.isArray(items) ? asStringArray(items) : typeof items === 'string' ? asStringArray([items]) : items
  }
  return relations
}

function extractMarkdownTitle(raw, rel) {
  const body = splitFrontmatter(raw)?.body ?? raw
  const h1 = body.match(/^#\s+(.+?)\s*$/m)
  return h1 ? h1[1].trim() : titleCase(path.basename(rel))
}

function extractMarkdownSummary(raw) {
  const body = splitFrontmatter(raw)?.body ?? raw
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^(#|---|>|```|\||[-*]\s|\d+\.)/.test(trimmed)) continue
    return portableText(trimmed.replace(/\s+/g, ' ')).slice(0, 180)
  }
  return ''
}

const HTML_ENTITIES = Object.freeze({
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
})

function decodeHtml(value) {
  return String(value ?? '').replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (entity) => HTML_ENTITIES[entity] ?? entity)
}

function extractHtmlMeta(abs, rel) {
  const html = fs.readFileSync(abs, 'utf8')
  const meta = {}
  const re = /<meta\s+name="([^"]+)"\s+content="([^"]*)"\s*\/?>/gi
  let m
  while ((m = re.exec(html))) meta[m[1]] = decodeHtml(m[2])
  const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim()
  return {
    title: meta['atelier:title'] || decodeHtml(title || titleCase(path.basename(rel))),
    summary: portableText(meta['atelier:summary'] || ''),
    atelier: {
      section: meta['atelier:section'] || null,
      status: meta['atelier:status'] || null,
      kind: meta['atelier:kind'] || null,
    },
  }
}

export function inferLifecycle(rel) {
  const top = rel.split('/')[0] || ''
  if (top === 'INBOX') return 'inbox'
  if (top === 'WORK IN PROGRESS') return 'work-in-progress'
  if (top === 'REFERENCES') return 'reference'
  if (top === 'ARCHIVE') return 'archive'
  if (top === 'research') return 'research'
  if (top === 'discovery') return 'discovery'
  if (top === 'DESIGN') return 'design'
  if (top === 'APP') return 'app'
  if (top === 'PORTALS') return 'portal'
  if (top === 'WORKSPACE') return 'workspace'
  if (top === 'docs') return 'docs'
  return 'root'
}

export function inferDomain(_repoName, rel) {
  const parts = rel.split('/')
  const top = parts[0] || ''
  if (top === 'DESIGN') return 'design'
  if (top === 'APP') return 'app'
  if (top === 'PORTALS' || top === 'WORKSPACE') return 'prototype'
  if (top === 'research') return 'research'
  if (top === 'discovery') return 'discovery'
  if (top === 'REFERENCES') return parts[1] || 'reference'
  if (top === 'runbooks' || top === 'policies' || top === 'launch' || top === 'staff') return 'operations'
  return 'workstream'
}

export function inferStatus(lifecycle, rel) {
  if (lifecycle === 'archive') return 'archived'
  if (lifecycle === 'inbox' || lifecycle === 'work-in-progress') return 'draft'
  if (/template/i.test(rel)) return 'template'
  return 'active'
}

export function inferTags(repoName, rel, domain, lifecycle) {
  const tags = new Set([repoName, domain, lifecycle])
  for (const part of rel.split('/')) {
    const partSlug = slug(part)
    if (!partSlug || partSlug.length < 3) continue
    if (['readme', 'index', 'authoring'].includes(partSlug)) continue
    if (tags.size >= 10) break
    tags.add(partSlug)
  }
  return [...tags].sort()
}

export function listRepos(workspaceRoot) {
  return fs
    .readdirSync(workspaceRoot, { withFileTypes: true })
    .filter((ent) => ent.isDirectory() && !ent.name.startsWith('.'))
    .map((ent) => path.join(workspaceRoot, ent.name))
    .filter((dir) => fs.existsSync(path.join(dir, '.git')))
    .sort()
}

// The project's census scope: `include` and `exclude` are path patterns in the
// kit's one dialect (src/project/path-match.mjs), relative to the project
// config's folder, read from the tracked config so every machine walks the
// same paths. `base` is the repository root relative to that folder. The
// returned predicate takes a repository-relative path and says whether it is
// outside the census; `directory` lets a folder that may still hold included
// files be walked. A path is excluded when it or a folder above it matches
// `exclude`; with `include`, a file is in the census only when it or a folder
// above it matches. Exclude wins. A `<file>.kg.json` sidecar belongs to its
// source and shares the source's scope. Null when the scope restricts nothing.
export function censusScopeFilter({ base = '', include = null, exclude = null } = {}) {
  // A trailing slash names a folder, which a pattern without one matches too.
  const pattern = (value) => (typeof value === 'string' && value.trim() ? normalizeRelPath(value.trim()).replace(/\/+$/, '') || null : null)
  const includePattern = pattern(include)
  const excludePattern = pattern(exclude)
  if (!includePattern && !excludePattern) return null
  const prefix = normalizeRelPath(base).replace(/\/+$/, '')
  const lineage = (rel) => {
    const parts = path.posix.normalize(prefix ? `${prefix}/${rel}` : rel).split('/')
    return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
  }
  // A folder may lead to an included file when it lies on the pattern's
  // literal leading path, or below it. A slashless pattern matches at any
  // depth, so every folder may.
  const segments = includePattern?.includes('/') ? includePattern.split('/') : null
  const globAt = segments ? segments.findIndex((part) => part.includes('*')) : -1
  const literalLead = segments ? (globAt === -1 ? segments : segments.slice(0, globAt)) : null
  const mayLeadToInclude = (paths) => {
    if (!literalLead) return true
    const parts = paths.at(-1).split('/')
    const shared = Math.min(parts.length, literalLead.length)
    return parts.slice(0, shared).every((part, index) => part.toLowerCase() === literalLead[index].toLowerCase())
  }
  return (rel, { directory = false } = {}) => {
    const paths = lineage(!directory && rel.endsWith('.kg.json') ? rel.slice(0, -'.kg.json'.length) : rel)
    if (excludePattern && paths.some((candidate) => matchesPathPattern(excludePattern, candidate))) return true
    if (!includePattern || paths.some((candidate) => matchesPathPattern(includePattern, candidate))) return false
    return !(directory && mayLeadToInclude(paths))
  }
}

// Git-ignored paths are machine-local. Counting them makes committed graph
// artifacts differ per machine, which turns every sync tick into a conflict.
// `isIgnored(rel, { directory })` also carries the project's census scope when
// the builder composes one in (censusScopeFilter); a plain Git filter ignores
// the second argument.
export function walkDocuments(dir, root, acc = [], isIgnored = gitIgnoreFilter(root)) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue
    const abs = path.join(dir, ent.name)
    const rel = relPath(root, abs)
    if (isIgnored(rel, { directory: ent.isDirectory() })) continue
    if (ent.isDirectory()) {
      walkDocuments(abs, root, acc, isIgnored)
    } else if (ent.isFile()) {
      // Sidecar-first census: document extensions are always sources; any
      // other file opts in by carrying an adjacent .kg.json sidecar. The
      // sidecar itself is metadata, never a source asset.
      if (ent.name.endsWith('.kg.json')) continue
      if (GENERATED_FILES.has(ent.name)) continue
      const ext = path.extname(ent.name).toLowerCase()
      // Opt-in requires a VISIBLE sidecar. A git-ignored one is machine-local:
      // it would enrol a node that exists in no tracked file, and hand it an
      // audience, on one machine only. Markdown never consults a sidecar.
      const sidecarVisible = ext === '.md' ? false : sidecarIsVisible(abs, root, isIgnored)
      if (!DOC_EXTENSIONS.has(ext) && !sidecarVisible) continue
      acc.push({ abs, rel, ext, sidecarVisible })
    }
  }
  return acc
}

function sidecarIsVisible(abs, root, isIgnored) {
  const sidecar = `${abs}.kg.json`
  return fs.existsSync(sidecar) && !isIgnored(relPath(root, sidecar))
}

// Sidecars that exist on disk but are git-ignored, next to a file the census
// can see: metadata the walk refused. Reported alongside the graph (like
// orphan sidecars) and never inside it, so committed artifacts stay a function
// of tracked state alone.
export function ignoredSourceSidecars(repoName, repoRoot, isIgnored = gitIgnoreFilter(repoRoot)) {
  const found = []
  function visit(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue
      const abs = path.join(dir, ent.name)
      const rel = relPath(repoRoot, abs)
      if (ent.isDirectory()) {
        if (!isIgnored(rel, { directory: true })) visit(abs)
        continue
      }
      if (!ent.isFile() || !ent.name.endsWith('.kg.json') || !isIgnored(rel)) continue
      const sourceRel = rel.replace(/\.kg\.json$/, '')
      if (sourceRel.toLowerCase().endsWith('.md')) continue
      if (isIgnored(sourceRel) || !fs.existsSync(path.join(repoRoot, sourceRel))) continue
      found.push({ repo: repoName, path: sourceRel, sidecar: rel })
    }
  }
  visit(repoRoot)
  return found
}

export function walkSidecars(dir, root, acc = [], isIgnored = gitIgnoreFilter(root)) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue
    const abs = path.join(dir, ent.name)
    if (isIgnored(relPath(root, abs), { directory: ent.isDirectory() })) continue
    if (ent.isDirectory()) {
      walkSidecars(abs, root, acc, isIgnored)
    } else if (ent.isFile() && ent.name.endsWith('.kg.json')) {
      acc.push({ abs, rel: relPath(root, abs) })
    }
  }
  return acc
}

function sidecarPath(file) {
  return `${file.abs}.kg.json`
}

function sidecarMetadata(file) {
  const sidecar = sidecarPath(file)
  // The walk already decided whether this sidecar is visible in tracked state.
  // An ignored one is treated as absent, so it can neither describe the asset
  // nor satisfy the demand a document extension makes for a sidecar.
  const exists = file.sidecarVisible === true
  let parsed = null
  let parseError = ''
  if (exists) {
    try {
      parsed = JSON.parse(fs.readFileSync(sidecar, 'utf8'))
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err)
    }
  }
  return {
    sidecar,
    metadata: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {},
    parseError,
    present: exists,
  }
}

export function validateSourceSidecar(metadata, assetFilename) {
  const errors = []
  if (!isPlainObject(metadata)) return ['sidecar must be a JSON object']

  const isV2 = metadata.schema === SOURCE_SIDECAR_V2_SCHEMA
  const requiredRoot = new Set(['schema', 'asset', 'title', 'summary', 'tags', 'kg'])
  const allowedRoot = new Set([...requiredRoot, ...(isV2 ? ['contractVersion', 'ext'] : [])])
  for (const key of Object.keys(metadata)) {
    if (!allowedRoot.has(key)) errors.push(`sidecar has unknown property "${key}"`)
  }
  for (const key of requiredRoot) {
    if (!Object.hasOwn(metadata, key)) errors.push(`sidecar must declare ${key}`)
  }

  if (metadata.schema !== SOURCE_SIDECAR_SCHEMA && metadata.schema !== SOURCE_SIDECAR_V2_SCHEMA) {
    errors.push(`sidecar must declare schema "${SOURCE_SIDECAR_SCHEMA}" or "${SOURCE_SIDECAR_V2_SCHEMA}"`)
  }
  if (isV2 && Object.hasOwn(metadata, 'contractVersion')) {
    if (typeof metadata.contractVersion !== 'string' || !/^2\.[0-9]+\.[0-9]+$/.test(metadata.contractVersion)) {
      errors.push('sidecar contractVersion must match 2.x.y')
    }
  }
  if (isV2 && Object.hasOwn(metadata, 'ext') && !isPlainObject(metadata.ext)) {
    errors.push('sidecar ext must be an object')
  }
  if (metadata.asset !== assetFilename) errors.push(`sidecar asset "${metadata.asset ?? ''}" must match source filename "${assetFilename}"`)
  if (typeof metadata.title !== 'string' || !metadata.title.trim()) errors.push('sidecar title must be a non-empty string')
  if (typeof metadata.summary !== 'string') errors.push('sidecar summary must be a string')
  errors.push(...uniqueStringArrayErrors(metadata.tags, 'sidecar tags'))

  if (!isPlainObject(metadata.kg)) {
    errors.push('sidecar kg must be an object')
    return errors
  }

  const requiredKg = new Set(['id', 'type', 'domain', 'lifecycle', 'status', 'audience', 'relations'])
  const allowedKg = new Set([...requiredKg, ...(isV2 ? ['origin', 'ext'] : [])])
  for (const key of Object.keys(metadata.kg)) {
    if (!allowedKg.has(key)) errors.push(`sidecar kg has unknown property "${key}"`)
  }
  for (const key of requiredKg) {
    if (!Object.hasOwn(metadata.kg, key)) errors.push(`sidecar must declare kg.${key}`)
  }

  if (typeof metadata.kg.id !== 'string' || !/^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9:._/-]*$/.test(metadata.kg.id)) {
    errors.push('sidecar kg.id must be a stable repo-prefixed id')
  }
  if (!VALID_SIDECAR_KG_TYPES.has(metadata.kg.type)) errors.push(`sidecar kg.type "${metadata.kg.type ?? ''}" is invalid`)
  if (typeof metadata.kg.domain !== 'string' || !metadata.kg.domain.trim()) errors.push('sidecar kg.domain must be a non-empty string')
  if (typeof metadata.kg.lifecycle !== 'string' || !metadata.kg.lifecycle.trim()) errors.push('sidecar kg.lifecycle must be a non-empty string')
  const allowedStatuses = isV2 ? EXTENDED_VALID_STATUSES : VALID_STATUSES
  if (!allowedStatuses.has(metadata.kg.status)) errors.push(`sidecar kg.status "${metadata.kg.status ?? ''}" is invalid`)
  if (isV2 && Object.hasOwn(metadata.kg, 'origin') && !VALID_SOURCE_ORIGINS_SET.has(metadata.kg.origin)) {
    errors.push(`sidecar kg.origin "${metadata.kg.origin ?? ''}" is invalid`)
  }
  if (isV2 && Object.hasOwn(metadata.kg, 'ext') && !isPlainObject(metadata.kg.ext)) {
    errors.push('sidecar kg.ext must be an object')
  }
  if (!VALID_AUDIENCES.has(metadata.kg.audience)) errors.push(`sidecar kg.audience "${metadata.kg.audience ?? ''}" is invalid`)
  if (!isPlainObject(metadata.kg.relations)) {
    errors.push('sidecar kg.relations must be an object')
  } else {
    for (const [type, targets] of Object.entries(metadata.kg.relations)) {
      if (isV2 && type === 'ext') {
        if (!isPlainObject(targets)) errors.push('sidecar kg.relations.ext must be an object')
        continue
      }
      if (!VALID_RELATION_TYPES.has(type)) errors.push(`sidecar kg.relations type "${type}" is invalid`)
      errors.push(...uniqueStringArrayErrors(targets, `sidecar kg.relations.${type}`))
    }
  }

  return errors
}

export function validateRepoAccessConfig(config, repoNames, { configPath = 'repo-access config', externalRepos = [] } = {}) {
  const errors = []
  const external = new Set(externalRepos)
  if (config?.schema !== REPO_ACCESS_SCHEMA) {
    errors.push(`${configPath}: schema must be ${REPO_ACCESS_SCHEMA}`)
  }
  if (!VALID_AUDIENCES.has(config?.defaultReadBoundary)) {
    errors.push(`${configPath}: defaultReadBoundary must be a valid local audience/read-boundary value`)
  }
  if (!isPlainObject(config?.repos)) {
    errors.push(`${configPath}: repos must be an object`)
    return errors
  }

  for (const [repoName, entry] of Object.entries(config.repos)) {
    if (external.has(repoName)) {
      errors.push(`${configPath}: repos.${repoName} is declared kind "external" and must not declare a read boundary`)
      continue
    }
    if (!isPlainObject(entry)) {
      errors.push(`${configPath}: repos.${repoName} must declare readBoundary`)
      continue
    }
    if (!VALID_AUDIENCES.has(entry.readBoundary)) {
      errors.push(`${configPath}: repos.${repoName}.readBoundary must be a valid local audience/read-boundary value`)
    }
  }

  for (const repoName of repoNames) {
    if (external.has(repoName)) continue
    if (!Object.hasOwn(config.repos, repoName)) {
      errors.push(
        `${configPath}: repos.${repoName} must declare readBoundary, or be declared with kind "external" in the project config if it is not an Atelier-managed repo`,
      )
    }
  }

  return errors
}

export function repoReadBoundary(repoAccessConfig, repoName) {
  const entry = repoAccessConfig?.repos?.[repoName]
  if (typeof entry?.readBoundary === 'string' && entry.readBoundary) return entry.readBoundary
  if (typeof repoAccessConfig?.defaultReadBoundary === 'string' && repoAccessConfig.defaultReadBoundary) return repoAccessConfig.defaultReadBoundary
  return 'team'
}

export function loadAtelierCoverage(repoRoot) {
  const manifestPath = path.join(repoRoot, 'atelier.manifest.json')
  const surfaced = new Set()
  const sections = new Map()
  if (!fs.existsSync(manifestPath)) return { surfaced, sections }
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    for (const sec of manifest.sections ?? []) {
      for (const item of sec.items ?? []) {
        if (item.source) {
          surfaced.add(item.source)
          sections.set(item.source, sec.id)
        }
      }
    }
    for (const doc of manifest.documents ?? []) {
      if (doc.source) {
        surfaced.add(doc.source)
        sections.set(doc.source, doc.section || 'documents')
      }
    }
  } catch {
    return { surfaced, sections }
  }
  return { surfaced, sections }
}

export function generatedFrontmatter({ id, repoName, rel, title, summary, domain, lifecycle, status, audience, surfaced, tags }) {
  return [
    `title: ${yamlString(title)}`,
    summary ? `summary: ${yamlString(summary)}` : `summary: ""`,
    'kg:',
    `  id: ${yamlString(id || fallbackId(repoName, rel, '.md'))}`,
    '  type: "document"',
    `  repo: ${yamlString(repoName)}`,
    `  path: ${yamlString(rel)}`,
    `  domain: ${yamlString(domain)}`,
    `  lifecycle: ${yamlString(lifecycle)}`,
    `  status: ${yamlString(status)}`,
    `  audience: ${yamlString(audience || 'private')}`,
    `  surfaced: ${surfaced ? 'true' : 'false'}`,
    '  relations:',
    '    related: []',
    '    supports: []',
    '    supersedes: []',
    'tags:',
    ...tags.map((tag) => `  - ${yamlString(tag)}`),
  ].join('\n')
}

// `sourceText`, when given, is the Markdown source already read as UTF-8 text,
// so a caller that holds the bytes does not read the file again.
export function nodeForFile(repoName, repoRoot, coverage, file, repoAccessConfig, sourceText = null) {
  const inferredLifecycle = inferLifecycle(file.rel)
  const inferredDomain = inferDomain(repoName, file.rel)
  const inferredStatus = inferStatus(inferredLifecycle, file.rel)
  const surfaced = coverage.surfaced.has(file.rel)
  let title = titleCase(path.basename(file.rel))
  let summary = ''
  let metadata = {}
  let classification = 'classified'
  let classificationReason = null
  let sidecar = null
  let hasSidecar = false
  let atelier = { section: coverage.sections.get(file.rel) || null, status: null, kind: null }

  if (file.ext === '.md') {
    const raw = typeof sourceText === 'string' ? sourceText : fs.readFileSync(file.abs, 'utf8')
    const frontmatter = markdownFrontmatterState(raw)
    metadata = frontmatter.metadata
    if (frontmatter.kind !== 'valid' || !isPlainObject(metadata.kg)) {
      classification = 'unclassified'
      classificationReason = frontmatter.kind === 'valid' ? 'missing-kg-block' : `${frontmatter.kind}-frontmatter`
      metadata = {}
    }
    title = asString(metadata.title, extractMarkdownTitle(raw, file.rel))
    summary = asString(metadata.summary, extractMarkdownSummary(raw))
  } else if (file.ext === '.html') {
    const meta = extractHtmlMeta(file.abs, file.rel)
    title = meta.title
    summary = meta.summary
    atelier = { ...atelier, ...meta.atelier }
    const sidecarData = sidecarMetadata(file)
    sidecar = relPath(repoRoot, sidecarData.sidecar)
    hasSidecar = sidecarData.present
    metadata = sidecarData.metadata
    if (sidecarData.parseError) metadata = { ...metadata, __parseError: sidecarData.parseError }
    if (metadata.title) title = asString(metadata.title, title)
    if (metadata.summary) summary = portableText(asString(metadata.summary, summary))
  } else {
    const sidecarData = sidecarMetadata(file)
    sidecar = relPath(repoRoot, sidecarData.sidecar)
    hasSidecar = sidecarData.present
    metadata = sidecarData.metadata
    if (sidecarData.parseError) metadata = { ...metadata, __parseError: sidecarData.parseError }
    title = asString(metadata.title, title)
    summary = portableText(asString(metadata.summary, summary))
  }
  summary = portableText(summary)

  const kg = isPlainObject(metadata.kg) ? metadata.kg : {}
  const hasKgBlock = isPlainObject(metadata.kg)
  const hasExplicitKgId = typeof kg.id === 'string' && kg.id.trim() !== ''
  const domain = asString(kg.domain, inferredDomain)
  const lifecycle = asString(kg.lifecycle, inferredLifecycle)
  const status = asString(kg.status, inferredStatus)
  const audience = classification === 'unclassified' ? 'private' : asString(kg.audience, '')
  const hasExplicitOrigin = Object.hasOwn(kg, 'origin')
  const origin = hasExplicitOrigin ? asString(kg.origin, '') : undefined
  const frontmatterHasLegacyVisibility = Object.hasOwn(kg, 'visibility')
  const type = asString(kg.type, file.ext === '.md' ? 'document' : file.ext.slice(1))
  const id = asString(kg.id, fallbackId(repoName, file.rel, file.ext))
  const tags = asStringArray(metadata.tags)
  const relations = relationMap(kg.relations, { allowExt: metadata.schema === SOURCE_SIDECAR_V2_SCHEMA })
  const resolvedTags = tags.length ? tags : inferTags(repoName, file.rel, domain, lifecycle)

  return {
    id,
    title,
    summary,
    repo: repoName,
    path: file.rel,
    extension: file.ext.slice(1),
    type: file.ext === '.md' ? 'markdown' : file.ext.slice(1),
    kgType: type,
    domain,
    lifecycle,
    status,
    audience,
    ...(hasExplicitOrigin ? { origin } : {}),
    classification,
    ...(classificationReason ? { classificationReason } : {}),
    ...(frontmatterHasLegacyVisibility ? { frontmatterHasLegacyVisibility: true } : {}),
    ...(file.ext === '.md' ? { markdownHasKgBlock: hasKgBlock, markdownHasKgId: hasExplicitKgId } : {}),
    ...(file.ext !== '.md'
      ? {
          sidecar,
          sidecarSchema: asString(metadata.schema, ''),
          sidecarAsset: asString(metadata.asset, ''),
          sidecarSchemaErrors: hasSidecar
            ? [
                ...(metadata.__parseError ? [`sidecar JSON must parse: ${metadata.__parseError}`] : []),
                ...validateSourceSidecar(
                  Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== '__parseError')),
                  path.basename(file.rel),
                ),
              ]
            : [],
          hasSidecar,
          sidecarHasKgId: hasExplicitKgId,
        }
      : {}),
    repoAccess: {
      readBoundary: repoReadBoundary(repoAccessConfig, repoName),
    },
    surfaced,
    atelier,
    tags: resolvedTags,
    relations,
  }
}

// ---------------------------------------------------------------------------
// Ordinary links: Markdown links and wikilinks
// ---------------------------------------------------------------------------

// Link findings are reported beside the graph, never inside a graph artifact,
// so committed graphs stay free of offsets and unresolved-link noise.
export const LINK_DIAGNOSTIC_CODES = Object.freeze([
  'link-target-unresolved',
  'link-target-outside-enrolled-roots',
  'link-target-ambiguous',
  'link-href-malformed',
  'link-source-not-utf8',
  'link-exceeds-scanner-limit',
])

// Bounds are measured in UTF-16 code units (JavaScript string `.length`).
const MAX_LINK_LABEL_LEN = 999
const MAX_LINK_DEST_LEN = 4096
const MAX_LINK_TITLE_LEN = 1024
const MAX_INLINE_PAREN_DEPTH = 32
const MAX_LIMIT_DIAGNOSTICS_PER_FILE = 64

function normalizeRefLabel(label) {
  // CommonMark 0.31.2 §6.3 Unicode case folding: preserve dotless `ı` (U+0131),
  // which has no default Unicode CaseFolding mapping (`toUpperCase()` would
  // otherwise merge it with `I`), while applying `.toLowerCase().toUpperCase()`
  // for full folding (`ß`/`ẞ` -> `SS`, `ς`/`σ`/`Σ` -> `Σ`, `ϴ`/`θ`/`Θ` -> `Θ`).
  // Note: this intentionally follows the CommonMark 0.31.2 spec rather than the
  // plain `.toUpperCase()` behavior of JS renderers (markdown-it, micromark,
  // commonmark.js), which fold `ı` to `I`.
  const collapsed = normalizeMarkdownNul(label)
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/^ | $/g, '')
  if (!collapsed.includes('\u0131')) return collapsed.toLowerCase().toUpperCase()
  return collapsed
    .split('\u0131')
    .map((part) => part.toLowerCase().toUpperCase())
    .join('\u0131')
}

function isEscapedAt(text, pos) {
  let backslashes = 0
  for (let i = pos - 1; i >= 0 && text[i] === '\\'; i -= 1) backslashes += 1
  return (backslashes & 1) === 1
}

// Decode CommonMark backslash-escaped ASCII punctuation before splitting path
// and fragment, while returning `rawHrefLength` (written UTF-16 code units
// before the fragment separator) so `targetRange` stays anchored to source text.
function decodeAndSplitDest(rawTarget) {
  const normalized = normalizeMarkdownNul(rawTarget)
  let decodedHref = ''
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (ch === '\\' && i + 1 < normalized.length && isAsciiPunctuation(normalized.charCodeAt(i + 1))) {
      const escaped = normalized[i + 1]
      if (escaped === '#') {
        return {
          href: decodedHref,
          fragment: `#${unescapeMarkdownDest(normalized.slice(i + 2))}`,
          rawHrefLength: i,
        }
      }
      decodedHref += escaped
      i += 1
    } else if (ch === '#') {
      return {
        href: decodedHref,
        fragment: `#${unescapeMarkdownDest(normalized.slice(i + 1))}`,
        rawHrefLength: i,
      }
    } else {
      decodedHref += ch
    }
  }
  return { href: decodedHref, fragment: '', rawHrefLength: normalized.length }
}

// Parse optional inline Markdown link whitespace + CommonMark §6.3 title (`"..."`,
// `'...'`, or `(...)`) starting at `from` within a single Phase 2 logical block
// `buf` (already normalized to `\n` with container prefixes stripped) and ending
// at the link's closing `)`. Uses per-block failure watermarks (`limits`) so
// repeated unclosed quotes/parens never scan quadratically.
function findInlineCloseAfterDest(buf, from, limits = null) {
  let i = from
  let sawNewline = false
  let nonSpaceSinceNewline = false
  while (i < buf.length) {
    const ch = buf[i]
    if (ch === ' ' || ch === '\t') {
      i += 1
    } else if (ch === '\n') {
      if (sawNewline && !nonSpaceSinceNewline) return { closeParen: -1, titleOverLimit: false }
      sawNewline = true
      nonSpaceSinceNewline = false
      i += 1
    } else {
      break
    }
  }
  if (i >= buf.length) return { closeParen: -1, titleOverLimit: false }
  if (buf[i] === ')') return { closeParen: i, titleOverLimit: false }
  // A title requires at least one separating whitespace character after the destination.
  if (i === from) return { closeParen: -1, titleOverLimit: false }
  const open = buf[i]
  const close = open === '"' ? '"' : open === "'" ? "'" : open === '(' ? ')' : null
  if (!close) return { closeParen: -1, titleOverLimit: false }
  i += 1
  if (limits) {
    if (close === '"' && i >= limits.noDQuoteFrom) return { closeParen: -1, titleOverLimit: false }
    if (close === "'" && i >= limits.noSQuoteFrom) return { closeParen: -1, titleOverLimit: false }
    if (close === ')' && i >= limits.noCloseParenFrom) return { closeParen: -1, titleOverLimit: false }
  }
  const titleBodyStart = i
  let tSawNewline = false
  let tNonSpace = false
  while (i < buf.length) {
    const ch = buf[i]
    if (ch === '\\' && i + 1 < buf.length && isAsciiPunctuation(buf.charCodeAt(i + 1))) {
      tNonSpace = true
      i += 2
      continue
    }
    if (open === '(' && ch === '(') return { closeParen: -1, titleOverLimit: false }
    if (ch === close) {
      const titleLen = i - titleBodyStart
      i += 1
      let aSawNewline = false
      let aNonSpace = false
      while (i < buf.length) {
        const ach = buf[i]
        if (ach === ' ' || ach === '\t') {
          i += 1
        } else if (ach === '\n') {
          if (aSawNewline && !aNonSpace) return { closeParen: -1, titleOverLimit: false }
          aSawNewline = true
          aNonSpace = false
          i += 1
        } else {
          break
        }
      }
      return i < buf.length && buf[i] === ')'
        ? { closeParen: i, titleOverLimit: titleLen > MAX_LINK_TITLE_LEN }
        : { closeParen: -1, titleOverLimit: false }
    }
    if (ch === '\n') {
      if (tSawNewline && !tNonSpace) return { closeParen: -1, titleOverLimit: false }
      tSawNewline = true
      tNonSpace = false
    } else if (ch !== ' ' && ch !== '\t') {
      tNonSpace = true
    }
    i += 1
  }
  if (limits) {
    if (close === '"' && titleBodyStart < limits.noDQuoteFrom) limits.noDQuoteFrom = titleBodyStart
    if (close === "'" && titleBodyStart < limits.noSQuoteFrom) limits.noSQuoteFrom = titleBodyStart
    if (close === ')' && titleBodyStart < limits.noCloseParenFrom) limits.noCloseParenFrom = titleBodyStart
  }
  return { closeParen: -1, titleOverLimit: false }
}

function isAsciiPunctuation(code) {
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  )
}

export function normalizeMarkdownNul(raw) {
  const s = String(raw ?? '')
  return s.includes('\0') ? s.replaceAll('\0', '\uFFFD') : s
}

export function normalizeWikilinkTarget(raw) {
  return normalizeMarkdownNul(raw).trim()
}

export function unescapeMarkdownDest(raw) {
  const normalized = normalizeMarkdownNul(raw)
  if (!normalized.includes('\\')) return normalized
  let out = ''
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i] === '\\' && i + 1 < normalized.length && isAsciiPunctuation(normalized.charCodeAt(i + 1))) {
      out += normalized[i + 1]
      i += 1
    } else {
      out += normalized[i]
    }
  }
  return out
}

function recordLimitViolation(limitViolations, range, detail) {
  if (!limitViolations || limitViolations.length >= MAX_LIMIT_DIAGNOSTICS_PER_FILE) return
  limitViolations.push({ range, detail })
}

function isAtxHeadingAt(line, pos) {
  let i = pos
  while (i < line.length && i - pos < 6 && line[i] === '#') i += 1
  if (i === pos) return false
  return i === line.length || line[i] === ' ' || line[i] === '\t'
}

function isSetextUnderlineAt(line, pos) {
  if (pos >= line.length) return false
  const ch = line[pos]
  if (ch !== '=' && ch !== '-') return false
  let i = pos
  while (i < line.length && line[i] === ch) i += 1
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += 1
  return i === line.length
}

// Per-line lazy cache for thematic-break suffixes: scanning backwards at most once
// per line per marker character (`-`, `*`, `_`) answers `isThematicBreakAt(pos)` in O(1)
// with zero substring allocation even on 80k nested `- ` markers on one line.
function createLineThematicBreakChecker(line) {
  let cache = null
  return (pos) => {
    const ch = line[pos]
    if (ch !== '-' && ch !== '*' && ch !== '_') return false
    if (!cache) cache = Object.create(null)
    let entry = cache[ch]
    if (!entry) {
      let count = 0
      let thirdFromRight = -1
      let stop = -1
      for (let i = line.length - 1; i >= 0; i -= 1) {
        const c = line[i]
        if (c === ch) {
          count += 1
          if (count === 3) thirdFromRight = i
        } else if (c !== ' ' && c !== '\t') {
          stop = i
          break
        }
      }
      entry = { stop, thirdFromRight }
      cache[ch] = entry
    }
    return pos > entry.stop && entry.thirdFromRight >= pos
  }
}
const TYPE1_HTML_OPEN_TAGS = ['pre', 'script', 'style', 'textarea']
const TYPE1_HTML_CLOSE_TAGS = ['</pre>', '</script>', '</style>', '</textarea>']
const TYPE6_HTML_TAGS = new Set([
  'address',
  'article',
  'aside',
  'base',
  'basefont',
  'blockquote',
  'body',
  'caption',
  'center',
  'col',
  'colgroup',
  'dd',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'frame',
  'frameset',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hr',
  'html',
  'iframe',
  'legend',
  'li',
  'link',
  'main',
  'menu',
  'menuitem',
  'nav',
  'noframes',
  'ol',
  'optgroup',
  'option',
  'p',
  'param',
  'search',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'title',
  'tr',
  'track',
  'ul',
])

function isAsciiLetter(code) {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
}

function isAsciiDigit(code) {
  return code >= 0x30 && code <= 0x39
}

function isHtmlAttrNameStart(code) {
  return isAsciiLetter(code) || code === 0x5f || code === 0x3a // A-Z a-z _ :
}

function isHtmlAttrNameChar(code) {
  return isHtmlAttrNameStart(code) || isAsciiDigit(code) || code === 0x2e || code === 0x2d // . -
}

// GFM §4.10 table row cell counter: trims surrounding horizontal whitespace,
// strips optional leading/trailing unescaped pipes, and counts unescaped inner `|`.
// Per GFM / cmark-gfm / markdown-it, any `|` immediately preceded by `\` (even `\\|`)
// is cell content rather than a cell separator.
function countGfmTableCells(line) {
  let start = 0
  let end = line.length
  while (start < end && (line[start] === ' ' || line[start] === '\t')) start += 1
  while (end > start && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1
  if (start >= end) return 0
  if (line[start] === '|') start += 1
  if (end > start && line[end - 1] === '|' && !(end - 2 >= start && line[end - 2] === '\\')) {
    end -= 1
  }
  let pipes = 0
  for (let i = start; i < end; i += 1) {
    if (line[i] === '|' && !(i > start && line[i - 1] === '\\')) pipes += 1
  }
  return pipes + 1
}

// GFM §4.10 table delimiter row parser (strictly linear, zero regex backtracking).
// Requires at least one `|` or `:` (so bare `---` remains a Setext underline /
// thematic break), and every pipe-delimited cell must match `[ \t]*:?-{1,}:?[ \t]*`.
// Returns the delimiter cell count (> 0) or 0 if not a valid GFM delimiter row.
function parseGfmTableDelimiterCellCount(lineSlice, relPos) {
  const rest = lineSlice.slice(relPos)
  if (!rest.includes('|') && !rest.includes(':')) return 0
  let start = 0
  let end = rest.length
  while (start < end && (rest[start] === ' ' || rest[start] === '\t')) start += 1
  while (end > start && (rest[end - 1] === ' ' || rest[end - 1] === '\t')) end -= 1
  if (start >= end) return 0
  if (rest[start] === '|') start += 1
  if (end > start && rest[end - 1] === '|') end -= 1
  if (start >= end) return 0
  let cells = 0
  let cellStart = start
  for (let i = start; i <= end; i += 1) {
    if (i === end || rest[i] === '|') {
      let c = cellStart
      while (c < i && (rest[c] === ' ' || rest[c] === '\t')) c += 1
      let cEnd = i
      while (cEnd > c && (rest[cEnd - 1] === ' ' || rest[cEnd - 1] === '\t')) cEnd -= 1
      if (c >= cEnd) return 0
      if (rest[c] === ':') c += 1
      if (cEnd > c && rest[cEnd - 1] === ':') cEnd -= 1
      if (c >= cEnd) return 0
      for (let k = c; k < cEnd; k += 1) {
        if (rest[k] !== '-') return 0
      }
      cells += 1
      cellStart = i + 1
    }
  }
  return cells
}

function matchFenceOpenerAt(lineSlice, relCol, relPos) {
  if (relCol > 3 || relPos >= lineSlice.length) return null
  const ch = lineSlice[relPos]
  if (ch !== '`' && ch !== '~') return null
  let end = relPos
  while (end < lineSlice.length && lineSlice[end] === ch) end += 1
  const length = end - relPos
  if (length < 3) return null
  if (ch === '`' && lineSlice.indexOf('`', end) !== -1) return null
  return { char: ch, length, indent: relCol }
}

function isFenceCloserAt(lineSlice, relCol, relPos, fence) {
  if (relCol > 3 || relPos >= lineSlice.length) return false
  if (lineSlice[relPos] !== fence.char) return false
  let end = relPos
  while (end < lineSlice.length && lineSlice[end] === fence.char) end += 1
  if (end - relPos < fence.length) return false
  while (end < lineSlice.length && (lineSlice[end] === ' ' || lineSlice[end] === '\t')) end += 1
  return end === lineSlice.length
}

// CommonMark §2.2 / §5.2 tab-aware cursor helpers for Phase 1 block structure.
// A line cursor tracks `{ pos, col, virtualSpaces }` where `pos` is the UTF-16 index
// inside `line`, `col` is the physical column, and `virtualSpaces` holds unconsumed
// spaces remaining from a tab split across a container boundary.
function scanLineWhitespace(line, cur) {
  let c = cur.col + cur.virtualSpaces
  let p = cur.pos
  while (p < line.length) {
    const ch = line[p]
    if (ch === ' ') {
      c += 1
      p += 1
    } else if (ch === '\t') {
      c += 4 - (c % 4)
      p += 1
    } else {
      break
    }
  }
  return { wsEndPos: p, wsEndCol: c, wsBlank: p >= line.length }
}

function peekLineIndent(line, cur) {
  const { wsEndPos, wsEndCol, wsBlank } = scanLineWhitespace(line, cur)
  return { indent: wsEndCol - cur.col, nextPos: wsEndPos, nextCol: wsEndCol, blank: wsBlank }
}

function advanceLineSpaces(line, cur, maxCount) {
  let rem = maxCount
  if (cur.virtualSpaces > 0) {
    const take = Math.min(cur.virtualSpaces, rem)
    cur.col += take
    cur.virtualSpaces -= take
    rem -= take
  }
  while (rem > 0 && cur.pos < line.length) {
    const ch = line[cur.pos]
    if (ch === ' ') {
      cur.pos += 1
      cur.col += 1
      rem -= 1
    } else if (ch === '\t') {
      const w = 4 - (cur.col % 4)
      if (w <= rem) {
        cur.pos += 1
        cur.col += w
        rem -= w
      } else {
        cur.pos += 1
        cur.col += rem
        cur.virtualSpaces = w - rem
        rem = 0
      }
    } else {
      break
    }
  }
}

// CommonMark §5.2 / §5.3 list item marker detector at `p.indent <= 3` (caller
// checks thematic breaks first so `- - -` / `* * *` are never list items).
// When `interruptingParagraph` is true, enforces CommonMark §5.3: only non-empty
// bullet items or ordered items with start number 1 (including `01.`, `001)`) can
// interrupt a paragraph.
function matchListMarkerAt(lineSlice, p, interruptingParagraph = false) {
  if (p.indent > 3 || p.nextPos >= lineSlice.length) return null
  const pos = p.nextPos
  const ch = lineSlice[pos]
  let afterMarker = -1
  let markerWidth = 0
  let orderedDigits = null
  if (ch === '-' || ch === '*' || ch === '+') {
    afterMarker = pos + 1
    markerWidth = 1
  } else if (isAsciiDigit(ch.charCodeAt(0))) {
    let i = pos
    while (i < lineSlice.length && i - pos < 9 && isAsciiDigit(lineSlice.charCodeAt(i))) i += 1
    if (i < lineSlice.length && (lineSlice[i] === '.' || lineSlice[i] === ')')) {
      orderedDigits = lineSlice.slice(pos, i)
      afterMarker = i + 1
      markerWidth = afterMarker - pos
    }
  }
  if (afterMarker === -1) return null
  if (afterMarker < lineSlice.length && lineSlice[afterMarker] !== ' ' && lineSlice[afterMarker] !== '\t') {
    return null
  }
  const afterCol = p.nextCol + markerWidth
  let wsPos = afterMarker
  let col = afterCol
  while (wsPos < lineSlice.length) {
    if (lineSlice[wsPos] === ' ') {
      col += 1
      wsPos += 1
    } else if (lineSlice[wsPos] === '\t') {
      col += 4 - (col % 4)
      wsPos += 1
    } else {
      break
    }
  }
  const isEmpty = wsPos >= lineSlice.length
  if (interruptingParagraph) {
    if (isEmpty) return null
    if (orderedDigits !== null && Number(orderedDigits) !== 1) return null
  }
  const gap = col - afterCol
  const spacesAfterMarker = isEmpty || gap > 4 ? 1 : gap
  const padding = p.indent + markerWidth + spacesAfterMarker
  return { afterMarker, afterCol, spacesAfterMarker, padding, isEmpty }
}

// CommonMark §4.6 HTML block types 1–5 (can interrupt a paragraph and end on
// their specific closing condition, allowing a reference definition on the next line).
// Uses plain prefix/substring predicates rather than HTML tag regexes.
function matchHtmlBlock1To5EndPredicate(lineSlice, pos) {
  const rest = lineSlice.slice(pos, pos + 11)
  if (rest.startsWith('<!--')) return (line) => line.includes('-->')
  if (rest.startsWith('<?')) return (line) => line.includes('?>')
  if (rest.startsWith('<![CDATA[')) return (line) => line.includes(']]>')
  if (rest.length >= 3 && rest[0] === '<' && rest[1] === '!' && isAsciiLetter(rest.charCodeAt(2))) {
    return (line) => line.includes('>')
  }
  const lower = rest.toLowerCase()
  for (const tag of TYPE1_HTML_OPEN_TAGS) {
    if (lower.startsWith(`<${tag}`)) {
      const next = lower[tag.length + 1]
      if (next === undefined || next === ' ' || next === '\t' || next === '>') {
        return (line) => {
          const l = line.toLowerCase()
          return TYPE1_HTML_CLOSE_TAGS.some((closeTag) => l.includes(closeTag))
        }
      }
    }
  }
  return null
}

// CommonMark §4.6 / §6.6 HTML block types 6 and 7 (end on a blank line).
// Type 6 can interrupt a paragraph; type 7 (standalone valid open or close tag
// on a line with strict CommonMark §6.6 attribute grammar, rejecting autolinks
// such as `<https://example.com>`) cannot interrupt a paragraph.
// Uses plain ASCII scanning rather than HTML tag regexes. Returns 6, 7, or 0.
function matchHtmlBlockType6Or7(lineSlice, pos, allowType7) {
  if (pos >= lineSlice.length || lineSlice[pos] !== '<') return 0
  let i = pos + 1
  const isClosing = lineSlice[i] === '/'
  if (isClosing) i += 1
  if (i >= lineSlice.length || !isAsciiLetter(lineSlice.charCodeAt(i))) return 0
  const tagStart = i
  while (i < lineSlice.length) {
    const code = lineSlice.charCodeAt(i)
    if (isAsciiLetter(code) || isAsciiDigit(code) || code === 0x2d) {
      i += 1
    } else {
      break
    }
  }
  const tag = lineSlice.slice(tagStart, i).toLowerCase()
  const next = lineSlice[i]
  const atType6Boundary =
    next === undefined ||
    next === ' ' ||
    next === '\t' ||
    next === '>' ||
    (next === '/' && lineSlice[i + 1] === '>')
  if (atType6Boundary && TYPE6_HTML_TAGS.has(tag)) return 6
  if (!allowType7) return 0
  // Per CommonMark §4.6 type 7, the `pre`/`script`/`style`/`textarea` exclusion
  // applies only to opening tags, never to standalone closing tags (`</pre>`, etc.).
  if (isClosing) {
    while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
    if (lineSlice[i] !== '>') return 0
    i += 1
    while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
    return i === lineSlice.length ? 7 : 0
  }
  if (TYPE1_HTML_OPEN_TAGS.includes(tag)) return 0
  // CommonMark §6.6 opening tag: `<tagName (ws attr)* ws? /?> [ \t]*$`
  while (i < lineSlice.length) {
    const wsStart = i
    while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
    const hadWs = i > wsStart
    if (i >= lineSlice.length) return 0
    if (lineSlice[i] === '>') {
      i += 1
      while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
      return i === lineSlice.length ? 7 : 0
    }
    if (lineSlice[i] === '/' && lineSlice[i + 1] === '>') {
      i += 2
      while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
      return i === lineSlice.length ? 7 : 0
    }
    if (!hadWs || !isHtmlAttrNameStart(lineSlice.charCodeAt(i))) return 0
    i += 1
    while (i < lineSlice.length && isHtmlAttrNameChar(lineSlice.charCodeAt(i))) i += 1
    const afterAttrName = i
    while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
    if (lineSlice[i] === '=') {
      i += 1
      while (i < lineSlice.length && (lineSlice[i] === ' ' || lineSlice[i] === '\t')) i += 1
      if (i >= lineSlice.length) return 0
      const q = lineSlice[i]
      if (q === '"' || q === "'") {
        i += 1
        while (i < lineSlice.length && lineSlice[i] !== q) i += 1
        if (i >= lineSlice.length) return 0
        i += 1
      } else {
        const valStart = i
        while (i < lineSlice.length) {
          const vc = lineSlice[i]
          if (
            vc === ' ' ||
            vc === '\t' ||
            vc === '"' ||
            vc === "'" ||
            vc === '=' ||
            vc === '<' ||
            vc === '>' ||
            vc === '`'
          ) {
            break
          }
          i += 1
        }
        if (i === valStart) return 0
      }
    } else {
      i = afterAttrName
    }
  }
  return 0
}

// Parse a CommonMark §4.7 title (`"..."`, `'...'`, or `(...)`) starting at
// `(startLineIdx, startPos)` within a paragraph's non-blank `lines` array,
// allowing the title to span multiple lines within the same paragraph and
// requiring only horizontal whitespace after the closing delimiter to end of line.
// Returns `{ endLineIdx, endPos }` or `null`.
function parseRefDefTitleAcrossLines(text, lines, startLineIdx, startPos) {
  const firstLine = lines[startLineIdx]
  if (startPos >= firstLine.rawEnd) return null
  const open = text[startPos]
  const close = open === '"' ? '"' : open === "'" ? "'" : open === '(' ? ')' : null
  if (!close) return null
  let lineIdx = startLineIdx
  let pos = startPos + 1
  while (lineIdx < lines.length) {
    const lineEnd = lines[lineIdx].rawEnd
    while (pos < lineEnd) {
      const ch = text[pos]
      if (ch === '\\' && pos + 1 < lineEnd && isAsciiPunctuation(text.charCodeAt(pos + 1))) {
        pos += 2
        continue
      }
      if (open === '(' && ch === '(') return null
      if (ch === close) {
        let tail = pos + 1
        while (tail < lineEnd && (text[tail] === ' ' || text[tail] === '\t')) tail += 1
        return tail === lineEnd ? { endLineIdx: lineIdx, endPos: lineEnd } : null
      }
      pos += 1
    }
    lineIdx += 1
    if (lineIdx < lines.length) pos = lines[lineIdx].rawStart
  }
  return null
}

// Dry-run variant of `parseRefDefTitleAcrossLines` distinguishing permanent failure
// (`'failed'`) from a still-open multiline title at the end of `lines` (`'unclosed'`)
// so `isParagraphDefOnlyLazyCheck` never rescans title lines (O(N) guaranteed).
function parseRefDefTitleDry(text, lines, startLineIdx, startPos) {
  const firstLine = lines[startLineIdx]
  if (startPos >= firstLine.rawEnd) return { status: 'failed' }
  const open = text[startPos]
  const close = open === '"' ? '"' : open === "'" ? "'" : open === '(' ? ')' : null
  if (!close) return { status: 'failed' }
  let lineIdx = startLineIdx
  let pos = startPos + 1
  while (lineIdx < lines.length) {
    const lineEnd = lines[lineIdx].rawEnd
    while (pos < lineEnd) {
      const ch = text[pos]
      if (ch === '\\' && pos + 1 < lineEnd && isAsciiPunctuation(text.charCodeAt(pos + 1))) {
        pos += 2
        continue
      }
      if (open === '(' && ch === '(') return { status: 'failed' }
      if (ch === close) {
        let tail = pos + 1
        while (tail < lineEnd && (text[tail] === ' ' || text[tail] === '\t')) tail += 1
        return tail === lineEnd ? { status: 'closed', endLineIdx: lineIdx } : { status: 'failed' }
      }
      pos += 1
    }
    lineIdx += 1
    if (lineIdx < lines.length) pos = lines[lineIdx].rawStart
  }
  return { status: 'unclosed', open, close }
}

// Incremental O(1)-amortized check for whether an open paragraph leaf's buffered
// `lines` consist solely of complete CommonMark §4.7 link reference definitions
// (without mutating `leaf.lines` or re-walking previously parsed definitions or
// unfinished multiline labels/titles). Once irrevocable prose or malformed syntax
// is encountered, sets `leaf.defProseConfirmed = true` so subsequent lazy type-7
// checks return false in O(1) (Opus R18-1, Sol R18 #1).
function isParagraphDefOnlyLazyCheck(text, leaf) {
  if (leaf.defProseConfirmed) return false
  const lines = leaf.lines
  const st = (leaf.defState ??= {
    idx: 0,
    waitKind: null,
    waitLine: 0,
    waitLabelLen: 0,
    waitTitleOpen: '',
    waitTitleClose: '',
  })

  // Resume an incremental wait across only newly appended lines.
  if (st.waitKind === 'title') {
    for (let li = st.waitLine; li < lines.length; li += 1) {
      const lineEnd = lines[li].rawEnd
      let pos = lines[li].rawStart
      while (pos < lineEnd) {
        const ch = text[pos]
        if (ch === '\\' && pos + 1 < lineEnd && isAsciiPunctuation(text.charCodeAt(pos + 1))) {
          pos += 2
          continue
        }
        if (st.waitTitleOpen === '(' && ch === '(') {
          leaf.defProseConfirmed = true
          return false
        }
        if (ch === st.waitTitleClose) {
          let tail = pos + 1
          while (tail < lineEnd && (text[tail] === ' ' || text[tail] === '\t')) tail += 1
          if (tail === lineEnd) {
            st.idx = li + 1
            st.waitKind = null
            break
          }
          leaf.defProseConfirmed = true
          return false
        }
        pos += 1
      }
      if (st.waitKind === null) break
    }
    if (st.waitKind === 'title') {
      st.waitLine = lines.length
      return false
    }
  } else if (st.waitKind === 'label') {
    for (let li = st.waitLine; li < lines.length; li += 1) {
      st.waitLabelLen += 1
      if (st.waitLabelLen > MAX_LINK_LABEL_LEN) {
        leaf.defProseConfirmed = true
        return false
      }
      const line = lines[li]
      for (let pos = line.rawStart; pos < line.rawEnd; pos += 1) {
        const ch = text[pos]
        if (ch === '\\' && pos + 1 < line.rawEnd && isAsciiPunctuation(text.charCodeAt(pos + 1))) {
          st.waitLabelLen += 2
          if (st.waitLabelLen > MAX_LINK_LABEL_LEN) {
            leaf.defProseConfirmed = true
            return false
          }
          pos += 1
          continue
        }
        if (ch === '[') {
          leaf.defProseConfirmed = true
          return false
        }
        if (ch === ']') {
          st.waitKind = null
          break
        }
        st.waitLabelLen += 1
        if (st.waitLabelLen > MAX_LINK_LABEL_LEN) {
          leaf.defProseConfirmed = true
          return false
        }
      }
      if (st.waitKind === null) break
    }
    if (st.waitKind === 'label') {
      st.waitLine = lines.length
      return false
    }
  } else if (st.waitKind === 'dest') {
    if (lines.length <= st.waitLine) return false
    st.waitKind = null
  } else if (st.waitKind === 'maybeTitle') {
    if (lines.length <= st.waitLine) return true
    const nextLine = lines[st.waitLine]
    const ch = nextLine.rawStart < nextLine.rawEnd ? text[nextLine.rawStart] : ''
    if (ch === '"' || ch === "'" || ch === '(') {
      const tRes = parseRefDefTitleDry(text, lines, st.waitLine, nextLine.rawStart)
      if (tRes.status === 'closed') {
        st.idx = tRes.endLineIdx + 1
        st.waitKind = null
      } else if (tRes.status === 'unclosed') {
        st.waitKind = 'title'
        st.waitLine = lines.length
        st.waitTitleOpen = tRes.open
        st.waitTitleClose = tRes.close
        return false
      } else {
        leaf.defProseConfirmed = true
        return false
      }
    } else {
      st.idx = st.waitLine
      st.waitKind = null
    }
  }

  while (st.idx < lines.length) {
    const first = lines[st.idx]
    if ((st.idx === 0 && first.indent > 3) || first.rawStart >= first.rawEnd || text[first.rawStart] !== '[') {
      leaf.defProseConfirmed = true
      return false
    }
    let labelEndLineIdx = -1
    let closeBracket = -1
    let labelLen = 0
    let hasNonWs = false
    let firstNonWs = ''
    for (let li = st.idx; li < lines.length; li += 1) {
      const line = lines[li]
      if (li > st.idx) {
        labelLen += 1
        if (labelLen > MAX_LINK_LABEL_LEN) {
          leaf.defProseConfirmed = true
          return false
        }
      }
      const segStart = li === st.idx ? first.rawStart + 1 : line.rawStart
      for (let i = segStart; i < line.rawEnd; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < line.rawEnd && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          if (!hasNonWs) {
            hasNonWs = true
            firstNonWs = '\\'
          }
          labelLen += 2
          if (labelLen > MAX_LINK_LABEL_LEN) {
            leaf.defProseConfirmed = true
            return false
          }
          i += 1
          continue
        }
        if (ch === '[') {
          leaf.defProseConfirmed = true
          return false
        }
        if (ch === ']') {
          labelEndLineIdx = li
          closeBracket = i
          break
        }
        if (ch !== ' ' && ch !== '\t' && !hasNonWs) {
          hasNonWs = true
          firstNonWs = ch
        }
        labelLen += 1
        if (labelLen > MAX_LINK_LABEL_LEN) {
          leaf.defProseConfirmed = true
          return false
        }
      }
      if (closeBracket !== -1) break
    }
    if (closeBracket === -1) {
      st.waitKind = 'label'
      st.waitLine = lines.length
      st.waitLabelLen = labelLen
      return false
    }
    const labelEndLine = lines[labelEndLineIdx]
    if (
      closeBracket + 1 >= labelEndLine.rawEnd ||
      text[closeBracket + 1] !== ':' ||
      labelLen === 0 ||
      !hasNonWs ||
      firstNonWs === '^'
    ) {
      leaf.defProseConfirmed = true
      return false
    }

    let destLineIdx = labelEndLineIdx
    let destCursor = closeBracket + 2
    while (destCursor < labelEndLine.rawEnd && (text[destCursor] === ' ' || text[destCursor] === '\t')) destCursor += 1
    if (destCursor === labelEndLine.rawEnd) {
      if (labelEndLineIdx + 1 >= lines.length) {
        st.waitKind = 'dest'
        st.waitLine = lines.length
        return false
      }
      destLineIdx = labelEndLineIdx + 1
      destCursor = lines[destLineIdx].rawStart
    }
    const destLine = lines[destLineIdx]
    if (destCursor >= destLine.rawEnd) {
      leaf.defProseConfirmed = true
      return false
    }

    let afterDest = destCursor
    if (text[destCursor] === '<') {
      let closeAngle = -1
      let nestedOpen = false
      for (let i = destCursor + 1; i < destLine.rawEnd; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < destLine.rawEnd && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          i += 1
          continue
        }
        if (ch === '<') {
          nestedOpen = true
          break
        }
        if (ch === '>') {
          closeAngle = i
          break
        }
      }
      if (nestedOpen || closeAngle === -1) {
        leaf.defProseConfirmed = true
        return false
      }
      afterDest = closeAngle + 1
    } else {
      let end = destCursor
      let parenDepth = 0
      let badDest = false
      while (end < destLine.rawEnd) {
        const ch = text[end]
        if (ch === '\\' && end + 1 < destLine.rawEnd && isAsciiPunctuation(text.charCodeAt(end + 1))) {
          end += 2
          continue
        }
        const code = ch.charCodeAt(0)
        // CommonMark §2.3 maps U+0000 NUL to U+FFFD rather than treating it as a control character.
        if (ch === ' ' || ch === '\t' || (code > 0 && code < 0x20) || code === 0x7f) break
        if (ch === '(') {
          parenDepth += 1
        } else if (ch === ')') {
          if (parenDepth === 0) {
            badDest = true
            break
          }
          parenDepth -= 1
        }
        end += 1
      }
      if (badDest || parenDepth !== 0 || end === destCursor) {
        leaf.defProseConfirmed = true
        return false
      }
      if (end < destLine.rawEnd && text[end] !== ' ' && text[end] !== '\t') {
        leaf.defProseConfirmed = true
        return false
      }
      afterDest = end
    }

    let wsAfter = afterDest
    while (wsAfter < destLine.rawEnd && (text[wsAfter] === ' ' || text[wsAfter] === '\t')) wsAfter += 1
    if (wsAfter < destLine.rawEnd) {
      if (wsAfter === afterDest) {
        leaf.defProseConfirmed = true
        return false
      }
      const tRes = parseRefDefTitleDry(text, lines, destLineIdx, wsAfter)
      if (tRes.status === 'closed') {
        st.idx = tRes.endLineIdx + 1
        continue
      }
      if (tRes.status === 'unclosed') {
        st.waitKind = 'title'
        st.waitLine = lines.length
        st.waitTitleOpen = tRes.open
        st.waitTitleClose = tRes.close
        return false
      }
      leaf.defProseConfirmed = true
      return false
    }
    if (destLineIdx + 1 < lines.length) {
      const nextLine = lines[destLineIdx + 1]
      const ch = nextLine.rawStart < nextLine.rawEnd ? text[nextLine.rawStart] : ''
      if (ch === '"' || ch === "'" || ch === '(') {
        const tRes = parseRefDefTitleDry(text, lines, destLineIdx + 1, nextLine.rawStart)
        if (tRes.status === 'closed') {
          st.idx = tRes.endLineIdx + 1
          continue
        }
        if (tRes.status === 'unclosed') {
          st.waitKind = 'title'
          st.waitLine = lines.length
          st.waitTitleOpen = tRes.open
          st.waitTitleClose = tRes.close
          return false
        }
        leaf.defProseConfirmed = true
        return false
      }
      st.idx = destLineIdx + 1
      continue
    }
    st.waitKind = 'maybeTitle'
    st.waitLine = lines.length
    return true
  }
  return true
}

// Emit per-cell inline blocks for a GFM §4.10 table row (capped at `maxCells`
// header columns per GFM §4.10, splitting only on unescaped `|` so `\|` stays
// inside cell content and inline code/links never cross cell boundaries).
function emitTableRowInlineBlocks(text, rowStart, rowEnd, inlineBlocks, maxCells) {
  let start = rowStart
  let end = rowEnd
  while (start < end && (text[start] === ' ' || text[start] === '\t')) start += 1
  while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1
  if (start >= end) return
  if (text[start] === '|') start += 1
  if (end > start && text[end - 1] === '|' && !(end - 2 >= start && text[end - 2] === '\\')) {
    end -= 1
  }
  let cellStart = start
  let emitted = 0
  for (let i = start; i <= end; i += 1) {
    if (i === end || (text[i] === '|' && !(i > start && text[i - 1] === '\\'))) {
      if (emitted < maxCells) {
        let cs = cellStart
        let ce = i
        while (cs < ce && (text[cs] === ' ' || text[cs] === '\t')) cs += 1
        while (ce > cs && (text[ce - 1] === ' ' || text[ce - 1] === '\t')) ce -= 1
        if (cs < ce) inlineBlocks.push({ segments: [[cs, ce]] })
      }
      emitted += 1
      cellStart = i + 1
    }
  }
}

// Strip all leading CommonMark §4.7 link reference definitions from the front of
// a paragraph's `lines` buffer in place. Root definitions (including continuation
// lines owned by a root paragraph) emit into `refDefs` and `limitViolations`;
// container definitions participate in block-boundary classification and
// CommonMark first-definition label precedence (`seenRefKeys`, when explicitly
// owned by the matched container) without emitting graph edges.
// Returns the number of lines remaining after leading definitions.
function stripLeadingRefDefs(text, lines, refDefs, seenRefKeys, limitViolations, seenLimitStarts) {
  let idx = 0
  while (idx < lines.length) {
    const first = lines[idx]
    if ((idx === 0 && first.indent > 3) || first.rawStart >= first.rawEnd || text[first.rawStart] !== '[') break

    // Exclude definitions owned by a container (`inContainer` preserves the owning
    // paragraph's container on 4+-column lazy continuations while keeping unindented
    // col <= 3 root definitions following a definition-only container as root).
    const isExcludedDef = first.inContainer
    const defStart = first.rawStart
    let labelEndLineIdx = -1
    let closeBracket = -1
    let badLabel = false
    let labelLen = 0
    let hasNonWs = false
    let firstNonWs = ''
    let rawLabel = ''

    for (let li = idx; li < lines.length; li += 1) {
      const line = lines[li]
      if (li > idx) {
        labelLen += 1
        if (labelLen <= MAX_LINK_LABEL_LEN) rawLabel += '\n'
        if (isExcludedDef && labelLen > MAX_LINK_LABEL_LEN) {
          badLabel = true
          break
        }
      }
      const segStart = li === idx ? first.rawStart + 1 : line.rawStart
      for (let i = segStart; i < line.rawEnd; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < line.rawEnd && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          if (!hasNonWs) {
            hasNonWs = true
            firstNonWs = '\\'
          }
          if (labelLen + 2 <= MAX_LINK_LABEL_LEN) rawLabel += text.slice(i, i + 2)
          labelLen += 2
          i += 1
          if (isExcludedDef && labelLen > MAX_LINK_LABEL_LEN) {
            badLabel = true
            break
          }
          continue
        }
        if (ch === '[') {
          badLabel = true
          break
        }
        if (ch === ']') {
          labelEndLineIdx = li
          closeBracket = i
          break
        }
        if (ch !== ' ' && ch !== '\t') {
          if (!hasNonWs) {
            hasNonWs = true
            firstNonWs = ch
          }
        }
        if (labelLen < MAX_LINK_LABEL_LEN) rawLabel += ch
        labelLen += 1
        if (isExcludedDef && labelLen > MAX_LINK_LABEL_LEN) {
          badLabel = true
          break
        }
      }
      if (badLabel || closeBracket !== -1) break
    }
    if (badLabel || closeBracket === -1) break
    const labelEndLine = lines[labelEndLineIdx]
    if (closeBracket + 1 >= labelEndLine.rawEnd || text[closeBracket + 1] !== ':') break

    // CommonMark §4.7 limits valid labels to 999 characters, non-empty, non-whitespace-only.
    // Ignore footnote definitions (`[^id]:`). Excluded definitions reject >999 so they remain
    // paragraph text; root definitions record `link-exceeds-scanner-limit` and stop stripping
    // so the invalid definition also stays paragraph text rather than exposing following lines.
    if (labelLen === 0 || !hasNonWs || firstNonWs === '^') break
    if (isExcludedDef && labelLen > MAX_LINK_LABEL_LEN) break

    let destLineIdx = labelEndLineIdx
    let destCursor = closeBracket + 2
    while (destCursor < labelEndLine.rawEnd && (text[destCursor] === ' ' || text[destCursor] === '\t')) destCursor += 1
    if (destCursor === labelEndLine.rawEnd) {
      if (labelEndLineIdx + 1 >= lines.length) break
      destLineIdx = labelEndLineIdx + 1
      destCursor = lines[destLineIdx].rawStart
    }
    const destLine = lines[destLineIdx]
    if (destCursor >= destLine.rawEnd) break

    let rawTarget = ''
    let targetStart = destCursor
    let afterDest = destCursor
    let destOverLimit = false
    if (text[destCursor] === '<') {
      let closeAngle = -1
      let nestedOpen = false
      for (let i = destCursor + 1; i < destLine.rawEnd; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < destLine.rawEnd && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          i += 1
          continue
        }
        if (ch === '<') {
          nestedOpen = true
          break
        }
        if (ch === '>') {
          closeAngle = i
          break
        }
      }
      if (nestedOpen || closeAngle === -1) break
      // CommonMark Example 200: empty `<>` is a valid link reference destination
      // (with an empty target that emits no graph edge).
      const destLen = closeAngle - (destCursor + 1)
      if (destLen > MAX_LINK_DEST_LEN) {
        destOverLimit = true
      } else {
        rawTarget = text.slice(destCursor + 1, closeAngle)
      }
      targetStart = destCursor + 1
      afterDest = closeAngle + 1
    } else {
      let end = destCursor
      let parenDepth = 0
      let badDest = false
      while (end < destLine.rawEnd) {
        const ch = text[end]
        if (ch === '\\' && end + 1 < destLine.rawEnd && isAsciiPunctuation(text.charCodeAt(end + 1))) {
          end += 2
          continue
        }
        const code = ch.charCodeAt(0)
        // CommonMark §2.3 maps U+0000 NUL to U+FFFD rather than treating it as a control character.
        if (ch === ' ' || ch === '\t' || (code > 0 && code < 0x20) || code === 0x7f) break
        if (ch === '(') {
          parenDepth += 1
        } else if (ch === ')') {
          if (parenDepth === 0) {
            badDest = true
            break
          }
          parenDepth -= 1
        }
        end += 1
      }
      if (badDest || parenDepth !== 0 || end === destCursor) break
      if (end < destLine.rawEnd && text[end] !== ' ' && text[end] !== '\t') break
      if (end - destCursor > MAX_LINK_DEST_LEN) {
        destOverLimit = true
      } else {
        rawTarget = text.slice(destCursor, end)
      }
      targetStart = destCursor
      afterDest = end
    }

    let wsAfter = afterDest
    while (wsAfter < destLine.rawEnd && (text[wsAfter] === ' ' || text[wsAfter] === '\t')) wsAfter += 1
    let endLineIdx = destLineIdx
    let defEnd = destLine.rawEnd
    if (wsAfter < destLine.rawEnd) {
      if (wsAfter === afterDest) break
      const titleMatch = parseRefDefTitleAcrossLines(text, lines, destLineIdx, wsAfter)
      if (!titleMatch) break
      endLineIdx = titleMatch.endLineIdx
      defEnd = titleMatch.endPos
    } else if (destLineIdx + 1 < lines.length) {
      const nextLine = lines[destLineIdx + 1]
      const titleMatch = parseRefDefTitleAcrossLines(text, lines, destLineIdx + 1, nextLine.rawStart)
      if (titleMatch) {
        endLineIdx = titleMatch.endLineIdx
        defEnd = titleMatch.endPos
      }
    }

    if (labelLen > MAX_LINK_LABEL_LEN) {
      if (!seenLimitStarts.has(defStart)) {
        seenLimitStarts.add(defStart)
        recordLimitViolation(
          limitViolations,
          { start: defStart, end: defEnd },
          `reference link label exceeds ${MAX_LINK_LABEL_LEN} UTF-16 code unit scanner limit`,
        )
      }
      // CommonMark §4.7 rejects >999-character labels: stop stripping without
      // consuming the rejected paragraph so visible inline links remain scannable
      // while neither registering a definition nor exposing a following one.
      break
    }

    idx = endLineIdx + 1

    const key = normalizeRefLabel(rawLabel)
    if (isExcludedDef) {
      // Reserve CommonMark first-definition precedence for explicit container-owned
      // definitions (`> [c]:`, `- [c]:`), without letting a lazy/unmatched continuation
      // inside an unmatched inner container shadow a following root definition.
      if (first.reserveIfExcluded && key && !seenRefKeys.has(key)) seenRefKeys.add(key)
      continue
    }

    if (destOverLimit) {
      if (key && !seenRefKeys.has(key)) seenRefKeys.add(key)
      if (!seenLimitStarts.has(defStart)) {
        seenLimitStarts.add(defStart)
        recordLimitViolation(
          limitViolations,
          { start: defStart, end: defEnd },
          `reference link destination exceeds ${MAX_LINK_DEST_LEN} UTF-16 code unit scanner limit`,
        )
      }
      continue
    }

    if (!key || seenRefKeys.has(key)) continue
    seenRefKeys.add(key)
    const { href, fragment, rawHrefLength } = decodeAndSplitDest(rawTarget)
    if (!href) continue
    refDefs.set(key, {
      href,
      fragment,
      defRange: { start: defStart, end: defEnd },
      targetRange: { start: targetStart, end: targetStart + rawHrefLength },
    })
  }
  if (idx > 0) lines.splice(0, idx)
  return lines.length
}

// Unified linear-time CommonMark 0.31.2 Phase 1 + GFM §4.10/§5.3 block-structure
// and link-reference-definition scanner from `bodyStart` to EOF. Shared by
// `unclosedFenceAtEnd` and `scanMarkdownLinksDetailed` using a real container
// stack (`blockquote` and `list` frames with monotone tab-exact column
// advancement and O(1) blank-line list-run jumps), paragraph-buffer §4.7
// leading-definition stripping, O(1) GFM task-checkbox recording, and clean
// logical inline-block emission for Phase 2.
function scanBlocksAndRefDefs(text, bodyStart, limitViolations) {
  const refDefs = new Map()
  const seenRefKeys = new Set()
  const seenLimitStarts = new Set()
  const taskCheckboxOffsets = new Set()
  const inlineBlocks = []

  const containers = [] // { kind: 'blockquote' } | { kind: 'list', padding, empty, hasChildBlock }
  const specialIndices = [] // strictly increasing indices of blockquote or empty list frames
  let openBlockQuotes = 0
  let leaf = null // null | { kind: 'paragraph'|'fence'|'html15'|'html67'|'table'|'indented', ... }

  const markDirectListChild = () => {
    const top = containers[containers.length - 1]
    if (top && top.kind === 'list') top.hasChildBlock = true
  }

  const recordListCheckboxIfPresent = (lines, isFirstListPara, owningList) => {
    if (!isFirstListPara) return
    if (lines.length === 0) {
      // A definition-only first paragraph produces no paragraph node in the list item.
      if (owningList) owningList.hasChildBlock = false
      return
    }
    const first = lines[0]
    const s = first.rawStart
    if (
      s + 3 <= first.rawEnd &&
      text[s] === '[' &&
      (text[s + 1] === ' ' || text[s + 1] === 'x' || text[s + 1] === 'X') &&
      text[s + 2] === ']'
    ) {
      // GFM §5.3 task-list item: `[ ]`/`[x]`/`[X]` at start of the first
      // paragraph of a list item, followed by whitespace (or EOL) and remaining
      // non-whitespace paragraph content. An outdented lazy continuation starting
      // with a standalone type-7 HTML tag (`- [x]\n<m>`) does not supply task
      // continuation content under micromark GFM.
      let after = s + 3
      const hasLine2Content =
        lines.length > 1 &&
        !(lines[1].lazy && matchHtmlBlockType6Or7(text.slice(lines[1].rawStart, lines[1].rawEnd), 0, true) === 7)
      if (after === first.rawEnd) {
        if (hasLine2Content) taskCheckboxOffsets.add(s)
      } else if (text[after] === ' ' || text[after] === '\t') {
        while (after < first.rawEnd && (text[after] === ' ' || text[after] === '\t')) after += 1
        if (after < first.rawEnd || hasLine2Content) {
          taskCheckboxOffsets.add(s)
        }
      }
    }
  }

  const emitLinesAsInlineBlock = (lines) => {
    if (lines.length === 0) return
    const segments = new Array(lines.length)
    for (let i = 0; i < lines.length; i += 1) {
      segments[i] = [lines[i].rawStart, lines[i].rawEnd]
    }
    inlineBlocks.push({ segments })
  }

  const closeLeaf = () => {
    if (!leaf) return
    if (leaf.kind === 'paragraph') {
      stripLeadingRefDefs(text, leaf.lines, refDefs, seenRefKeys, limitViolations, seenLimitStarts)
      recordListCheckboxIfPresent(leaf.lines, leaf.isFirstListPara, leaf.owningList)
      emitLinesAsInlineBlock(leaf.lines)
    } else if (leaf.kind === 'indented') {
      if (leaf.segments.length > 0) inlineBlocks.push({ segments: leaf.segments })
    }
    leaf = null
  }

  const truncateContainers = (keepCount) => {
    while (containers.length > keepCount) {
      const popped = containers.pop()
      if (popped.kind === 'blockquote') openBlockQuotes -= 1
    }
    while (specialIndices.length > 0 && specialIndices[specialIndices.length - 1] >= keepCount) {
      specialIndices.pop()
    }
  }

  let offset = bodyStart
  let nextLf = text.indexOf('\n', bodyStart)
  let nextCr = text.indexOf('\r', bodyStart)
  while (offset < text.length) {
    const lineStart = offset
    if (nextLf !== -1 && nextLf < lineStart) nextLf = text.indexOf('\n', lineStart)
    if (nextCr !== -1 && nextCr < lineStart) nextCr = text.indexOf('\r', lineStart)
    let rawLineEnd
    let nextOffset
    if (nextCr !== -1 && (nextLf === -1 || nextCr < nextLf)) {
      rawLineEnd = nextCr
      nextOffset = text[nextCr + 1] === '\n' ? nextCr + 2 : nextCr + 1
    } else if (nextLf !== -1) {
      rawLineEnd = nextLf
      nextOffset = nextLf + 1
    } else {
      rawLineEnd = text.length
      nextOffset = text.length
    }
    const lineSlice = text.slice(lineStart, rawLineEnd)
    offset = nextOffset

    const cur = { pos: 0, col: 0, virtualSpaces: 0 }

    // Step 1: Match open containers outer-to-inner per CommonMark Appendix A with
    // a monotone whitespace scan (O(lineSlice.length) across deep list continuations)
    // and O(1) blank-line jumps across runs of non-empty list frames (including inside
    // block quotes) via `specialIndices`.
    let matched = 0
    let matchedBlank = false
    let spCursor = 0
    let ws = scanLineWhitespace(lineSlice, cur)
    while (matched < containers.length) {
      const c = containers[matched]
      if (c.kind === 'blockquote') {
        const indent = ws.wsEndCol - cur.col
        if (!ws.wsBlank && indent <= 3 && lineSlice[ws.wsEndPos] === '>') {
          cur.pos = ws.wsEndPos + 1
          cur.col = ws.wsEndCol + 1
          cur.virtualSpaces = 0
          advanceLineSpaces(lineSlice, cur, 1)
          ws = scanLineWhitespace(lineSlice, cur)
          matched += 1
        } else {
          break
        }
      } else {
        // List item container (CommonMark §5.2).
        if (ws.wsBlank) {
          if (c.empty) break
          while (spCursor < specialIndices.length && specialIndices[spCursor] < matched) spCursor += 1
          matched = spCursor < specialIndices.length ? specialIndices[spCursor] : containers.length
          cur.pos = lineSlice.length
          cur.virtualSpaces = 0
          matchedBlank = true
          break
        }
        const indent = ws.wsEndCol - cur.col
        if (indent >= c.padding) {
          advanceLineSpaces(lineSlice, cur, c.padding)
          if (c.empty) {
            c.empty = false
            if (specialIndices.length > 0 && specialIndices[specialIndices.length - 1] === matched) {
              specialIndices.pop()
            }
          }
          matched += 1
        } else {
          break
        }
      }
    }

    let allMatched = matched === containers.length

    // Step 2: Handle non-paragraph active leaf continuation or closure.
    if (leaf && leaf.kind !== 'paragraph') {
      if (!allMatched) {
        closeLeaf()
        truncateContainers(matched)
        allMatched = true
      } else if (leaf.kind === 'fence') {
        const p = matchedBlank ? { blank: true } : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos }
        if (!p.blank && p.indent <= 3 && isFenceCloserAt(lineSlice, p.indent, p.nextPos, leaf)) {
          closeLeaf()
        }
        continue
      } else if (leaf.kind === 'html67') {
        if (matchedBlank || ws.wsBlank) {
          closeLeaf()
        }
        continue
      } else if (leaf.kind === 'html15') {
        if (!matchedBlank && leaf.endCheck(lineSlice.slice(cur.pos))) {
          closeLeaf()
        }
        continue
      } else if (leaf.kind === 'indented') {
        const p = matchedBlank ? { blank: true } : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos }
        if (p.blank) {
          if (leaf.segments.length > 0) {
            inlineBlocks.push({ segments: leaf.segments })
            leaf.segments = []
          }
          continue
        }
        if (p.indent >= 4) {
          leaf.segments.push([lineStart + p.nextPos, rawLineEnd])
          continue
        }
        closeLeaf()
      } else if (leaf.kind === 'table') {
        const p = matchedBlank
          ? { blank: true }
          : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos, nextCol: ws.wsEndCol }
        if (p.blank) {
          leaf = null
          continue
        }
        if (p.indent >= 4) {
          leaf = { kind: 'indented', segments: [[lineStart + p.nextPos, rawLineEnd]] }
          continue
        }
        // Check whether a block-level structure interrupts the GFM table; if not, stay a table row.
        const tc = lineSlice[p.nextPos]
        const tableInterrupted =
          tc === '>' ||
          (tc === '#' && isAtxHeadingAt(lineSlice, p.nextPos)) ||
          matchFenceOpenerAt(lineSlice, p.indent, p.nextPos) !== null ||
          ((tc === '*' || tc === '-' || tc === '_') && createLineThematicBreakChecker(lineSlice)(p.nextPos)) ||
          (tc === '<' &&
            (matchHtmlBlock1To5EndPredicate(lineSlice, p.nextPos) !== null ||
              matchHtmlBlockType6Or7(lineSlice, p.nextPos, true) > 0)) ||
          matchListMarkerAt(lineSlice, p, false) !== null
        if (!tableInterrupted) {
          emitTableRowInlineBlocks(text, lineStart + p.nextPos, rawLineEnd, inlineBlocks, leaf.headerCells)
          continue
        }
        leaf = null
      }
    }

    // Step 3: Check new container/leaf block starts on the remaining line, or
    // append to / lazily continue an open paragraph leaf.
    let openedContainerOnLine = false
    let checkThematicBreak = null
    const isThematicBreakAt = (pos) => {
      if (!checkThematicBreak) checkThematicBreak = createLineThematicBreakChecker(lineSlice)
      return checkThematicBreak(pos)
    }

    const closeUnmatchedForNewBlock = () => {
      if (leaf) closeLeaf()
      if (!allMatched) {
        truncateContainers(matched)
        allMatched = true
      }
    }

    let p = matchedBlank
      ? { blank: true, indent: 0, nextPos: lineSlice.length, nextCol: cur.col }
      : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos, nextCol: ws.wsEndCol }

    while (true) {
      if (p.blank) {
        if (leaf) closeLeaf()
        if (!allMatched) truncateContainers(matched)
        break
      }

      if (p.indent >= 4) {
        if (leaf?.kind === 'paragraph') {
          const ownsContainer = allMatched && (matched > 0 || openedContainerOnLine)
          leaf.lines.push({
            rawStart: lineStart + p.nextPos,
            rawEnd: rawLineEnd,
            indent: p.indent,
            inContainer: ownsContainer || leaf.inContainer,
            reserveIfExcluded: ownsContainer,
            lazy: !allMatched,
          })
        } else {
          closeUnmatchedForNewBlock()
          markDirectListChild()
          leaf = { kind: 'indented', segments: [[lineStart + p.nextPos, rawLineEnd]] }
        }
        break
      }

      const ch = lineSlice[p.nextPos]

      // 1. Block quote marker (`>`).
      if (ch === '>') {
        closeUnmatchedForNewBlock()
        markDirectListChild()
        specialIndices.push(containers.length)
        containers.push({ kind: 'blockquote' })
        openBlockQuotes += 1
        openedContainerOnLine = true
        matched = containers.length
        allMatched = true
        cur.pos = p.nextPos + 1
        cur.col = p.nextCol + 1
        cur.virtualSpaces = 0
        advanceLineSpaces(lineSlice, cur, 1)
        p = peekLineIndent(lineSlice, cur)
        continue
      }

      // 2. ATX heading (`#`).
      if (ch === '#' && isAtxHeadingAt(lineSlice, p.nextPos)) {
        closeUnmatchedForNewBlock()
        markDirectListChild()
        let s = p.nextPos
        while (s < lineSlice.length && lineSlice[s] === '#') s += 1
        while (s < lineSlice.length && (lineSlice[s] === ' ' || lineSlice[s] === '\t')) s += 1
        let e = lineSlice.length
        while (e > s && (lineSlice[e - 1] === ' ' || lineSlice[e - 1] === '\t')) e -= 1
        let hashStart = e
        while (hashStart > s && lineSlice[hashStart - 1] === '#') hashStart -= 1
        if (hashStart < e && (hashStart === s || lineSlice[hashStart - 1] === ' ' || lineSlice[hashStart - 1] === '\t')) {
          e = hashStart
          while (e > s && (lineSlice[e - 1] === ' ' || lineSlice[e - 1] === '\t')) e -= 1
        }
        if (s < e) inlineBlocks.push({ segments: [[lineStart + s, lineStart + e]] })
        break
      }

      // 3. Fenced code block opener (``` or ~~~).
      const fenceOpen = matchFenceOpenerAt(lineSlice, p.indent, p.nextPos)
      if (fenceOpen) {
        closeUnmatchedForNewBlock()
        markDirectListChild()
        leaf = {
          kind: 'fence',
          ...fenceOpen,
          indent: p.nextCol,
          start: lineStart + p.nextPos,
          hasBlockQuote: openBlockQuotes > 0,
        }
        break
      }

      // 4. HTML block types 1–7.
      if (ch === '<') {
        const endCheck = matchHtmlBlock1To5EndPredicate(lineSlice, p.nextPos)
        if (endCheck) {
          closeUnmatchedForNewBlock()
          markDirectListChild()
          if (!endCheck(lineSlice.slice(p.nextPos))) {
            leaf = { kind: 'html15', endCheck }
          }
          break
        }
        // CommonMark §4.6: type-6 HTML can interrupt a paragraph; type-7 HTML cannot
        // interrupt a same-container paragraph (even a definition-only one, matching
        // CommonMark.js and micromark). On a lazy/outdented line (`!allMatched`),
        // an O(1)-amortized incremental check allows type-7 HTML only when the
        // unmatched inner container's buffered paragraph consists solely of complete
        // §4.7 definitions, and keeps the HTML block inside that unmatched inner
        // container (matching micromark) so the next outdented line closes it rather
        // than being swallowed (Opus R18-1, R18-2, Sol R18 #1).
        let lazyType7 = false
        let htmlKind = matchHtmlBlockType6Or7(lineSlice, p.nextPos, false)
        if (htmlKind === 0 && matchHtmlBlockType6Or7(lineSlice, p.nextPos, true) === 7) {
          if (leaf?.kind !== 'paragraph') {
            htmlKind = 7
          } else if (!allMatched && isParagraphDefOnlyLazyCheck(text, leaf)) {
            htmlKind = 7
            lazyType7 = true
          }
        }
        if (htmlKind > 0) {
          if (lazyType7) {
            closeLeaf()
          } else {
            closeUnmatchedForNewBlock()
            markDirectListChild()
          }
          leaf = { kind: 'html67' }
          break
        }
      }

      // 5. Setext heading underline (only when all containers matched an open paragraph
      // with at least one content line remaining after stripping leading §4.7 definitions).
      if (allMatched && leaf?.kind === 'paragraph' && (ch === '=' || ch === '-') && isSetextUnderlineAt(lineSlice, p.nextPos)) {
        const remaining = stripLeadingRefDefs(
          text,
          leaf.lines,
          refDefs,
          seenRefKeys,
          limitViolations,
          seenLimitStarts,
        )
        if (remaining > 0) {
          emitLinesAsInlineBlock(leaf.lines)
          leaf = null
          break
        }
        // Paragraph consisted solely of definitions: fall through so `---` can be a
        // thematic break and `===` starts a new paragraph (CommonMark Example 197).
        if (leaf.isFirstListPara && leaf.owningList) leaf.owningList.hasChildBlock = false
        leaf = null
      }

      // 6. Thematic break (`---`, `***`, `___`).
      if ((ch === '*' || ch === '-' || ch === '_') && isThematicBreakAt(p.nextPos)) {
        closeUnmatchedForNewBlock()
        markDirectListChild()
        break
      }

      // 7. List item marker (CommonMark §5.2 / §5.3). Checked before GFM table delimiter
      // rows so `- | - |` interrupts as a bullet list item rather than a table delimiter.
      const interruptingPara = allMatched && leaf?.kind === 'paragraph'
      const lm = matchListMarkerAt(lineSlice, p, interruptingPara)
      if (lm) {
        closeUnmatchedForNewBlock()
        markDirectListChild()
        if (lm.isEmpty) specialIndices.push(containers.length)
        containers.push({ kind: 'list', padding: lm.padding, empty: lm.isEmpty, hasChildBlock: false })
        openedContainerOnLine = true
        matched = containers.length
        allMatched = true
        cur.pos = lm.afterMarker
        cur.col = lm.afterCol
        cur.virtualSpaces = 0
        advanceLineSpaces(lineSlice, cur, lm.spacesAfterMarker)
        if (lm.isEmpty) break
        p = peekLineIndent(lineSlice, cur)
        continue
      }

      // 8. GFM §4.10 table delimiter row following an open paragraph in the same container.
      // Check header-row indent (<= 3) and cell count before stripping leading definitions
      // from lines preceding the header row (an accepted table header belongs to the
      // table, not definition extraction; guarantees O(N) stripping per paragraph).
      if (allMatched && leaf?.kind === 'paragraph') {
        const delimCells = parseGfmTableDelimiterCellCount(lineSlice, p.nextPos)
        if (delimCells > 0) {
          const headerEntry = leaf.lines[leaf.lines.length - 1]
          if (headerEntry.indent <= 3) {
            const headerSlice = text.slice(headerEntry.rawStart, headerEntry.rawEnd)
            if (headerSlice.trim().length > 0 && countGfmTableCells(headerSlice) === delimCells) {
              if (leaf.lines.length > 1) {
                const preceding = leaf.lines.slice(0, -1)
                stripLeadingRefDefs(
                  text,
                  preceding,
                  refDefs,
                  seenRefKeys,
                  limitViolations,
                  seenLimitStarts,
                )
                recordListCheckboxIfPresent(preceding, leaf.isFirstListPara, leaf.owningList)
                emitLinesAsInlineBlock(preceding)
              }
              emitTableRowInlineBlocks(text, headerEntry.rawStart, headerEntry.rawEnd, inlineBlocks, delimCells)
              leaf = { kind: 'table', headerCells: delimCells }
              break
            }
          }
        }
      }

      // 9. Ordinary paragraph line (either continuing/lazily continuing `leaf`, or
      // opening a new paragraph after closing any unmatched containers).
      const explicitContainer = matched > 0 || openedContainerOnLine
      if (leaf?.kind === 'paragraph') {
        leaf.lines.push({
          rawStart: lineStart + p.nextPos,
          rawEnd: rawLineEnd,
          indent: p.indent,
          inContainer: explicitContainer,
          reserveIfExcluded: explicitContainer,
          lazy: !allMatched,
        })
      } else {
        if (!allMatched) truncateContainers(matched)
        const top = containers[containers.length - 1]
        const isFirstListPara = Boolean(top && top.kind === 'list' && !top.hasChildBlock)
        if (top && top.kind === 'list') top.hasChildBlock = true
        const lineEntry = {
          rawStart: lineStart + p.nextPos,
          rawEnd: rawLineEnd,
          indent: p.indent,
          inContainer: explicitContainer,
          reserveIfExcluded: explicitContainer,
        }
        leaf = {
          kind: 'paragraph',
          lines: [lineEntry],
          inContainer: explicitContainer,
          isFirstListPara,
          owningList: isFirstListPara ? top : null,
          defProseConfirmed: !(p.indent <= 3 && lineEntry.rawStart < rawLineEnd && text[lineEntry.rawStart] === '['),
          defState: null,
        }
      }
      break
    }
  }

  let openFence = null
  if (leaf?.kind === 'fence') {
    if (!leaf.hasBlockQuote) {
      openFence = { char: leaf.char, length: leaf.length, indent: leaf.indent, start: leaf.start }
    }
  } else {
    closeLeaf()
  }
  return { openFence, refDefs, seenRefKeys, taskCheckboxOffsets, inlineBlocks }
}

function isAsciiAlnum(code) {
  return isAsciiLetter(code) || isAsciiDigit(code)
}

function isEmailLocalChar(code) {
  return (
    isAsciiAlnum(code) ||
    code === 0x2e || // .
    code === 0x21 || // !
    code === 0x23 || // #
    code === 0x24 || // $
    code === 0x25 || // %
    code === 0x26 || // &
    code === 0x27 || // '
    code === 0x2a || // *
    code === 0x2b || // +
    code === 0x2f || // /
    code === 0x3d || // =
    code === 0x3f || // ?
    code === 0x5e || // ^
    code === 0x5f || // _
    code === 0x60 || // `
    code === 0x7b || // {
    code === 0x7c || // |
    code === 0x7d || // }
    code === 0x7e || // ~
    code === 0x2d // -
  )
}

// Zero-regex, strictly O(N)-amortized CommonMark 0.31.2 §6.5 (URI / email autolink)
// and §6.6 (inline raw HTML open tag, close tag, comment, processing instruction,
// declaration, CDATA) matcher operating on a single Phase 2 logical block `buf`.
// Delimiter lookups are bounded strictly to `buf` and reuse monotone next-position
// cursors (`nextGt`, `nextCommentEnd`, `nextPiEnd`, `nextCdataEnd`), quote
// watermarks (`noDQuoteFrom`, `noSQuoteFrom`), and `failedAttrPos` memoization
// so repeated unclosed comments or opening tags stay strictly O(buf.length) (Sol R19 #1).
function matchInlineHtmlOrAutolinkEnd(buf, pos, limits) {
  const limit = buf.length
  if (pos + 2 >= limit || buf[pos] !== '<') return -1
  const c1 = buf.charCodeAt(pos + 1)

  const findMonotone = (key, needle, from) => {
    if (limits[key] === -1) return -1
    if (limits[key] < from) limits[key] = buf.indexOf(needle, from)
    return limits[key]
  }

  // 1. Closing tag: `</tagName ws*>`
  if (c1 === 0x2f) {
    let i = pos + 2
    if (i >= limit || !isAsciiLetter(buf.charCodeAt(i))) return -1
    i += 1
    while (i < limit) {
      const code = buf.charCodeAt(i)
      if (isAsciiAlnum(code) || code === 0x2d) i += 1
      else break
    }
    while (i < limit) {
      const ch = buf[i]
      if (ch === ' ' || ch === '\t' || ch === '\n') i += 1
      else break
    }
    return i < limit && buf[i] === '>' ? i + 1 : -1
  }

  // 2. HTML comment (`<!-->`, `<!--->`, `<!--...-->`), CDATA (`<![CDATA[...]]>`),
  //    or declaration (`<!NAME ...>`).
  if (c1 === 0x21) {
    if (buf.startsWith('<!--', pos)) {
      if (pos + 4 < limit && buf[pos + 4] === '>') return pos + 5
      if (pos + 5 < limit && buf[pos + 4] === '-' && buf[pos + 5] === '>') return pos + 6
      const end = findMonotone('nextCommentEnd', '-->', pos + 4)
      return end !== -1 ? end + 3 : -1
    }
    if (buf.startsWith('<![CDATA[', pos)) {
      const end = findMonotone('nextCdataEnd', ']]>', pos + 9)
      return end !== -1 ? end + 3 : -1
    }
    // CommonMark 0.31.2 §6.6 declaration: `<!` + ASCII letter + `[^>]*>`.
    if (pos + 2 < limit && isAsciiLetter(buf.charCodeAt(pos + 2))) {
      const gt = findMonotone('nextGt', '>', pos + 3)
      return gt !== -1 ? gt + 1 : -1
    }
    return -1
  }

  // 3. Processing instruction: `<? ... ?>`
  if (c1 === 0x3f) {
    const end = findMonotone('nextPiEnd', '?>', pos + 2)
    return end !== -1 ? end + 2 : -1
  }

  // Remaining constructs (URI autolink, HTML open tag, email autolink) all require a `>` in `buf`.
  const firstGt = findMonotone('nextGt', '>', pos + 2)
  if (firstGt === -1) return -1

  if (isAsciiLetter(c1)) {
    // 4a. CommonMark §6.5 URI autolink: `<scheme:non-ws-non-angle*>` (scheme len 2..32).
    let si = pos + 2
    const schemeLimit = Math.min(firstGt, pos + 33)
    while (si < schemeLimit) {
      const code = buf.charCodeAt(si)
      if (isAsciiAlnum(code) || code === 0x2b || code === 0x2e || code === 0x2d) si += 1
      else break
    }
    if (si >= pos + 3 && si < firstGt && buf[si] === ':') {
      let validUri = true
      for (let j = si + 1; j < firstGt; j += 1) {
        const code = buf.charCodeAt(j)
        if (code <= 0x20 || code === 0x7f || code === 0x3c) {
          validUri = false
          break
        }
      }
      if (validUri) return firstGt + 1
    }

    // 4b. CommonMark §6.6 HTML open tag: `<tagName (ws attr)* ws? /?>`.
    let i = pos + 2
    while (i < limit) {
      const code = buf.charCodeAt(i)
      if (isAsciiAlnum(code) || code === 0x2d) i += 1
      else break
    }
    const visitedAttrStarts = []
    let openFailed = false
    while (i < limit) {
      if (limits.failedAttrPos && limits.failedAttrPos.has(i)) {
        openFailed = true
        break
      }
      const wsStart = i
      while (i < limit) {
        const ch = buf[i]
        if (ch === ' ' || ch === '\t' || ch === '\n') i += 1
        else break
      }
      const hadWs = i > wsStart
      if (i >= limit) {
        openFailed = true
        break
      }
      if (buf[i] === '>') return i + 1
      if (buf[i] === '/' && i + 1 < limit && buf[i + 1] === '>') return i + 2
      if (!hadWs || !isHtmlAttrNameStart(buf.charCodeAt(i))) {
        openFailed = true
        break
      }
      visitedAttrStarts.push(wsStart)
      i += 1
      while (i < limit && isHtmlAttrNameChar(buf.charCodeAt(i))) i += 1
      const afterName = i
      while (i < limit) {
        const ch = buf[i]
        if (ch === ' ' || ch === '\t' || ch === '\n') i += 1
        else break
      }
      if (i < limit && buf[i] === '=') {
        i += 1
        while (i < limit) {
          const ch = buf[i]
          if (ch === ' ' || ch === '\t' || ch === '\n') i += 1
          else break
        }
        if (i >= limit) {
          openFailed = true
          break
        }
        const q = buf[i]
        if (q === '"' || q === "'") {
          const searchFrom = i + 1
          const noQuoteFrom = q === '"' ? limits.noDQuoteFrom : limits.noSQuoteFrom
          if (searchFrom >= noQuoteFrom) {
            openFailed = true
            break
          }
          const closeQ = buf.indexOf(q, searchFrom)
          if (closeQ === -1) {
            if (q === '"' && searchFrom < limits.noDQuoteFrom) limits.noDQuoteFrom = searchFrom
            if (q === "'" && searchFrom < limits.noSQuoteFrom) limits.noSQuoteFrom = searchFrom
            openFailed = true
            break
          }
          i = closeQ + 1
        } else {
          const valStart = i
          while (i < limit) {
            const vc = buf[i]
            if (
              vc === ' ' ||
              vc === '\t' ||
              vc === '\n' ||
              vc === '"' ||
              vc === "'" ||
              vc === '=' ||
              vc === '<' ||
              vc === '>' ||
              vc === '`'
            ) {
              break
            }
            i += 1
          }
          if (i === valStart) {
            openFailed = true
            break
          }
        }
      } else {
        i = afterName
      }
    }
    if (openFailed && visitedAttrStarts.length > 0) {
      if (!limits.failedAttrPos) limits.failedAttrPos = new Set()
      for (const p of visitedAttrStarts) limits.failedAttrPos.add(p)
    }
  }

  // 5. CommonMark §6.5 email autolink: `<local@domain>`.
  if (isEmailLocalChar(c1) && firstGt >= pos + 4) {
    let atPos = -1
    for (let j = pos + 1; j < firstGt; j += 1) {
      const code = buf.charCodeAt(j)
      if (code === 0x40) {
        atPos = j
        break
      }
      if (!isEmailLocalChar(code)) return -1
    }
    if (atPos > pos + 1 && atPos + 1 < firstGt) {
      let labelStart = atPos + 1
      let validDomain = true
      for (let j = atPos + 1; j <= firstGt; j += 1) {
        if (j === firstGt || buf[j] === '.') {
          const len = j - labelStart
          if (
            len < 1 ||
            len > 63 ||
            !isAsciiAlnum(buf.charCodeAt(labelStart)) ||
            !isAsciiAlnum(buf.charCodeAt(j - 1))
          ) {
            validDomain = false
            break
          }
          labelStart = j + 1
        } else {
          const code = buf.charCodeAt(j)
          if (!isAsciiAlnum(code) && code !== 0x2d) {
            validDomain = false
            break
          }
        }
      }
      if (validDomain) return firstGt + 1
    }
  }
  return -1
}

// Parse a CommonMark §6.3 inline link destination + optional title starting right
// after `(` inside a Phase 2 logical block `buf`. Strict CommonMark §6.3 (no
// unangled spaces inside destinations). Returns `{ destStart, destEnd, closeParen,
// destOverLimit, titleOverLimit }` or `null`.
function parseInlineDestAndTitle(buf, from, limits) {
  if (from >= limits.noCloseParenFrom) return null
  if (limits.nextCloseParen === -1) return null
  if (limits.nextCloseParen < from) {
    limits.nextCloseParen = buf.indexOf(')', from)
    if (limits.nextCloseParen === -1) {
      if (from < limits.noCloseParenFrom) limits.noCloseParenFrom = from
      return null
    }
  }

  let i = from
  let sawNewline = false
  while (i < buf.length) {
    const ch = buf[i]
    if (ch === ' ' || ch === '\t') {
      i += 1
    } else if (ch === '\n') {
      if (sawNewline) return null
      sawNewline = true
      i += 1
    } else {
      break
    }
  }
  if (i >= buf.length) return null

  // Empty `()` destination (including whitespace/single newline between parens).
  if (buf[i] === ')') {
    return { destStart: i, destEnd: i, closeParen: i, destOverLimit: false, titleOverLimit: false }
  }

  if (buf[i] === '<') {
    const innerStart = i + 1
    let closeAngle = -1
    for (let j = innerStart; j < buf.length; j += 1) {
      const ch = buf[j]
      if (ch === '\\' && j + 1 < buf.length && isAsciiPunctuation(buf.charCodeAt(j + 1))) {
        j += 1
        continue
      }
      if (ch === '\n' || ch === '<') return null
      if (ch === '>') {
        closeAngle = j
        break
      }
    }
    if (closeAngle === -1) return null
    const after = findInlineCloseAfterDest(buf, closeAngle + 1, limits)
    if (after.closeParen === -1) return null
    return {
      destStart: innerStart,
      destEnd: closeAngle,
      closeParen: after.closeParen,
      destOverLimit: closeAngle - innerStart > MAX_LINK_DEST_LEN,
      titleOverLimit: after.titleOverLimit,
    }
  }

  // Unangled CommonMark §6.3 destination with balanced parentheses (`<= 32` depth)
  // and backslash-escaped ASCII punctuation.
  let j = i
  let parenDepth = 0
  let destEnd = -1
  let closeParen = -1
  while (j < buf.length) {
    const ch = buf[j]
    if (ch === '\\' && j + 1 < buf.length && isAsciiPunctuation(buf.charCodeAt(j + 1))) {
      j += 2
      continue
    }
    const code = ch.charCodeAt(0)
    if (ch === ' ' || ch === '\t' || ch === '\n') {
      if (parenDepth > 0) return null
      destEnd = j
      break
    }
    if (code < 0x20 || code === 0x7f) return null
    if (ch === '(') {
      parenDepth += 1
      if (parenDepth > MAX_INLINE_PAREN_DEPTH) return null
    } else if (ch === ')') {
      if (parenDepth === 0) {
        destEnd = j
        closeParen = j
        break
      }
      parenDepth -= 1
    }
    j += 1
  }
  if (destEnd <= i) return null
  let titleOverLimit = false
  if (closeParen === -1) {
    const after = findInlineCloseAfterDest(buf, destEnd, limits)
    if (after.closeParen === -1) return null
    closeParen = after.closeParen
    titleOverLimit = after.titleOverLimit
  }
  return {
    destStart: i,
    destEnd,
    closeParen,
    destOverLimit: destEnd - i > MAX_LINK_DEST_LEN,
    titleOverLimit,
  }
}

// Parse a CommonMark §6.3 reference label starting right after `[` in `buf`,
// bounded by `MAX_LINK_LABEL_LEN` logical characters. Returns `{ close, label }` or null.
function parseRefLabelAt(buf, start) {
  const maxEnd = Math.min(buf.length, start + MAX_LINK_LABEL_LEN + 1)
  for (let i = start; i < maxEnd; i += 1) {
    const ch = buf[i]
    if (ch === '\\' && i + 1 < buf.length && isAsciiPunctuation(buf.charCodeAt(i + 1))) {
      if (i + 2 - start > MAX_LINK_LABEL_LEN + 1) return null
      i += 1
      continue
    }
    if (ch === '[') return null
    if (ch === ']') {
      if (i - start > MAX_LINK_LABEL_LEN) return null
      return { close: i, label: buf.slice(start, i) }
    }
  }
  return null
}

function hasUnescapedBracket(buf, start, end) {
  for (let i = start; i < end; i += 1) {
    const ch = buf[i]
    if (ch === '\\' && i + 1 < end && isAsciiPunctuation(buf.charCodeAt(i + 1))) {
      i += 1
      continue
    }
    if (ch === '[' || ch === ']') return true
  }
  return false
}

// Zero-backtracking wikilink matcher (`[[target#frag|alias]]`) at `buf[pos..]`
// where `buf[pos] === '[' && buf[pos + 1] === '['`.
function matchWikilinkAt(buf, pos, limits) {
  if (limits.nextDoubleClose === -1) return null
  if (limits.nextDoubleClose < pos + 2) {
    limits.nextDoubleClose = buf.indexOf(']]', pos + 2)
    if (limits.nextDoubleClose === -1) return null
  }
  let i = pos + 2
  const rawTargetStart = i
  while (i < buf.length) {
    const ch = buf[i]
    if (ch === '[' || ch === ']' || ch === '|' || ch === '#' || ch === '^') break
    i += 1
  }
  const rawTargetEnd = i
  if (rawTargetEnd <= rawTargetStart) return null
  let fragStart = i
  let fragEnd = i
  if (i < buf.length && (buf[i] === '#' || buf[i] === '^')) {
    i += 1
    while (i < buf.length) {
      const ch = buf[i]
      if (ch === '[' || ch === ']' || ch === '|') break
      i += 1
    }
    fragEnd = i
  }
  if (i < buf.length && buf[i] === '|') {
    i += 1
    while (i < buf.length) {
      const ch = buf[i]
      if (ch === '[' || ch === ']') break
      i += 1
    }
  }
  if (i + 1 < buf.length && buf[i] === ']' && buf[i + 1] === ']') {
    const rawTarget = buf.slice(rawTargetStart, rawTargetEnd)
    // Anchor `targetRange` to the JS `.trim()`-trimmed target text via the shared
    // `normalizeWikilinkTarget` helper so leading/trailing Unicode whitespace,
    // surrounding line breaks, and container prefixes (`> ` / `- > `) never sit
    // inside the rewritten target span (Sol R20 #3, Opus R21-1, Sol R22 #1, Opus R22-1).
    const trimmedTarget = normalizeWikilinkTarget(rawTarget)
    if (!trimmedTarget) return null
    const lead = rawTarget.indexOf(trimmedTarget)
    const targetStart = rawTargetStart + lead
    const targetEnd = targetStart + trimmedTarget.length
    return {
      end: i + 2,
      targetStart,
      targetEnd,
      href: trimmedTarget,
      fragment: fragEnd > fragStart ? buf.slice(fragStart, fragEnd) : '',
    }
  }
  return null
}

// Single-pass left-to-right CommonMark 0.31.2 Appendix A Phase 2 inline scanner
// over one logical inline block (`{ segments: [[rawStart, rawEnd], ...] }`).
// Resolves §2.4 backslash escapes, §6.1 code spans, §6.5 URI/email autolinks,
// §6.6 inline raw HTML, wikilinks, and §6.3 inline/full/collapsed/shortcut links
// and embeds with a real bracket stack and exact original-source UTF-16 offset mapping.
function scanInlineBlock(text, block, refDefs, seenRefKeys, taskCheckboxOffsets, usedDefs, found, limitViolations) {
  const segments = block.segments
  if (segments.length === 0) return

  let buf
  let segBufStarts = null
  const singleSeg = segments.length === 1
  const singleStart = segments[0][0]
  if (singleSeg) {
    buf = text.slice(singleStart, segments[0][1])
  } else {
    const parts = new Array(segments.length)
    segBufStarts = new Array(segments.length)
    let acc = 0
    for (let i = 0; i < segments.length; i += 1) {
      const [s, e] = segments[i]
      segBufStarts[i] = acc
      parts[i] = text.slice(s, e)
      acc += e - s + 1
    }
    buf = parts.join('\n')
  }
  if (buf.length === 0) return

  // Fast skip when block has no link/wikilink openers (`[`): no links can exist here.
  if (buf.indexOf('[') === -1) return

  // CommonMark §2.3 replaces U+0000 NUL with U+FFFD (same 1 UTF-16 code unit, preserving exact offsets).
  buf = normalizeMarkdownNul(buf)

  const mapStart = singleSeg
    ? (b) => singleStart + b
    : (b) => {
        let lo = 0
        let hi = segBufStarts.length - 1
        let idx = 0
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1
          if (segBufStarts[mid] <= b) {
            idx = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
        const [rs, re] = segments[idx]
        const offsetInSeg = b - segBufStarts[idx]
        return offsetInSeg <= re - rs ? rs + offsetInSeg : re
      }
  const mapEnd = singleSeg
    ? (b) => singleStart + b
    : (b) => {
        if (b <= 0) return mapStart(0)
        const last = b - 1
        let lo = 0
        let hi = segBufStarts.length - 1
        let idx = 0
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1
          if (segBufStarts[mid] <= last) {
            idx = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
        const [rs, re] = segments[idx]
        const offsetInSeg = last - segBufStarts[idx]
        if (offsetInSeg < re - rs) return rs + offsetInSeg + 1
        // Exclusive endpoint after a synthetic `\n` spans the full physical line break (`\r\n`, `\n`, or `\r`).
        return text[re] === '\r' && text[re + 1] === '\n' ? re + 2 : Math.min(text.length, re + 1)
      }

  // Pre-index all contiguous backtick runs in `buf` once (O(buf.length)) so every
  // §6.1 code-span closing lookup is O(1) amortized while preserving raw `\` inside spans.
  let backtickByLen = null
  let backtickCursors = null
  if (buf.indexOf('`') !== -1) {
    backtickByLen = new Map()
    backtickCursors = new Map()
    const runRe = /`+/g
    let m
    while ((m = runRe.exec(buf))) {
      const len = m[0].length
      let list = backtickByLen.get(len)
      if (!list) {
        list = []
        backtickByLen.set(len, list)
      }
      list.push(m.index)
    }
  }

  const createBlockLimits = () => ({
    nextGt: -2,
    nextCommentEnd: -2,
    nextPiEnd: -2,
    nextCdataEnd: -2,
    nextCloseParen: -2,
    nextDoubleClose: -2,
    nextBacktick: -2,
    nextLt: -2,
    noDQuoteFrom: buf.length,
    noSQuoteFrom: buf.length,
    noCloseParenFrom: buf.length,
    failedAttrPos: null,
  })
  const limits = createBlockLimits()
  // Speculative wikilink lookahead uses an isolated monotone cursor state so a
  // rejected wikilink never advances the committed main scan's delimiter cursors (Sol R21 #1).
  let wikiLimits = null
  const getWikiLimits = () => (wikiLimits ??= createBlockLimits())

  // `bracketStack` frames record `emitsCheckpoint` into `blockEmits`. Because
  // bracket pairing is strictly LIFO, every emit created inside `[openPos, pos]`
  // lies at indices `[opener.emitsCheckpoint .. blockEmits.length - 1]`.
  // Image frames also carry `belowDeactivated` so `deactivateEnclosingLinks`
  // visits every link or image frame at most once (strictly O(1) amortized).
  const bracketStack = [] // { openBracketPos, isImage, active, belowDeactivated, emitsCheckpoint }
  const blockEmits = []
  let wikiBacktickCursors = null

  const deactivateEnclosingLinks = () => {
    for (let k = bracketStack.length - 1; k >= 0; k -= 1) {
      const frame = bracketStack[k]
      if (frame.isImage) {
        if (frame.belowDeactivated) break
        frame.belowDeactivated = true
      } else {
        if (!frame.active) break
        frame.active = false
      }
    }
  }

  const dropWikisFromCheckpoint = (checkpoint) => {
    let write = checkpoint
    for (let k = checkpoint; k < blockEmits.length; k += 1) {
      if (blockEmits[k].kind !== 'wiki') {
        blockEmits[write] = blockEmits[k]
        write += 1
      }
    }
    blockEmits.length = write
  }

  const hasSpanCrossingWikiClose = (innerStart, closePos) => {
    // Reject a candidate `[[...]]` whose closing `]]` falls inside a CommonMark
    // §6.1 code span or §6.5/§6.6 inline HTML/autolink opened inside the wikilink.
    // Uses a separate monotone `wikiBacktickCursors` map (since `matchWikilinkAt`
    // rejects `[`, successive lookahead spans are strictly disjoint and increasing).
    let k = innerStart
    while (k < closePos) {
      const ch = buf[k]
      if (ch === '\\' && k + 1 < closePos && isAsciiPunctuation(buf.charCodeAt(k + 1))) {
        k += 2
        continue
      }
      if (ch === '`') {
        let runEnd = k + 1
        while (runEnd < buf.length && buf[runEnd] === '`') runEnd += 1
        const openLen = runEnd - k
        const list = backtickByLen?.get(openLen)
        if (list) {
          if (!wikiBacktickCursors) wikiBacktickCursors = new Map()
          let c = wikiBacktickCursors.get(openLen) ?? 0
          while (c < list.length && list[c] < runEnd) c += 1
          if (c < list.length) {
            const spanEnd = list[c] + openLen
            if (spanEnd > closePos) {
              wikiBacktickCursors.set(openLen, c)
              return true
            }
            wikiBacktickCursors.set(openLen, c + 1)
            k = spanEnd
            continue
          }
          wikiBacktickCursors.set(openLen, list.length)
        }
        k = runEnd
        continue
      }
      if (ch === '<') {
        const htmlEnd = matchInlineHtmlOrAutolinkEnd(buf, k, getWikiLimits())
        if (htmlEnd !== -1) {
          if (htmlEnd > closePos) return true
          k = htmlEnd
          continue
        }
      }
      k += 1
    }
    return false
  }

  const tryMatchWikilink = (wStart, embed) => {
    const wiki = matchWikilinkAt(buf, wStart, limits)
    if (!wiki) return -1
    const closePos = wiki.end - 2
    let hasSpecial = false
    if (backtickByLen && limits.nextBacktick !== -1) {
      if (limits.nextBacktick < wStart + 2) limits.nextBacktick = buf.indexOf('`', wStart + 2)
      if (limits.nextBacktick !== -1 && limits.nextBacktick < closePos) hasSpecial = true
    }
    if (!hasSpecial && limits.nextLt !== -1) {
      if (limits.nextLt < wStart + 2) limits.nextLt = buf.indexOf('<', wStart + 2)
      if (limits.nextLt !== -1 && limits.nextLt < closePos) hasSpecial = true
    }
    if (hasSpecial && hasSpanCrossingWikiClose(wStart + 2, closePos)) return -1
    // Yield to CommonMark inline/full-ref links (`[[literal]](./missing.md)`, `[[literal]][r]`)
    // and to adjacent `[` constructs when the complete raw inner label is itself a live shortcut
    // reference (`[[a]][]`, `[[a|b]][]`, `[[a#Part]][z](./ok.md)` per CommonMark Example 559).
    if (buf[wiki.end] === '(' && parseInlineDestAndTitle(buf, wiki.end + 1, getWikiLimits()) !== null) {
      return -1
    }
    if (buf[wiki.end] === '[' && seenRefKeys.size > 0) {
      const ref2 = parseRefLabelAt(buf, wiki.end + 1)
      if (ref2 && ref2.label.trim().length > 0 && seenRefKeys.has(normalizeRefLabel(ref2.label))) {
        return -1
      }
      if (closePos - (wStart + 2) <= MAX_LINK_LABEL_LEN) {
        const innerKey = normalizeRefLabel(buf.slice(wStart + 2, closePos))
        if (innerKey && seenRefKeys.has(innerKey)) return -1
      }
    }
    blockEmits.push({
      kind: 'wiki',
      embed,
      wStart,
      wEnd: wiki.end,
      targetStart: wiki.targetStart,
      targetEnd: wiki.targetEnd,
      href: wiki.href,
      fragment: wiki.fragment,
    })
    return wiki.end
  }

  let pos = 0
  while (pos < buf.length) {
    const ch = buf[pos]

    // 1. CommonMark §2.4 backslash escape of ASCII punctuation.
    if (ch === '\\' && pos + 1 < buf.length && isAsciiPunctuation(buf.charCodeAt(pos + 1))) {
      pos += 2
      continue
    }

    // 2. CommonMark §6.1 inline code span (same precedence as §6.5 autolink & §6.6 raw HTML).
    if (ch === '`') {
      let runEnd = pos + 1
      while (runEnd < buf.length && buf[runEnd] === '`') runEnd += 1
      const openLen = runEnd - pos
      const list = backtickByLen?.get(openLen)
      if (list) {
        let c = backtickCursors.get(openLen) ?? 0
        while (c < list.length && list[c] < runEnd) c += 1
        if (c < list.length) {
          const closeStart = list[c]
          backtickCursors.set(openLen, c + 1)
          pos = closeStart + openLen
          continue
        }
        backtickCursors.set(openLen, list.length)
      }
      pos = runEnd
      continue
    }

    // 3. CommonMark §6.5 angle autolink or §6.6 inline raw HTML construct.
    if (ch === '<') {
      const end = matchInlineHtmlOrAutolinkEnd(buf, pos, limits)
      if (end !== -1) {
        pos = end
        continue
      }
      pos += 1
      continue
    }

    // 4. Image opener `![` or embed wikilink `![[target]]`.
    if (ch === '!' && pos + 1 < buf.length && buf[pos + 1] === '[') {
      if (pos + 2 < buf.length && buf[pos + 2] === '[') {
        const wEnd = tryMatchWikilink(pos + 1, true)
        if (wEnd !== -1) {
          pos = wEnd
          continue
        }
      }
      bracketStack.push({ openBracketPos: pos + 1, isImage: true, active: true, belowDeactivated: false, emitsCheckpoint: blockEmits.length })
      pos += 2
      continue
    }

    // 5. Link opener `[` or wikilink `[[target]]`.
    if (ch === '[') {
      if (pos + 1 < buf.length && buf[pos + 1] === '[') {
        const wEnd = tryMatchWikilink(pos, false)
        if (wEnd !== -1) {
          pos = wEnd
          continue
        }
      }
      bracketStack.push({ openBracketPos: pos, isImage: false, active: true, emitsCheckpoint: blockEmits.length })
      pos += 1
      continue
    }

    // 6. CommonMark §6.3 closing bracket `]` (`lookForLinkOrImage`).
    if (ch === ']') {
      if (bracketStack.length === 0) {
        pos += 1
        continue
      }
      const opener = bracketStack.pop()
      if (!opener.active) {
        pos += 1
        continue
      }
      const openPos = opener.openBracketPos
      const contentStart = openPos + 1
      const embed = opener.isImage

      // 6a. Inline link or image `[text](dest "title")`.
      if (pos + 1 < buf.length && buf[pos + 1] === '(') {
        const parsed = parseInlineDestAndTitle(buf, pos + 2, limits)
        if (parsed) {
          const end = parsed.closeParen + 1
          const labelOverLimit = pos - contentStart > MAX_LINK_LABEL_LEN
          const origRange = { start: mapStart(openPos), end: mapEnd(end) }
          if (embed) {
            // CommonMark §6.4 flattens image descriptions to plain-text `alt`:
            // nested links, images, and wikilinks inside a resolved image are not rendered.
            blockEmits.length = opener.emitsCheckpoint
          } else {
            dropWikisFromCheckpoint(opener.emitsCheckpoint)
            deactivateEnclosingLinks()
          }

          if (labelOverLimit || parsed.destOverLimit || parsed.titleOverLimit) {
            // Skip empty-destination and fragment-only constructs (`[a](<>)`, `[a](#...)`).
            if (
              parsed.destEnd > parsed.destStart &&
              buf[parsed.destStart] !== '#' &&
              !(buf[parsed.destStart] === '\\' && buf[parsed.destStart + 1] === '#')
            ) {
              blockEmits.push({
                kind: 'limit',
                range: origRange,
                detail: labelOverLimit
                  ? `inline link label exceeds ${MAX_LINK_LABEL_LEN} UTF-16 code unit scanner limit`
                  : parsed.destOverLimit
                    ? `inline link destination exceeds ${MAX_LINK_DEST_LEN} UTF-16 code unit scanner limit`
                    : `inline link title exceeds ${MAX_LINK_TITLE_LEN} UTF-16 code unit scanner limit`,
              })
            }
          } else if (parsed.destEnd > parsed.destStart) {
            const writtenTarget = buf.slice(parsed.destStart, parsed.destEnd)
            const { href, fragment, rawHrefLength } = decodeAndSplitDest(writtenTarget)
            if (href) {
              blockEmits.push({
                kind: 'inline',
                link: {
                  syntax: 'markdown',
                  embed,
                  href,
                  fragment,
                  range: origRange,
                  targetRange: {
                    start: mapStart(parsed.destStart),
                    end: rawHrefLength > 0 ? mapEnd(parsed.destStart + rawHrefLength) : mapStart(parsed.destStart),
                  },
                },
              })
            }
          }
          pos = end
          continue
        }
        // Invalid `(` syntax (`[a](note text)`, `[a](#x y)`) falls through to shortcut `[a]`.
      }

      // 6b. Full (`[text][label]`) or collapsed (`[label][]`) reference link/image.
      if (pos + 1 < buf.length && buf[pos + 1] === '[') {
        if (seenRefKeys.size > 0) {
          const ref2 = parseRefLabelAt(buf, pos + 2)
          if (ref2) {
            const isCollapsed = ref2.close === pos + 2
            let matchedKey = null
            if (isCollapsed) {
              const labelLen = pos - contentStart
              if (labelLen > 0 && labelLen <= MAX_LINK_LABEL_LEN && !hasUnescapedBracket(buf, contentStart, pos)) {
                const label1 = buf.slice(contentStart, pos)
                if (label1.trim().length > 0) {
                  const key = normalizeRefLabel(label1)
                  if (seenRefKeys.has(key)) matchedKey = key
                }
              }
            } else if (ref2.label.trim().length > 0) {
              const key = normalizeRefLabel(ref2.label)
              if (seenRefKeys.has(key)) matchedKey = key
            }
            if (matchedKey) {
              if (embed) {
                blockEmits.length = opener.emitsCheckpoint
              } else {
                dropWikisFromCheckpoint(opener.emitsCheckpoint)
                deactivateEnclosingLinks()
              }
              if (refDefs.has(matchedKey)) {
                blockEmits.push({ kind: 'ref', refKey: matchedKey, embed })
              }
              pos = ref2.close + 1
              continue
            }
          }
        }
        // Per CommonMark §6.3, an immediately adjacent `[` (`[a][not-defined]`,
        // `[a][\n]`, `[a][ ]`, `[a][b](./c.md)`) disqualifies shortcut fallback for `[a]`.
        pos += 1
        continue
      }

      // 6c. Shortcut reference link or image (`[label]`, `![label]`).
      if (seenRefKeys.size > 0) {
        const labelLen = pos - contentStart
        if (labelLen > 0 && labelLen <= MAX_LINK_LABEL_LEN && !hasUnescapedBracket(buf, contentStart, pos)) {
          const label1 = buf.slice(contentStart, pos)
          if (label1.trim().length > 0) {
            const key = normalizeRefLabel(label1)
            if (seenRefKeys.has(key) && (embed || !taskCheckboxOffsets.has(mapStart(openPos)))) {
              if (embed) {
                blockEmits.length = opener.emitsCheckpoint
              } else {
                dropWikisFromCheckpoint(opener.emitsCheckpoint)
                deactivateEnclosingLinks()
              }
              if (refDefs.has(key)) {
                blockEmits.push({ kind: 'ref', refKey: key, embed })
              }
            }
          }
        }
      }
      pos += 1
      continue
    }

    pos += 1
  }

  for (const emit of blockEmits) {
    if (emit.kind === 'inline') {
      found.push(emit.link)
    } else if (emit.kind === 'ref') {
      let uses = usedDefs.get(emit.refKey)
      if (!uses) {
        uses = []
        usedDefs.set(emit.refKey, uses)
      }
      uses.push({ embed: emit.embed })
    } else if (emit.kind === 'wiki') {
      found.push({
        syntax: 'wikilink',
        embed: emit.embed,
        href: emit.href,
        fragment: emit.fragment,
        range: { start: mapStart(emit.wStart), end: mapEnd(emit.wEnd) },
        targetRange: { start: mapStart(emit.targetStart), end: mapEnd(emit.targetEnd) },
      })
    } else if (emit.kind === 'limit') {
      recordLimitViolation(limitViolations, emit.range, emit.detail)
    }
  }
}

function frontMatterEnd(text) {
  if (!/^---(?:\r\n|\r(?!\n)|\n)/.test(text)) return 0
  const closeRe = /(?:\r\n|\r(?!\n)|\n)---[ \t]*(?:\r\n|\r(?!\n)|\n)/g
  closeRe.lastIndex = 3
  const close = closeRe.exec(text)
  return close ? close.index + close[0].length : 0
}

// The fence a Markdown text ends inside (root or list-indented), as the link
// scanner reads it: { char, length, indent }, or null when every fence closes
// (including list-indented fences closed by an outdented line per CommonMark §5.2).
// Front matter is never read for fences.
export function unclosedFenceAtEnd(raw) {
  const text = String(raw ?? '')
  const { openFence } = scanBlocksAndRefDefs(text, frontMatterEnd(text), null)
  return openFence ? { char: openFence.char, length: openFence.length, indent: openFence.indent } : null
}

function scanMarkdownLinksDetailed(raw) {
  const text = String(raw ?? '')
  const found = []
  const limitViolations = []
  const bodyStart = frontMatterEnd(text)
  const { refDefs, seenRefKeys, taskCheckboxOffsets, inlineBlocks } = scanBlocksAndRefDefs(text, bodyStart, limitViolations)
  const usedDefs = new Map()

  for (const block of inlineBlocks) {
    scanInlineBlock(text, block, refDefs, seenRefKeys, taskCheckboxOffsets, usedDefs, found, limitViolations)
  }

  for (const [refKey, uses] of usedDefs) {
    const def = refDefs.get(refKey)
    found.push({
      syntax: 'markdown',
      embed: uses.every((u) => u.embed),
      href: def.href,
      fragment: def.fragment,
      range: { ...def.defRange },
      targetRange: { ...def.targetRange },
    })
  }

  found.sort((a, b) => a.range.start - b.range.start)
  return { occurrences: found, limitViolations }
}

// Ordinary link occurrences in one Markdown text, in source order.
// `range` covers the whole construct and `targetRange` the written target, as
// half-open UTF-16 offsets into the text exactly as read; byte offsets are
// added by the resolver once the source is known to round-trip as UTF-8.
// Inline links and wikilinks emit one entry per occurrence; reference-style
// Markdown links are coalesced once per referenced definition and anchored at
// the definition's `defRange` / `targetRange` so downstream provenance and
// rewriters update shared definitions cleanly without overlapping byte edits.
// Supported bounds: labels up to 999 UTF-16 code units and destinations up to
// 4,096 UTF-16 code units (inclusive).
export function scanMarkdownLinks(raw) {
  return scanMarkdownLinksDetailed(raw).occurrences
}

function addByteOffsets(text, occurrences) {
  const offsets = [...new Set(occurrences.flatMap((item) => [item.range.start, item.range.end, item.targetRange.start, item.targetRange.end]))].sort(
    (a, b) => a - b,
  )
  const bytes = new Map()
  let previous = 0
  let total = 0
  for (const offset of offsets) {
    total += Buffer.byteLength(text.slice(previous, offset), 'utf8')
    bytes.set(offset, total)
    previous = offset
  }
  for (const item of occurrences) {
    for (const range of [item.range, item.targetRange]) {
      range.byteStart = bytes.get(range.start)
      range.byteEnd = bytes.get(range.end)
    }
  }
}

// `pathOf` and `repoNameOf` come from the census keys, so a caller's node
// needs only an id: markdownLinkEdges has always accepted such nodes.
function wikilinkCandidates(target, nodes, pathOf, repoNameOf) {
  if (target.includes('/')) {
    const wanted = new Set([target, `${target}.md`])
    return { by: 'path', nodes: nodes.filter((node) => wanted.has(pathOf.get(node)) || wanted.has(`${repoNameOf.get(node)}/${pathOf.get(node)}`)) }
  }
  const byTitle = nodes.filter((node) => node.title !== undefined && node.title === target)
  const byName = nodes.filter((node) => {
    const base = path.posix.basename(pathOf.get(node))
    return base === target || base.replace(/\.[^.]+$/, '') === target
  })
  const merged = [...new Map([...byTitle, ...byName].map((node) => [node.id, node])).values()]
  return { by: byTitle.length ? 'title' : 'basename', nodes: merged }
}

// Embedded assets: files an embed names that are not documents of the census.
// An asset is a regular file inside an enrolled repository root: never a link
// on disk, never reached through one, never git-ignored, never inside `.git`,
// never Markdown and never a census node.
const assetId = (repoName, rel) => `${repoName}:asset:${rel}`
const insideGitDirectory = (rel) => rel.split('/').includes('.git')
const isMarkdownPath = (rel) => rel.toLowerCase().endsWith('.md')

// `gitIgnoreFilter` lists a fully ignored directory once, so every ancestor of
// a path is tested, not the path alone.
function ignoredAtAnyDepth(isIgnored, rel) {
  const parts = rel.split('/')
  return parts.some((_, index) => isIgnored(parts.slice(0, index + 1).join('/'), { directory: index < parts.length - 1 }))
}

// True only for a regular file whose real location is exactly `rel` under the
// real repository root: a link anywhere on the way, or a name that matches
// only because the filesystem folds case, is not this file.
function isRegularFileInside(root, rel) {
  try {
    const abs = path.join(root, rel)
    if (!fs.lstatSync(abs).isFile()) return false
    return relPath(fs.realpathSync.native(root), fs.realpathSync.native(abs)) === rel
  } catch {
    return false
  }
}

// The one resolver for ordinary links across every enrolled repository.
// `repos` is [{ name, root, nodesByPath, isIgnored? }]. A target that is
// absent, outside the census or refused by `isLinkTargetEligible` is reported
// identically and never inspected, so a finding cannot confirm that a withheld
// target exists. `isAssetEligible({ repo, path })` gives embedded assets the
// same rule: a refused asset reads exactly as an absent one.
// The link scan of one Markdown source: its occurrences, with byte offsets
// when the bytes round-trip as UTF-8. A pure function of the bytes, which is
// what lets a builder keep it under the source's content digest.
export function scanMarkdownSource(buffer) {
  const text = buffer.toString('utf8')
  const { occurrences, limitViolations } = scanMarkdownLinksDetailed(text)
  const utf8Exact = Buffer.from(text, 'utf8').equals(buffer)
  if (utf8Exact) addByteOffsets(text, occurrences)
  return { occurrences, utf8Exact, limitViolations }
}

// `scanned` maps a census node to the scan of its source (scanMarkdownSource)
// when the caller already holds it; any other Markdown node is read here.
export function resolveWorkspaceLinks({ repos = [], isLinkTargetEligible = () => true, isAssetEligible = () => true, scanned = null } = {}) {
  const links = []
  const embeds = []
  const diagnostics = []
  const enrolled = repos.map((repo) => ({ ...repo, root: path.resolve(repo.root) }))
  const ownerOf = new Map(enrolled.flatMap((repo) => [...repo.nodesByPath.values()].map((node) => [node, repo])))
  const eligibleNodes = [...ownerOf.keys()].filter((node) => isLinkTargetEligible(node))
  const pathOf = new Map(enrolled.flatMap((repo) => [...repo.nodesByPath].map(([rel, node]) => [node, rel])))
  const repoNameOf = new Map([...ownerOf].map(([node, repo]) => [node, repo.name]))

  const owningRepo = (abs) =>
    enrolled
      .filter((repo) => abs === repo.root || abs.startsWith(`${repo.root}${path.sep}`))
      .sort((a, b) => b.root.length - a.root.length)[0] ?? null

  // One ignore lookup per repository, made only when an embed needs it.
  const ignoreFilters = new Map()
  const ignoredIn = (owner) => {
    if (!ignoreFilters.has(owner)) ignoreFilters.set(owner, owner.isIgnored ?? gitIgnoreFilter(owner.root))
    return ignoreFilters.get(owner)
  }
  // Eligibility is asked before the file is looked at, so a refused asset and
  // an absent one take the same path to the same finding.
  const assetAt = (owner, rel) => {
    if (!rel || rel.startsWith('../') || rel === '..' || path.posix.isAbsolute(rel)) return null
    if (owner.nodesByPath.has(rel) || isMarkdownPath(rel) || insideGitDirectory(rel)) return null
    if (isAssetEligible({ repo: owner.name, path: rel }) !== true) return null
    if (ignoredAtAnyDepth(ignoredIn(owner), rel) || !isRegularFileInside(owner.root, rel)) return null
    return { id: assetId(owner.name, rel), repo: owner.name, path: rel, extension: path.posix.extname(rel).slice(1).toLowerCase() }
  }

  // Basename index over every enrolled repository: built once, and only when a
  // bare wikilink embed asks for it. It holds names only; eligibility is tested
  // per candidate when a name is looked up.
  let basenameIndex = null
  const assetsNamed = (name) => {
    if (!basenameIndex) {
      basenameIndex = new Map()
      const roots = new Set(enrolled.map((item) => item.root))
      for (const owner of enrolled) {
        const isIgnored = ignoredIn(owner)
        const visit = (dir) => {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.name === '.git') continue
            const abs = path.join(dir, ent.name)
            const rel = relPath(owner.root, abs)
            if (isIgnored(rel, { directory: ent.isDirectory() })) continue
            // A nested enrolled repository owns its own files.
            if (ent.isDirectory()) {
              if (!roots.has(abs)) visit(abs)
            } else if (ent.isFile() && !isMarkdownPath(rel) && !owner.nodesByPath.has(rel)) {
              if (!basenameIndex.has(ent.name)) basenameIndex.set(ent.name, [])
              basenameIndex.get(ent.name).push({ owner, rel })
            }
          }
        }
        visit(owner.root)
      }
    }
    return (basenameIndex.get(name) ?? []).map(({ owner, rel }) => assetAt(owner, rel)).filter(Boolean)
  }

  // A wikilink embed names an asset by repository-relative path (the source's
  // own repository first, then `<repository>/<path>`), or by bare file name.
  const wikilinkAssets = (repo, target) => {
    if (!target.includes('/')) return { by: 'basename', assets: assetsNamed(target) }
    const wanted = path.posix.normalize(target)
    const candidates = [
      assetAt(repo, wanted),
      ...enrolled.filter((owner) => wanted.startsWith(`${owner.name}/`)).map((owner) => assetAt(owner, wanted.slice(owner.name.length + 1))),
    ].filter(Boolean)
    return { by: 'path', assets: candidates.slice(0, 1) }
  }

  for (const repo of enrolled) {
    for (const [rel, node] of repo.nodesByPath) {
      if (!isMarkdownPath(rel) || !isLinkTargetEligible(node)) continue
      const { occurrences, utf8Exact, limitViolations = [] } = scanned?.get(node) ?? scanMarkdownSource(fs.readFileSync(path.join(repo.root, rel)))
      const finding = (code, occurrence, detail, extra = {}) =>
        diagnostics.push({
          severity: 'warning',
          type: code,
          code,
          node: node.id,
          repo: repo.name,
          path: rel,
          ...(occurrence
            ? { syntax: occurrence.syntax, href: portableText(occurrence.href), range: occurrence.range, targetRange: occurrence.targetRange }
            : {}),
          ...extra,
          message: `${repo.name}/${rel}: ${detail}`,
        })

      if (!utf8Exact && occurrences.length) finding('link-source-not-utf8', null, 'source is not valid UTF-8; link byte offsets are withheld')
      for (const violation of limitViolations) {
        finding('link-exceeds-scanner-limit', null, violation.detail, { range: violation.range })
      }

      for (const occurrence of occurrences) {
        const shown = JSON.stringify(portableText(occurrence.href))
        let targetNode = null
        let asset = null
        let resolvedBy = 'path'

        if (occurrence.syntax === 'wikilink') {
          const candidates = wikilinkCandidates(occurrence.href, eligibleNodes, pathOf, repoNameOf)
          if (candidates.nodes.length > 1) {
            finding('link-target-ambiguous', occurrence, `wikilink ${shown} matches ${candidates.nodes.length} documents; refusing to choose`, {
              candidates: candidates.nodes.map((item) => item.id).sort(),
            })
            continue
          }
          targetNode = candidates.nodes[0] ?? null
          resolvedBy = candidates.by
          if (!targetNode && occurrence.embed) {
            const found = wikilinkAssets(repo, occurrence.href)
            if (found.assets.length > 1) {
              finding('link-target-ambiguous', occurrence, `embed ${shown} matches ${found.assets.length} files; refusing to choose`, {
                candidates: found.assets.map((item) => item.id).sort(),
              })
              continue
            }
            asset = found.assets[0] ?? null
            resolvedBy = found.by
          }
        } else {
          const href = occurrence.href
          if (/^[a-z]+:/i.test(href) || href.startsWith('#')) continue
          let decoded
          try {
            decoded = decodeURIComponent(href)
          } catch {
            finding('link-href-malformed', occurrence, `link ${shown} is not valid percent-encoding`)
            continue
          }
          const abs = path.join(repo.root, path.dirname(rel), decoded)
          const owner = owningRepo(abs)
          if (!owner) {
            finding('link-target-outside-enrolled-roots', occurrence, `link ${shown} leaves every enrolled repository`)
            continue
          }
          // A link that climbs above its own repository and comes back in
          // through the checkout's directory name depends on where the
          // repository happens to be checked out. It is not a repository-local
          // link and never was one; only a link into ANOTHER enrolled
          // repository may leave the root.
          const lexical = path.posix.normalize(posixJoin(path.posix.dirname(rel), decoded.split(path.sep).join('/')))
          if (owner === repo && (lexical === '..' || lexical.startsWith('../'))) {
            finding('link-target-outside-enrolled-roots', occurrence, `link ${shown} leaves its repository and re-enters through the checkout path`)
            continue
          }
          const target = relPath(owner.root, abs)
          // Eligibility is tested per candidate, before choosing: a withheld
          // candidate is skipped exactly as an absent one, so it can never
          // shadow an eligible fallback and change the edge set.
          targetNode =
            [target, posixJoin(target, 'README.md'), posixJoin(target, 'index.md')]
              .map((candidate) => owner.nodesByPath.get(candidate))
              .find((candidate) => candidate && isLinkTargetEligible(candidate)) ?? null
          if (!targetNode && occurrence.embed) asset = assetAt(owner, target)
        }

        if (asset) {
          embeds.push({
            source: node.id,
            type: 'embeds_asset',
            asset,
            syntax: occurrence.syntax,
            href: occurrence.href,
            fragment: occurrence.fragment,
            resolvedBy,
            crossRepository: asset.repo !== repo.name,
            sourceRepo: repo.name,
            sourcePath: rel,
            range: occurrence.range,
            targetRange: occurrence.targetRange,
          })
          continue
        }
        if (!targetNode) {
          finding('link-target-unresolved', occurrence, `link ${shown} does not resolve to an enrolled document`)
          continue
        }
        links.push({
          source: node.id,
          target: targetNode.id,
          type: 'links_to',
          syntax: occurrence.syntax,
          embed: occurrence.embed,
          href: occurrence.href,
          fragment: occurrence.fragment,
          resolvedBy,
          crossRepository: ownerOf.get(targetNode) !== repo,
          sourceRepo: repo.name,
          sourcePath: rel,
          targetRepo: ownerOf.get(targetNode).name,
          targetPath: targetNode.path,
          range: occurrence.range,
          targetRange: occurrence.targetRange,
        })
      }
    }
  }

  const order = (item) => `${item.sourceRepo ?? item.repo}/${item.sourcePath ?? item.path}`
  const byPosition = (a, b) => order(a).localeCompare(order(b)) || (a.range?.start ?? -1) - (b.range?.start ?? -1)
  return { links: links.sort(byPosition), embeds: embeds.sort(byPosition), diagnostics: diagnostics.sort(byPosition) }
}

// A repository's own artifact depends on that repository alone: path links
// that stay inside it. Wikilinks and cross-repository links resolve against
// the whole enrolment and belong to the workspace graph only.
function repoLocalLink(link) {
  return !link.crossRepository && link.syntax === 'markdown'
}

const linkEdge = (link) => ({ source: link.source, target: link.target, type: 'links_to' })

export function markdownLinkEdges(repoRoot, nodesByPath) {
  const { links } = resolveWorkspaceLinks({ repos: [{ name: path.basename(repoRoot), root: repoRoot, nodesByPath }] })
  return links.filter(repoLocalLink).map(linkEdge)
}

export function declaredRelationEdges(nodes) {
  const edges = []
  for (const node of nodes) {
    for (const [type, targets] of Object.entries(node.relations ?? {})) {
      if (!Array.isArray(targets)) continue
      for (const target of targets) edges.push({ source: node.id, target, type, declared: true })
    }
  }
  return edges
}

export function uniqueEdges(edges) {
  const seen = new Set()
  const result = []
  for (const edge of edges) {
    const key = `${edge.source}\u0000${edge.target}\u0000${edge.type}\u0000${edge.declared ? 'declared' : 'derived'}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(edge)
  }
  return result
}

// Note on the overloaded `origin` field name across graph records:
// - On a node (`node.origin`, from Markdown `kg.origin`), `origin` names source
//   provenance from `SOURCE_ORIGINS` (`human-authored`, `collected-reference`, etc.).
// - On a canonical edge (`edge.origin`), `origin` names link provenance
//   (`'declared'` for frontmatter relations vs `'ordinary-link'` for body links).
export function resolveNodeOrigin(node) {
  return isValidSourceOrigin(node?.origin) ? node.origin : 'unknown'
}

export function edgeLayer(edge) {
  if (!edge || edge.declared !== true || edge.origin === 'ordinary-link') return 'structural'
  const pred = edge.type ?? edge.predicate
  if (pred === 'belongs_to' || pred === 'links_to') return 'structural'
  return JUDGMENT_RELATION_TYPES.has(pred) ? 'judgment' : 'semantic'
}

export function summarizeDiagnostics(diagnostics = []) {
  const groups = new Map()
  for (const item of diagnostics) {
    const rawSeverity = String(item?.severity ?? 'warning')
    const severity = rawSeverity === 'blocking' ? 'error' : rawSeverity
    const code = String(item?.code ?? item?.type ?? 'unknown')
    const repo = String(item?.repo ?? item?.repoId ?? '')
    const key = `${severity}\u0000${code}\u0000${repo}`
    const existing = groups.get(key)
    if (existing) {
      existing.count += 1
    } else {
      groups.set(key, {
        severity,
        code,
        ...(repo ? { repo } : {}),
        count: 1,
        sampleMessage: String(item?.message ?? item?.action ?? ''),
      })
    }
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  return [...groups.values()].sort(
    (a, b) =>
      cmp(a.severity, b.severity) ||
      cmp(a.code, b.code) ||
      cmp(String(a.repo ?? ''), String(b.repo ?? '')),
  )
}

export function graphDiagnostics(nodes) {
  const diagnostics = []
  for (const node of nodes) {
    if (node.classification === 'unclassified') {
      diagnostics.push({
        severity: 'warning',
        type: 'unclassified-content',
        code: 'unclassified-content',
        node: node.id,
        repo: node.repo,
        path: node.path,
        audience: node.audience,
        repoAccess: node.repoAccess,
        reason: node.classificationReason,
        message: `${node.repo}/${node.path}: Markdown classification metadata is ${node.classificationReason}; enrolled as private unclassified content`,
      })
    }
    const audienceRank = AUDIENCE_READ_RANK[node.audience]
    const readBoundary = node.repoAccess?.readBoundary
    const readBoundaryRank = AUDIENCE_READ_RANK[readBoundary]
    if (audienceRank == null || readBoundaryRank == null || readBoundaryRank >= audienceRank) continue
    const privateOrSensitive = PRIVATE_AUDIENCES.has(node.audience) && readBoundary !== 'private'
    diagnostics.push({
      severity: 'warning',
      type: privateOrSensitive ? 'private-repo-recommended' : 'repo-read-boundary-wider-than-audience',
      node: node.id,
      repo: node.repo,
      path: node.path,
      audience: node.audience,
      repoAccess: node.repoAccess,
      message: privateOrSensitive
        ? `${node.repo}/${node.path}: audience ${node.audience} is in a ${readBoundary}-readable repo`
        : `${node.repo}/${node.path}: audience ${node.audience} is narrower than ${readBoundary} repository read access`,
    })
  }
  return diagnostics
}

export function activeOrphanSidecars(repoName, repoRoot, files, isIgnored = gitIgnoreFilter(repoRoot)) {
  const indexedPaths = new Set(files.map((file) => file.rel))
  const orphans = []
  for (const sidecar of walkSidecars(repoRoot, repoRoot, [], isIgnored)) {
    const sourceRel = sidecar.rel.replace(/\.kg\.json$/, '')
    if (indexedPaths.has(sourceRel)) continue
    if (fs.existsSync(path.join(repoRoot, sourceRel))) continue
    const metadata = readJsonFile(sidecar.abs, {})
    const status = asString(metadata?.kg?.status, 'active')
    if (status === 'archived' || status === 'template' || status === 'superseded') continue
    orphans.push({ repo: repoName, path: sidecar.rel, source: sourceRel, status })
  }
  return orphans
}

export function validateKnowledgeGraph(
  nodes,
  edges,
  orphanSidecars = [],
  { externalRelationPrefixes = [], externalRelationIds = [], extraKgTypes = [] } = {},
) {
  const errors = []
  const seenIds = new Map()
  const allowedExternalPrefixes = new Set(externalRelationPrefixes)
  const allowedExternalIds = new Set(externalRelationIds)
  const allowedExtraKgTypes = new Set(
    (Array.isArray(extraKgTypes) ? extraKgTypes : []).filter(
      (value) => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value),
    ),
  )

  for (const node of nodes) {
    if (!node.id) errors.push(`${node.repo}/${node.path}: missing kg.id`)
    if (node.extension === 'md' && node.classification !== 'unclassified' && node.markdownHasKgBlock && !node.markdownHasKgId) {
      errors.push(`${node.repo}/${node.path}: kg.id is required in a Markdown kg block`)
    }
    if (node.extension !== 'md' && !node.hasSidecar) {
      errors.push(`${node.repo}/${node.path}: missing non-Markdown sidecar ${node.sidecar || `${node.path}.kg.json`}`)
    }
    if (node.extension !== 'md' && node.hasSidecar) {
      for (const schemaError of node.sidecarSchemaErrors ?? []) {
        errors.push(`${node.repo}/${node.path}: sidecar ${node.sidecar} ${schemaError}`)
      }
    }
    if (seenIds.has(node.id)) {
      errors.push(`duplicate kg.id "${node.id}" in ${seenIds.get(node.id)} and ${node.repo}/${node.path}`)
    } else {
      seenIds.set(node.id, `${node.repo}/${node.path}`)
    }
    if (node.frontmatterHasLegacyVisibility) {
      errors.push(`${node.repo}/${node.path}: kg.visibility is invalid for graph classification; use kg.audience`)
    }
    if (!VALID_AUDIENCES.has(node.audience)) {
      errors.push(`${node.repo}/${node.path}: invalid or missing kg.audience "${node.audience ?? ''}"`)
    }
    if (node.origin !== undefined && !VALID_SOURCE_ORIGINS_SET.has(node.origin)) {
      errors.push(`${node.repo}/${node.path}: invalid kg.origin "${node.origin}"`)
    }
    const nodeAllowedStatuses = node.extension === 'md' || node.sidecarSchema === SOURCE_SIDECAR_V2_SCHEMA
      ? EXTENDED_VALID_STATUSES
      : VALID_STATUSES
    if (!nodeAllowedStatuses.has(node.status)) errors.push(`${node.repo}/${node.path}: invalid kg.status "${node.status}"`)
    if (!VALID_KG_TYPES.has(node.kgType) && !allowedExtraKgTypes.has(node.kgType)) {
      errors.push(`${node.repo}/${node.path}: invalid kg.type "${node.kgType}"`)
    }
    for (const [type, targets] of Object.entries(node.relations ?? {})) {
      if (node.sidecarSchema === SOURCE_SIDECAR_V2_SCHEMA && type === 'ext') continue
      if (!VALID_RELATION_TYPES.has(type)) errors.push(`${node.repo}/${node.path}: invalid kg.relations type "${type}"`)
      if (!Array.isArray(targets)) {
        errors.push(`${node.repo}/${node.path}: kg.relations.${type} must be a list`)
        continue
      }
      for (const target of targets) {
        if (typeof target !== 'string' || !target.trim()) {
          errors.push(`${node.repo}/${node.path}: kg.relations.${type} contains an empty target`)
        }
      }
    }
  }

  for (const edge of edges) {
    if (!edge.declared) continue
    const externalPrefix = String(edge.target).split(':')[0]
    if (!seenIds.has(edge.target) && !allowedExternalIds.has(edge.target) && !allowedExternalPrefixes.has(externalPrefix)) {
      const sourcePath = seenIds.get(edge.source) || edge.source
      errors.push(`${sourcePath}: declared ${edge.type} target "${edge.target}" was not found`)
    }
  }

  for (const orphan of orphanSidecars) {
    errors.push(`${orphan.repo}/${orphan.path}: active orphan sidecar has no adjacent source ${orphan.source}`)
  }

  return errors
}

// A per-file cache for repeated builds of one workspace: the census node and
// the link scan of every Markdown source, kept under the sha256 of the bytes
// they were derived from together with the per-file inputs that are not in
// the bytes (coverage and the repository's read boundary). Both derivations
// are pure functions of those inputs, so an entry is reused only when a build
// with no cache would compute the same values; a file whose bytes or inputs
// differ is parsed again, and a file no longer in the census leaves the cache.
// Without `observedDigest` every source is read and hashed on every build: the
// cache never trusts a digest it did not compute from the bytes. A caller that
// already observes the sources by digest (the maintenance engine's index: stat
// hint between full reconciliations, every file hashed on a full one) may pass
// `observedDigest(repoName, rel)`, returning `sha256:<hex>` or null. An entry
// whose digest equals the observed one is then reused without opening the
// file; the tradeoff is exactly the observer's: bytes that change under an
// unchanged stat hint are not seen until the observer hashes the file again,
// and until then no view is rebuilt for them either. Any other file is read
// and hashed here as always. Derived, droppable state.
export function createGraphFileCache() {
  return { files: new Map() }
}

function isGraphFileCache(cache) {
  return cache !== null && typeof cache === 'object' && cache.files instanceof Map
}

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex')

// The Markdown census entry for one file, from the cache under an equal digest
// and equal inputs, or freshly derived. The returned node and scan are clones
// so a caller's changes never reach the cache.
function markdownCensus({ repoName, repoRoot, coverage, file, accessConfig, cache, next, observedDigest }) {
  const inputs = JSON.stringify([coverage.surfaced.has(file.rel), coverage.sections.get(file.rel) || null, repoReadBoundary(accessConfig, repoName)])
  const key = `${repoName}\u0000${file.rel}`
  const cached = cache?.files.get(key)
  const observed = cached && observedDigest ? observedDigest(repoName, file.rel) : null
  let entry
  let read = false
  if (cached && cached.inputs === inputs && typeof observed === 'string' && observed === `sha256:${cached.digest}`) {
    entry = cached
  } else {
    read = true
    const buffer = fs.readFileSync(file.abs)
    const digest = sha256Hex(buffer)
    entry = cached && cached.digest === digest && cached.inputs === inputs
      ? cached
      : { digest, inputs, node: nodeForFile(repoName, repoRoot, coverage, file, accessConfig, buffer.toString('utf8')), scan: scanMarkdownSource(buffer) }
  }
  next?.set(key, entry)
  return { node: structuredClone(entry.node), scan: structuredClone(entry.scan), reused: entry === cached, read }
}

// Runs the steps of a graph build through, with no wait, and answers what the build answers.
export function runGraphSteps(steps) {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

// The knowledge graph of a workspace, in one stretch. Every caller but the maintenance engine's tick builds it this way.
export function buildKnowledgeGraph(options) {
  return runGraphSteps(buildKnowledgeGraphSteps(options))
}

// The same build as steps: one after each Markdown source of the census (its read, hash and parse, or its reuse from
// the file cache), named 'graph-census'. A caller that gives the event loop a turn between steps (the maintenance
// engine) keeps a large census from holding it; walking the directories, resolving links and assembling the graph
// are not split. The answer is the one buildKnowledgeGraph gives.
export function* buildKnowledgeGraphSteps({
  workspaceRoot,
  repoAccessConfig,
  repoRoots = null,
  repoEntries = null,
  repoAccessConfigPath = 'repo-access config',
  externalRepos = [],
  externalRelationPrefixes = [],
  externalRelationIds = [],
  extraKgTypes = [],
  isLinkTargetEligible = undefined,
  isAssetEligible = undefined,
  fileCache = null,
  observedDigest = null,
} = {}) {
  if (!workspaceRoot) throw new Error('workspaceRoot is required')
  if (fileCache !== null && !isGraphFileCache(fileCache)) throw new Error('fileCache must come from createGraphFileCache')
  if (observedDigest !== null && typeof observedDigest !== 'function') throw new Error('observedDigest must be a function')
  const resolvedWorkspaceRoot = path.resolve(workspaceRoot)
  const external = new Set(externalRepos)
  const discoveredEntries = repoEntries
    ? repoEntries
        .map((entry) => ({ name: entry.name, path: path.resolve(entry.path), ...(entry.censusScope ? { censusScope: entry.censusScope } : {}) }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    : (repoRoots ? repoRoots.map((repoRoot) => path.resolve(repoRoot)) : listRepos(resolvedWorkspaceRoot))
        .sort()
        .map((repoRoot) => ({ name: path.basename(repoRoot), path: repoRoot }))
  // External repos are acknowledged but never walked: no document census, no
  // sidecar demands, no projection.
  const roots = discoveredEntries.filter((entry) => !external.has(entry.name))
  const repoNames = roots.map((entry) => entry.name)
  const accessConfig = repoAccessConfig ?? {
    schema: REPO_ACCESS_SCHEMA,
    defaultReadBoundary: 'team',
    repos: Object.fromEntries(repoNames.map((repoName) => [repoName, { readBoundary: 'team' }])),
  }
  const repoAccessErrors = validateRepoAccessConfig(accessConfig, repoNames, { configPath: repoAccessConfigPath, externalRepos })
  if (repoAccessErrors.length) {
    return {
      ok: false,
      errors: repoAccessErrors,
      repoGraphs: [],
      workspaceGraph: null,
    }
  }

  const workspaceNodes = []
  const workspaceEdges = []
  const workspaceOrphanSidecars = []
  const workspaceIgnoredSidecars = []
  const repoGraphs = []
  const census = []
  const scanned = new Map()
  const nextCache = fileCache ? new Map() : null
  const reuse = { reused: 0, derived: 0, read: 0 }

  for (const entry of roots) {
    const repoRoot = entry.path
    const repoName = entry.name
    // One batched ignore lookup per repo, shared by every walk below. A path
    // outside the project's census scope is treated exactly as an ignored one.
    const gitIgnored = gitIgnoreFilter(repoRoot)
    const outOfScope = censusScopeFilter(entry.censusScope ?? {})
    const isIgnored = outOfScope ? (rel, info) => gitIgnored(rel) || outOfScope(rel, info) : gitIgnored
    const files = walkDocuments(repoRoot, repoRoot, [], isIgnored)
    workspaceOrphanSidecars.push(...activeOrphanSidecars(repoName, repoRoot, files, isIgnored))
    workspaceIgnoredSidecars.push(...ignoredSourceSidecars(repoName, repoRoot, isIgnored))
    const coverage = loadAtelierCoverage(repoRoot)
    const nodes = []
    const nodesByPath = new Map()

    for (const file of files) {
      let node
      if (file.ext === '.md') {
        // One read per Markdown source: the census entry and the link scan come from the same bytes.
        const entry = markdownCensus({ repoName, repoRoot, coverage, file, accessConfig, cache: fileCache, next: nextCache, observedDigest })
        node = entry.node
        scanned.set(node, entry.scan)
        reuse[entry.reused ? 'reused' : 'derived'] += 1
        if (entry.read) reuse.read += 1
        yield 'graph-census'
      } else {
        node = nodeForFile(repoName, repoRoot, coverage, file, accessConfig)
      }
      nodes.push(node)
      nodesByPath.set(file.rel, node)
    }

    census.push({ name: repoName, root: repoRoot, nodes, nodesByPath, isIgnored })
  }
  // The cache holds exactly the Markdown sources of this census, each under the digest this build read.
  if (nextCache) fileCache.files = nextCache

  // Links resolve once, against every enrolled repository together.
  const resolved = resolveWorkspaceLinks({ repos: census, scanned, ...(isLinkTargetEligible ? { isLinkTargetEligible } : {}), ...(isAssetEligible ? { isAssetEligible } : {}) })

  for (const { name: repoName, root: repoRoot, nodes } of census) {
    const localLinks = resolved.links.filter((link) => link.sourceRepo === repoName && repoLocalLink(link))
    const edges = uniqueEdges([...localLinks.map(linkEdge), ...declaredRelationEdges(nodes)])
    const graph = {
      schema: KNOWLEDGE_GRAPH_SCHEMA,
      repo: repoName,
      diagnostics: graphDiagnostics(nodes),
      nodes: nodes.sort((a, b) => a.path.localeCompare(b.path)),
      edges: edges.sort((a, b) => `${a.source}:${a.target}:${a.type}`.localeCompare(`${b.source}:${b.target}:${b.type}`)),
    }
    graph.nodeCount = graph.nodes.length
    graph.edgeCount = graph.edges.length

    repoGraphs.push({ repoName, repoRoot, graph })
    for (const node of graph.nodes) workspaceNodes.push(node)
    for (const edge of graph.edges) workspaceEdges.push(edge)
  }
  for (const link of resolved.links) {
    if (!repoLocalLink(link)) workspaceEdges.push(linkEdge(link))
  }

  const validationErrors = validateKnowledgeGraph(workspaceNodes, workspaceEdges, workspaceOrphanSidecars, {
    externalRelationPrefixes,
    externalRelationIds,
    extraKgTypes,
  })
  const workspaceGraph = {
    schema: KNOWLEDGE_GRAPH_SCHEMA,
    workspace: path.basename(resolvedWorkspaceRoot),
    diagnostics: graphDiagnostics(workspaceNodes),
    nodes: workspaceNodes.sort((a, b) => `${a.repo}/${a.path}`.localeCompare(`${b.repo}/${b.path}`)),
    edges: uniqueEdges(workspaceEdges).sort((a, b) => `${a.source}:${a.target}:${a.type}`.localeCompare(`${b.source}:${b.target}:${b.type}`)),
  }
  workspaceGraph.nodeCount = workspaceGraph.nodes.length
  workspaceGraph.edgeCount = workspaceGraph.edges.length

  return {
    ok: validationErrors.length === 0,
    errors: validationErrors,
    repoGraphs,
    workspaceGraph,
    orphanSidecars: workspaceOrphanSidecars,
    ignoredSidecars: workspaceIgnoredSidecars,
    resolvedLinks: resolved.links,
    resolvedEmbeds: resolved.embeds,
    linkDiagnostics: resolved.diagnostics,
    // How many Markdown census entries this build derived, how many it reused from the file cache, and how many sources it opened.
    fileCensus: reuse,
  }
}

export function writeKnowledgeGraphs({ repoGraphs = [], workspaceGraph, workspaceGraphPath }) {
  for (const { repoRoot, graph } of repoGraphs) {
    writeJsonFile(path.join(repoRoot, 'knowledge.graph.json'), graph)
  }
  if (workspaceGraphPath && workspaceGraph) writeJsonFile(workspaceGraphPath, workspaceGraph)
}
