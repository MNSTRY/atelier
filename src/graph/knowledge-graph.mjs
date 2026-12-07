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

export const DOC_EXTENSIONS = new Set(['.md', '.html', '.pdf', '.docx'])
export const VALID_RELATION_TYPES = new Set(['related', 'supports', 'supersedes', 'implements', 'depends_on', 'evidences', 'contradicts', 'belongs_to'])
export const JUDGMENT_RELATION_TYPES = new Set(['evidences', 'contradicts', 'supersedes'])
const VALID_SOURCE_ORIGINS_SET = new Set(['human-authored', 'collected-reference', 'machine-summary', 'machine-metadata', 'human-decision', 'unknown'])
export const SOURCE_ORIGINS = Object.freeze([...VALID_SOURCE_ORIGINS_SET])
export function isValidSourceOrigin(value) {
  return typeof value === 'string' && VALID_SOURCE_ORIGINS_SET.has(value)
}
export const VALID_STATUSES = new Set(['active', 'draft', 'archived', 'template'])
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

function relationMap(value) {
  if (!isPlainObject(value)) return {}
  const relations = {}
  for (const [key, items] of Object.entries(value)) {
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

function decodeHtml(value) {
  return String(value ?? '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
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

  const allowedRoot = new Set(['schema', 'asset', 'title', 'summary', 'tags', 'kg'])
  for (const key of Object.keys(metadata)) {
    if (!allowedRoot.has(key)) errors.push(`sidecar has unknown property "${key}"`)
  }
  for (const key of allowedRoot) {
    if (!Object.hasOwn(metadata, key)) errors.push(`sidecar must declare ${key}`)
  }

  if (metadata.schema !== SOURCE_SIDECAR_SCHEMA) errors.push(`sidecar must declare schema "${SOURCE_SIDECAR_SCHEMA}"`)
  if (metadata.asset !== assetFilename) errors.push(`sidecar asset "${metadata.asset ?? ''}" must match source filename "${assetFilename}"`)
  if (typeof metadata.title !== 'string' || !metadata.title.trim()) errors.push('sidecar title must be a non-empty string')
  if (typeof metadata.summary !== 'string') errors.push('sidecar summary must be a string')
  errors.push(...uniqueStringArrayErrors(metadata.tags, 'sidecar tags'))

  if (!isPlainObject(metadata.kg)) {
    errors.push('sidecar kg must be an object')
    return errors
  }

  const allowedKg = new Set(['id', 'type', 'domain', 'lifecycle', 'status', 'audience', 'relations'])
  for (const key of Object.keys(metadata.kg)) {
    if (!allowedKg.has(key)) errors.push(`sidecar kg has unknown property "${key}"`)
  }
  for (const key of allowedKg) {
    if (!Object.hasOwn(metadata.kg, key)) errors.push(`sidecar must declare kg.${key}`)
  }

  if (typeof metadata.kg.id !== 'string' || !/^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9:._/-]*$/.test(metadata.kg.id)) {
    errors.push('sidecar kg.id must be a stable repo-prefixed id')
  }
  if (!VALID_SIDECAR_KG_TYPES.has(metadata.kg.type)) errors.push(`sidecar kg.type "${metadata.kg.type ?? ''}" is invalid`)
  if (typeof metadata.kg.domain !== 'string' || !metadata.kg.domain.trim()) errors.push('sidecar kg.domain must be a non-empty string')
  if (typeof metadata.kg.lifecycle !== 'string' || !metadata.kg.lifecycle.trim()) errors.push('sidecar kg.lifecycle must be a non-empty string')
  if (!VALID_STATUSES.has(metadata.kg.status)) errors.push(`sidecar kg.status "${metadata.kg.status ?? ''}" is invalid`)
  if (!VALID_AUDIENCES.has(metadata.kg.audience)) errors.push(`sidecar kg.audience "${metadata.kg.audience ?? ''}" is invalid`)
  if (!isPlainObject(metadata.kg.relations)) {
    errors.push('sidecar kg.relations must be an object')
  } else {
    for (const [type, targets] of Object.entries(metadata.kg.relations)) {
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
  const relations = relationMap(kg.relations)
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

const WIKILINK_RE = /\[\[([^[\]|#^]+)([#^][^[\]|]*)?(?:\|[^[\]]*)?\]\]/g
// Bounds are measured in UTF-16 code units (JavaScript string `.length`).
const MAX_LINK_LABEL_LEN = 999
const MAX_LINK_DEST_LEN = 4096
const MAX_LINK_TITLE_LEN = 1024
const MAX_INLINE_PAREN_DEPTH = 32
const MAX_LIMIT_DIAGNOSTICS_PER_FILE = 64

function normalizeRefLabel(label) {
  // CommonMark §6.3 Unicode case folding: preserve dotless `ı` (U+0131), which has
  // no default Unicode case-fold mapping (`toUpperCase()` would otherwise merge it
  // with `I`), while applying `.toLowerCase().toUpperCase()` for full folding
  // (`ß`/`ẞ` -> `SS`, `ς`/`σ`/`Σ` -> `Σ`, `ϴ`/`θ`/`Θ` -> `Θ`).
  const collapsed = String(label ?? '')
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/^ | $/g, '')
  if (!collapsed.includes('\u0131')) return collapsed.toLowerCase().toUpperCase()
  return collapsed
    .split('\u0131')
    .map((part) => part.toLowerCase().toUpperCase())
    .join('\u0131')
}

// Merge overlapping/adjacent break intervals while preserving disjoint zero-width
// block boundaries `[pos, pos]` so `crossesBreak` runs in O(log B).
function normalizeSyntaxBreaks(rawBreaks) {
  if (rawBreaks.length === 0) return []
  const sorted = [...rawBreaks].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out = [[sorted[0][0], sorted[0][1]]]
  for (let i = 1; i < sorted.length; i += 1) {
    const [s, e] = sorted[i]
    const prev = out[out.length - 1]
    if (s <= prev[1]) {
      if (e > prev[1]) prev[1] = e
    } else {
      out.push([s, e])
    }
  }
  return out
}

// True iff any structural boundary in `breaks` lies strictly inside `(start, end)`
// (for zero-width `[p, p]`, `start < p && p < end`; for non-empty `[s, e]`, `s < end && e > start`).
function crossesBreak(breaks, start, end) {
  if (!breaks || breaks.length === 0 || start >= end) return false
  let lo = 0
  let hi = breaks.length - 1
  let idx = breaks.length
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const [bs, be] = breaks[mid]
    if (be > start || (bs === be && bs > start)) {
      idx = mid
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }
  if (idx >= breaks.length) return false
  const [bs, be] = breaks[idx]
  return bs === be ? bs < end : bs < end && be > start
}

// Zero-regex GFM §5.3 task-list checkbox prefix check for `[ ]` / `[x]` / `[X]`
// at `open` on the line starting at `ls`. Requires the innermost container marker
// immediately preceding `[` to be a list marker (`-`, `*`, `+`, or `1.`/`1)`),
// allowing arbitrary enclosing blockquote (`>`) and list nesting.
function isTaskCheckboxPrefix(text, ls, open) {
  let i = ls
  let sawListMarker = false
  while (i < open) {
    while (i < open && (text[i] === ' ' || text[i] === '\t')) i += 1
    if (i >= open) break
    const ch = text[i]
    if (ch === '>') {
      sawListMarker = false
      i += 1
      continue
    }
    if ((ch === '-' || ch === '*' || ch === '+') && i + 1 < open && (text[i + 1] === ' ' || text[i + 1] === '\t')) {
      sawListMarker = true
      i += 2
      continue
    }
    if (isAsciiDigit(ch.charCodeAt(0))) {
      let j = i
      while (j < open && j - i < 9 && isAsciiDigit(text.charCodeAt(j))) j += 1
      if (j < open && (text[j] === '.' || text[j] === ')') && j + 1 < open && (text[j + 1] === ' ' || text[j + 1] === '\t')) {
        sawListMarker = true
        i = j + 2
        continue
      }
    }
    return false
  }
  return sawListMarker
}

// Merge half-open `[start, end)` ranges into sorted disjoint intervals so
// membership and overlap queries run in O(log R) instead of scanning every range.
function mergeSortedRanges(ranges) {
  if (ranges.length === 0) return []
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = [[sorted[0][0], sorted[0][1]]]
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i]
    const last = merged[merged.length - 1]
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end
    } else {
      merged.push([start, end])
    }
  }
  return merged
}

function rangeContains(sortedRanges, pos) {
  let lo = 0
  let hi = sortedRanges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const [a, b] = sortedRanges[mid]
    if (pos < a) hi = mid - 1
    else if (pos >= b) lo = mid + 1
    else return true
  }
  return false
}

function rangeOverlaps(sortedRanges, start, end) {
  let lo = 0
  let hi = sortedRanges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const [a, b] = sortedRanges[mid]
    if (end <= a) hi = mid - 1
    else if (start >= b) lo = mid + 1
    else return true
  }
  return false
}

function isEscapedAt(text, pos) {
  let backslashes = 0
  for (let i = pos - 1; i >= 0 && text[i] === '\\'; i -= 1) backslashes += 1
  return (backslashes & 1) === 1
}

// Backward scan from `close - 1` down to `minOpen` for the unescaped opening `[`
// of a Markdown link label. Allows single soft line breaks (LF or CRLF) within
// the label (matching CommonMark and pre-existing multiline links), skips over
// already-matched inline image embeds (`![alt](img)`) and backslash-escaped
// brackets (`\[`, `\]`), and stops on unescaped `]` or any blank line (`\n[ \t\r]*\n`).
function findLinkLabelOpen(text, close, minOpen, embedSpans = null) {
  let eIdx = -1
  if (embedSpans && embedSpans.length > 0 && embedSpans[embedSpans.length - 1][1] > minOpen) {
    let lo = 0
    let hi = embedSpans.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      if (embedSpans[mid][1] <= close) {
        eIdx = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
  }
  let sawNewline = false
  let nonSpaceSinceNewline = false
  for (let i = close - 1; i >= minOpen; i -= 1) {
    if (eIdx >= 0 && embedSpans[eIdx][1] === i + 1) {
      const embedStart = embedSpans[eIdx][0]
      if (embedStart < minOpen) return -1
      nonSpaceSinceNewline = true
      i = embedStart
      eIdx -= 1
      continue
    }
    const ch = text[i]
    if (ch === ']' && !isEscapedAt(text, i)) return -1
    if (ch === '[' && !isEscapedAt(text, i)) return i
    if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) {
      if (sawNewline && !nonSpaceSinceNewline) return -1
      sawNewline = true
      nonSpaceSinceNewline = false
    } else if (ch !== '\r' && ch !== ' ' && ch !== '\t') {
      nonSpaceSinceNewline = true
    }
  }
  return -1
}

// Decode CommonMark backslash-escaped ASCII punctuation before splitting path
// and fragment, while returning `rawHrefLength` (written UTF-16 code units
// before the fragment separator) so `targetRange` stays anchored to source text.
function decodeAndSplitDest(rawTarget) {
  let decodedHref = ''
  for (let i = 0; i < rawTarget.length; i += 1) {
    const ch = rawTarget[i]
    if (ch === '\\' && i + 1 < rawTarget.length && isAsciiPunctuation(rawTarget.charCodeAt(i + 1))) {
      const escaped = rawTarget[i + 1]
      if (escaped === '#') {
        return {
          href: decodedHref,
          fragment: `#${unescapeMarkdownDest(rawTarget.slice(i + 2))}`,
          rawHrefLength: i,
        }
      }
      decodedHref += escaped
      i += 1
    } else if (ch === '#') {
      return {
        href: decodedHref,
        fragment: `#${unescapeMarkdownDest(rawTarget.slice(i + 1))}`,
        rawHrefLength: i,
      }
    } else {
      decodedHref += ch
    }
  }
  return { href: decodedHref, fragment: '', rawHrefLength: rawTarget.length }
}

// Parse optional inline Markdown link whitespace + CommonMark title (`"..."`,
// `'...'`, or `(...)`) starting at `from` and ending at the link's closing `)`.
// Returns `{ closeParen, titleOverLimit, sawTitleOpener }`. Only flags
// `titleOverLimit` when a matching closing quote/paren followed by optional
// whitespace and `)` actually closes the link; because each title delimiter is
// preceded by whitespace (never `\`), scans for the same delimiter are strictly disjoint.
function findInlineCloseAfterDest(text, from) {
  let i = from
  let sawNewline = false
  let nonSpaceSinceNewline = false
  while (i < text.length) {
    const ch = text[i]
    if (ch === ' ' || ch === '\t') {
      i += 1
    } else if (ch === '\n' || ch === '\r') {
      if (sawNewline && !nonSpaceSinceNewline) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: false }
      sawNewline = true
      nonSpaceSinceNewline = false
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1
    } else {
      break
    }
  }
  if (i >= text.length) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: false }
  if (text[i] === ')') return { closeParen: i, titleOverLimit: false, sawTitleOpener: false }
  // A title requires at least one separating whitespace character after the destination.
  if (i === from) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: false }
  const open = text[i]
  const close = open === '"' ? '"' : open === "'" ? "'" : open === '(' ? ')' : null
  if (!close) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: false }
  i += 1
  const titleBodyStart = i
  let tSawNewline = false
  let tNonSpace = false
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length && isAsciiPunctuation(text.charCodeAt(i + 1))) {
      tNonSpace = true
      i += 2
      continue
    }
    if (open === '(' && ch === '(') return { closeParen: -1, titleOverLimit: false, sawTitleOpener: true }
    if (ch === close) {
      const titleLen = i - titleBodyStart
      i += 1
      let aSawNewline = false
      let aNonSpace = false
      while (i < text.length) {
        const ach = text[i]
        if (ach === ' ' || ach === '\t') {
          i += 1
        } else if (ach === '\n' || ach === '\r') {
          if (aSawNewline && !aNonSpace) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: true }
          aSawNewline = true
          aNonSpace = false
          i += ach === '\r' && text[i + 1] === '\n' ? 2 : 1
        } else {
          break
        }
      }
      return i < text.length && text[i] === ')'
        ? { closeParen: i, titleOverLimit: titleLen > MAX_LINK_TITLE_LEN, sawTitleOpener: true }
        : { closeParen: -1, titleOverLimit: false, sawTitleOpener: true }
    }
    if (ch === '\n' || ch === '\r') {
      if (tSawNewline && !tNonSpace) return { closeParen: -1, titleOverLimit: false, sawTitleOpener: true }
      tSawNewline = true
      tNonSpace = false
      if (ch === '\r' && text[i + 1] === '\n') i += 1
    } else if (ch !== ' ' && ch !== '\t') {
      tNonSpace = true
    }
    i += 1
  }
  return { closeParen: -1, titleOverLimit: false, sawTitleOpener: true }
}

function isAsciiPunctuation(code) {
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  )
}

function unescapeMarkdownDest(raw) {
  if (!raw.includes('\\')) return raw
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '\\' && i + 1 < raw.length && isAsciiPunctuation(raw.charCodeAt(i + 1))) {
      out += raw[i + 1]
      i += 1
    } else {
      out += raw[i]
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

// Emit inline-code segment barriers for a GFM §4.10 table row: line bounds plus
// every unescaped `|` cell separator (matching `countGfmTableCells` so inline
// code spans never cross cell boundaries while `\|` remains inside a cell).
function emitTableRowInlineBreaks(text, rowStart, rowEnd, lineStart, nextOffset, inlineBreaks) {
  inlineBreaks.push([lineStart, lineStart])
  for (let i = rowStart; i < rowEnd; i += 1) {
    if (text[i] === '|' && !(i > rowStart && text[i - 1] === '\\')) {
      inlineBreaks.push([i, i + 1])
    }
  }
  inlineBreaks.push([nextOffset, nextOffset])
}

// Strip all leading CommonMark §4.7 link reference definitions from the front of
// a paragraph's `lines` buffer (in place unless `dryRun` is true). Root definitions
// (including continuation lines owned by a root paragraph) emit into `refDefs`,
// `defRanges`, and `limitViolations`; container definitions participate in
// block-boundary classification and CommonMark first-definition label precedence
// (`seenRefKeys`, when explicitly container-prefixed) without emitting graph edges.
// Returns the number of lines remaining after leading definitions.
function stripLeadingRefDefs(text, lines, refDefs, seenRefKeys, defRanges, limitViolations, seenLimitStarts, dryRun = false) {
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
        if (ch === ' ' || ch === '\t' || code < 0x20 || code === 0x7f) break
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
      if (!dryRun && !seenLimitStarts.has(defStart)) {
        seenLimitStarts.add(defStart)
        recordLimitViolation(
          limitViolations,
          { start: defStart, end: defEnd },
          `reference link label exceeds ${MAX_LINK_LABEL_LEN} UTF-16 code unit scanner limit`,
        )
      }
      // CommonMark §4.7 rejects >999-character labels: stop stripping without adding
      // to `defRanges` so the rejected paragraph stays scannable for visible inline
      // links while neither registering a definition nor exposing a following one.
      break
    }

    idx = endLineIdx + 1
    if (dryRun) continue
    defRanges.push([defStart, defEnd])

    const key = normalizeRefLabel(rawLabel)
    if (isExcludedDef) {
      // Reserve CommonMark first-definition precedence for explicit container-prefixed
      // definitions (`> [c]:`, `- [c]:`), without letting an unmatched 4-column lazy
      // continuation inside an unmatched container shadow a following root definition.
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
  if (dryRun) return lines.length - idx
  if (idx > 0) lines.splice(0, idx)
  return lines.length
}

// Unified single-pass CommonMark 0.31.2 Phase 1 + GFM §4.10 block-structure and
// link-reference-definition scanner from `bodyStart` to EOF. Shared by
// `unclosedFenceAtEnd`, `unscannedRegionsAndRefDefs`, and `scanMarkdownLinksDetailed`
// using a real container stack (`blockquote` and `list` frames with monotone
// tab-exact column advancement and O(1) blank-line list-run jumps) plus
// paragraph-buffer §4.7 leading-definition stripping so nested containers,
// fences, HTML blocks 1–7, GFM tables, Setext headings, lazy continuations,
// inline-code boundaries, and link reference definitions share ONE state machine.
function scanBlocksAndRefDefs(text, bodyStart, limitViolations) {
  const fenceRanges = []
  const htmlRanges = []
  const refDefs = new Map()
  const seenRefKeys = new Set()
  const seenLimitStarts = new Set()
  const defRanges = []
  const inlineBreaks = []

  const containers = [] // { kind: 'blockquote' } | { kind: 'list', padding, empty }
  const specialIndices = [] // strictly increasing indices of blockquote or empty list frames
  let openBlockQuotes = 0
  let leaf = null // null | { kind: 'paragraph'|'fence'|'html15'|'html67'|'table'|'indented', ... }

  const pushBlankBreak = (start, end) => {
    if (inlineBreaks.length > 0 && inlineBreaks[inlineBreaks.length - 1][1] === start) {
      inlineBreaks[inlineBreaks.length - 1][1] = end
    } else {
      inlineBreaks.push([start, end])
    }
  }

  const closeLeaf = (endOffset) => {
    if (!leaf) return
    if (leaf.kind === 'fence') {
      fenceRanges.push([leaf.start, endOffset])
    } else if (leaf.kind === 'html15' || leaf.kind === 'html67') {
      htmlRanges.push([leaf.start, endOffset])
    } else if (leaf.kind === 'paragraph') {
      stripLeadingRefDefs(text, leaf.lines, refDefs, seenRefKeys, defRanges, limitViolations, seenLimitStarts)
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
        closeLeaf(lineStart)
        truncateContainers(matched)
        allMatched = true
        inlineBreaks.push([lineStart, lineStart])
      } else if (leaf.kind === 'fence') {
        const p = matchedBlank ? { blank: true } : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos }
        if (!p.blank && p.indent <= 3 && isFenceCloserAt(lineSlice, p.indent, p.nextPos, leaf)) {
          closeLeaf(nextOffset)
        }
        continue
      } else if (leaf.kind === 'html67') {
        if (matchedBlank || ws.wsBlank) {
          closeLeaf(lineStart)
          pushBlankBreak(lineStart, nextOffset)
        }
        continue
      } else if (leaf.kind === 'html15') {
        if (!matchedBlank && leaf.endCheck(lineSlice.slice(cur.pos))) {
          closeLeaf(nextOffset)
        }
        continue
      } else if (leaf.kind === 'indented') {
        const p = matchedBlank ? { blank: true } : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col }
        if (p.blank) {
          pushBlankBreak(lineStart, nextOffset)
          continue
        }
        if (p.indent >= 4) continue
        leaf = null
        inlineBreaks.push([lineStart, lineStart])
      } else if (leaf.kind === 'table') {
        const p = matchedBlank
          ? { blank: true }
          : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos, nextCol: ws.wsEndCol }
        if (p.blank) {
          leaf = null
          pushBlankBreak(lineStart, nextOffset)
          continue
        }
        if (p.indent >= 4) {
          leaf = { kind: 'indented' }
          inlineBreaks.push([lineStart, lineStart])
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
          emitTableRowInlineBreaks(text, lineStart + p.nextPos, rawLineEnd, lineStart, nextOffset, inlineBreaks)
          continue
        }
        leaf = null
        inlineBreaks.push([lineStart, lineStart])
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
      if (leaf) closeLeaf(lineStart)
      if (!allMatched) {
        truncateContainers(matched)
        allMatched = true
      }
      inlineBreaks.push([lineStart, lineStart])
    }

    let p = matchedBlank
      ? { blank: true, indent: 0, nextPos: lineSlice.length, nextCol: cur.col }
      : { blank: ws.wsBlank, indent: ws.wsEndCol - cur.col, nextPos: ws.wsEndPos, nextCol: ws.wsEndCol }

    while (true) {
      if (p.blank) {
        if (leaf) closeLeaf(lineStart)
        if (!allMatched) truncateContainers(matched)
        pushBlankBreak(lineStart, nextOffset)
        break
      }

      if (p.indent >= 4) {
        if (leaf?.kind === 'paragraph') {
          const explicitContainer = matched > 0 || openedContainerOnLine
          const lineRaw = text.slice(lineStart + p.nextPos, rawLineEnd)
          const prevLine = leaf.lines[leaf.lines.length - 1]
          if (
            !leaf.couldBeDefOnly &&
            (lineRaw.includes(']:') ||
              lineRaw.includes('"') ||
              lineRaw.includes("'") ||
              lineRaw.includes(')') ||
              (prevLine && text[prevLine.rawEnd - 1] === ':'))
          ) {
            leaf.couldBeDefOnly = true
          }
          leaf.lines.push({
            rawStart: lineStart + p.nextPos,
            rawEnd: rawLineEnd,
            lineStart,
            nextOffset,
            indent: p.indent,
            inContainer: explicitContainer || leaf.inContainer,
            reserveIfExcluded: explicitContainer,
          })
          leaf.totalChars += rawLineEnd - (lineStart + p.nextPos) + 1
        } else {
          closeUnmatchedForNewBlock()
          leaf = { kind: 'indented' }
        }
        break
      }

      const ch = lineSlice[p.nextPos]

      // 1. Block quote marker (`>`).
      if (ch === '>') {
        closeUnmatchedForNewBlock()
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
        inlineBreaks.push([nextOffset, nextOffset])
        break
      }

      // 3. Fenced code block opener (``` or ~~~).
      const fenceOpen = matchFenceOpenerAt(lineSlice, p.indent, p.nextPos)
      if (fenceOpen) {
        closeUnmatchedForNewBlock()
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
          const openPos = lineStart + p.nextPos
          if (endCheck(lineSlice.slice(p.nextPos))) {
            htmlRanges.push([openPos, nextOffset])
          } else {
            leaf = { kind: 'html15', start: openPos, endCheck }
          }
          break
        }
        // CommonMark §4.6: type-6 HTML can interrupt a paragraph; type-7 HTML cannot
        // interrupt a same-container paragraph (even a definition-only one, matching
        // CommonMark.js and micromark). On a lazy/outdented line (`!allMatched`),
        // a dry-run check allows type-7 HTML only when the unmatched inner container's
        // buffered paragraph consists solely of complete §4.7 definitions without
        // prematurely mutating an unfinished multi-line title or definition.
        let htmlKind = matchHtmlBlockType6Or7(lineSlice, p.nextPos, false)
        if (htmlKind === 0 && matchHtmlBlockType6Or7(lineSlice, p.nextPos, true) === 7) {
          if (leaf?.kind !== 'paragraph') {
            htmlKind = 7
          } else if (!allMatched && leaf.couldBeDefOnly) {
            const remaining = stripLeadingRefDefs(
              text,
              leaf.lines,
              refDefs,
              seenRefKeys,
              defRanges,
              limitViolations,
              seenLimitStarts,
              true,
            )
            if (remaining === 0) {
              htmlKind = 7
            } else {
              leaf.couldBeDefOnly = false
            }
          }
        }
        if (htmlKind > 0) {
          closeUnmatchedForNewBlock()
          leaf = { kind: 'html67', start: lineStart + p.nextPos }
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
          defRanges,
          limitViolations,
          seenLimitStarts,
        )
        if (remaining > 0) {
          leaf = null
          inlineBreaks.push([lineStart, nextOffset])
          break
        }
        // Paragraph consisted solely of definitions: fall through so `---` can be a
        // thematic break and `===` starts a new paragraph (CommonMark Example 197).
        leaf = null
      }

      // 6. Thematic break (`---`, `***`, `___`).
      if ((ch === '*' || ch === '-' || ch === '_') && isThematicBreakAt(p.nextPos)) {
        closeUnmatchedForNewBlock()
        inlineBreaks.push([lineStart, nextOffset])
        break
      }

      // 7. List item marker (CommonMark §5.2 / §5.3). Checked before GFM table delimiter
      // rows so `- | - |` interrupts as a bullet list item rather than a table delimiter.
      const interruptingPara = allMatched && leaf?.kind === 'paragraph'
      const lm = matchListMarkerAt(lineSlice, p, interruptingPara)
      if (lm) {
        closeUnmatchedForNewBlock()
        if (lm.isEmpty) specialIndices.push(containers.length)
        containers.push({ kind: 'list', padding: lm.padding, empty: lm.isEmpty })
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
                  defRanges,
                  limitViolations,
                  seenLimitStarts,
                )
              }
              emitTableRowInlineBreaks(
                text,
                headerEntry.rawStart,
                headerEntry.rawEnd,
                headerEntry.lineStart,
                headerEntry.nextOffset,
                inlineBreaks,
              )
              inlineBreaks.push([lineStart, nextOffset])
              leaf = { kind: 'table' }
              break
            }
          }
        }
      }

      // 9. Ordinary paragraph line (either continuing/lazily continuing `leaf`, or
      // opening a new paragraph after closing any unmatched containers).
      const explicitContainer = matched > 0 || openedContainerOnLine
      const lineEntry = {
        rawStart: lineStart + p.nextPos,
        rawEnd: rawLineEnd,
        lineStart,
        nextOffset,
        indent: p.indent,
        inContainer: explicitContainer,
        reserveIfExcluded: explicitContainer,
      }
      if (leaf?.kind === 'paragraph') {
        const lineRaw = text.slice(lineEntry.rawStart, rawLineEnd)
        const prevLine = leaf.lines[leaf.lines.length - 1]
        if (
          !leaf.couldBeDefOnly &&
          (lineRaw.includes(']:') ||
            lineRaw.includes('"') ||
            lineRaw.includes("'") ||
            lineRaw.includes(')') ||
            (prevLine && text[prevLine.rawEnd - 1] === ':'))
        ) {
          leaf.couldBeDefOnly = true
        }
        leaf.lines.push(lineEntry)
        leaf.totalChars += rawLineEnd - lineEntry.rawStart + 1
      } else {
        if (!allMatched) truncateContainers(matched)
        leaf = {
          kind: 'paragraph',
          lines: [lineEntry],
          totalChars: rawLineEnd - lineEntry.rawStart + 1,
          inContainer: explicitContainer,
          couldBeDefOnly: lineEntry.rawStart < rawLineEnd && text[lineEntry.rawStart] === '[',
        }
      }
      break
    }
  }

  let openFence = null
  if (leaf?.kind === 'fence') {
    fenceRanges.push([leaf.start, text.length])
    if (!leaf.hasBlockQuote) {
      openFence = { char: leaf.char, length: leaf.length, indent: leaf.indent, start: leaf.start }
    }
  } else {
    closeLeaf(text.length)
  }
  return { fenceRanges, openFence, htmlRanges, refDefs, defRanges, inlineBreaks }
}

// Confirm whether an unangled balanced/escaped destination that already exceeded
// `MAX_LINK_DEST_LEN` actually closes with `)` or whitespace at `parenDepth === 0`,
// skipping plain text runs via regex. Returns `{ badDest, destEnd, closeParen }`.
function confirmOverLimitBalancedDest(text, from, initialParenDepth) {
  const specialRe = /[()\\ \t\n\r\x00-\x1f]/g
  specialRe.lastIndex = from
  let parenDepth = initialParenDepth
  while (true) {
    const m = specialRe.exec(text)
    if (!m) return { badDest: true, destEnd: -1, closeParen: -1 }
    const pos = m.index
    const ch = text[pos]
    if (ch === '\\' && pos + 1 < text.length && isAsciiPunctuation(text.charCodeAt(pos + 1))) {
      specialRe.lastIndex = pos + 2
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      return parenDepth > 0
        ? { badDest: true, destEnd: -1, closeParen: -1 }
        : { badDest: false, destEnd: pos, closeParen: -1 }
    }
    if (ch.charCodeAt(0) < 0x20) {
      return { badDest: true, destEnd: -1, closeParen: -1 }
    }
    if (ch === '(') {
      parenDepth += 1
      if (parenDepth > MAX_INLINE_PAREN_DEPTH) return { badDest: true, destEnd: -1, closeParen: -1 }
    } else if (ch === ')') {
      if (parenDepth === 0) return { badDest: false, destEnd: pos, closeParen: pos }
      parenDepth -= 1
    }
  }
}

// Bounded forward scanner for inline Markdown links `[label](href)` and embeds
// `![alt](href)` / `![](href)`. Supports nested links wrapping image embeds
// (`[![alt](img)](href)`), surrounding destination whitespace, angle-bracket
// destinations (`<...>`) with backslash escapes, balanced parentheses and
// CommonMark punctuation escapes (`\)`) inside unangled destinations, and
// optional titles (`"..."`, `'...'`, `(...)`). Bounds are inclusive at
// MAX_LINK_LABEL_LEN (999), MAX_LINK_DEST_LEN (4096), and MAX_LINK_TITLE_LEN
// (1024) UTF-16 code units; closed non-fragment links exceeding any bound emit
// `link-exceeds-scanner-limit`.
function scanInlineMarkdownLinks(text, skipped, beginsInside, limitViolations, syntaxBreaks = null, collectTails = null) {
  const inlineLinks = []
  const nonEmbedInlineRanges = []
  const inlineEmbedSpans = []
  const suppressedInlineRanges = []
  let cursor = 0
  let floor = 0
  let nextCloseParen = text.indexOf(')')
  let nextOpenParen = text.indexOf('(')
  let nextBackslash = text.indexOf('\\')
  let nextHash = text.indexOf('#')
  let nextTick = collectTails ? text.indexOf('`') : -1
  const blankLineRe = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)/g
  let nextBlankLine = -1
  let blankScannedTo = 0
  const findNextBlankLine = (from) => {
    if (nextBlankLine >= from) return nextBlankLine
    if (blankScannedTo >= text.length) return -1
    blankLineRe.lastIndex = Math.max(from, blankScannedTo)
    const m = blankLineRe.exec(text)
    if (m) {
      nextBlankLine = m.index
      blankScannedTo = m.index + 1
      return m.index
    }
    blankScannedTo = text.length
    nextBlankLine = -1
    return -1
  }
  let nextWs = -1
  let wsScannedTo = 0
  const findNextWs = (from) => {
    if (nextWs >= from) return nextWs
    let i = Math.max(from, wsScannedTo)
    while (i < text.length) {
      const ch = text[i]
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        nextWs = i
        wsScannedTo = i + 1
        return i
      }
      i += 1
    }
    wsScannedTo = text.length
    nextWs = -1
    return -1
  }

  while (cursor < text.length) {
    const mid = text.indexOf('](', cursor)
    if (mid === -1) break
    cursor = mid + 2
    // Backslash-escaped `\]` does not close a link label and must not advance `floor`.
    if (isEscapedAt(text, mid)) continue

    // CommonMark allows horizontal spaces/tabs (and at most one soft line break)
    // immediately after `(` before the destination.
    let destStart = mid + 2
    let leadNewline = false
    let leadInvalid = false
    while (destStart < text.length) {
      const ch = text[destStart]
      if (ch === ' ' || ch === '\t') {
        destStart += 1
      } else if (ch === '\n' || ch === '\r') {
        if (leadNewline) {
          leadInvalid = true
          break
        }
        leadNewline = true
        destStart += ch === '\r' && text[destStart + 1] === '\n' ? 2 : 1
      } else {
        break
      }
    }
    if (leadInvalid || destStart >= text.length) continue

    while (nextCloseParen !== -1 && nextCloseParen < destStart) {
      nextCloseParen = text.indexOf(')', destStart)
    }
    if (nextCloseParen === -1) break

    // Scan backward to `floor`, jumping over any already-matched inline image
    // embeds so outer links wrapping images (`[![a](img)](href)`) are preserved.
    const savedFloor = floor
    const open = findLinkLabelOpen(text, mid, floor, inlineEmbedSpans)
    floor = mid + 1
    if (open === -1) continue
    const embed = open > 0 && text[open - 1] === '!' && !isEscapedAt(text, open - 1)
    const labelLength = mid - open - 1
    if (labelLength === 0 && !embed) continue
    const labelOverLimit = labelLength > MAX_LINK_LABEL_LEN

    let targetStart = destStart
    let targetEnd = -1
    let closeParen = -1
    let destOverLimit = false
    let titleOverLimit = false

    if (text[destStart] === '<') {
      // Walk to the closing unescaped `>` on the same line, honoring CommonMark
      // backslash escapes (`\>`, `\<`, `\\`). Because every subsequent `](<` has
      // an unescaped `<` (preceded by `(` or whitespace), walks are strictly disjoint.
      const innerStart = destStart + 1
      let closeAngle = -1
      let nestedOpen = false
      for (let i = innerStart; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < text.length && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          i += 1
          continue
        }
        if (ch === '\n' || ch === '\r' || ch === '<') {
          nestedOpen = true
          break
        }
        if (ch === '>') {
          closeAngle = i
          break
        }
      }
      if (nestedOpen || closeAngle === -1) continue
      const destLen = closeAngle - innerStart
      if (destLen === 0) continue
      const afterDest = findInlineCloseAfterDest(text, closeAngle + 1)
      if (afterDest.closeParen === -1) continue
      closeParen = afterDest.closeParen
      titleOverLimit = afterDest.titleOverLimit
      targetStart = innerStart
      targetEnd = closeAngle
      destOverLimit = destLen > MAX_LINK_DEST_LEN
    } else {
      while (nextOpenParen !== -1 && nextOpenParen < destStart) {
        nextOpenParen = text.indexOf('(', destStart)
      }
      while (nextBackslash !== -1 && nextBackslash < destStart) {
        nextBackslash = text.indexOf('\\', destStart)
      }
      const ws = findNextWs(destStart)
      const hasOpenBeforeClose = nextOpenParen !== -1 && nextOpenParen < nextCloseParen
      const openInsideDest = hasOpenBeforeClose && (ws === -1 || nextOpenParen < ws)
      const backslashInsideDest =
        nextBackslash !== -1 &&
        nextBackslash < nextCloseParen &&
        (ws === -1 || nextBackslash < ws)

      if (openInsideDest || backslashInsideDest) {
        // Bounded character walk for balanced parentheses (`./guide(2026).md`) and
        // backslash-escaped punctuation (`./guide\(1\).md`) in unangled destinations.
        let parenDepth = 0
        let i = destStart
        let destEnd = -1
        let badDest = false
        while (i < text.length) {
          const ch = text[i]
          const code = ch.charCodeAt(0)
          if (ch === '\\' && i + 1 < text.length && isAsciiPunctuation(text.charCodeAt(i + 1))) {
            i += 2
            if (i - destStart > MAX_LINK_DEST_LEN) {
              destOverLimit = true
              const tail = confirmOverLimitBalancedDest(text, i, parenDepth)
              badDest = tail.badDest
              destEnd = tail.destEnd
              closeParen = tail.closeParen
              break
            }
            continue
          }
          if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
            if (parenDepth > 0) {
              badDest = true
            } else {
              destEnd = i
            }
            break
          }
          if (code < 0x20) {
            badDest = true
            break
          }
          if (ch === '(') {
            parenDepth += 1
            if (parenDepth > MAX_INLINE_PAREN_DEPTH) {
              badDest = true
              break
            }
          } else if (ch === ')') {
            if (parenDepth === 0) {
              destEnd = i
              closeParen = i
              break
            }
            parenDepth -= 1
          }
          i += 1
          if (i - destStart > MAX_LINK_DEST_LEN) {
            destOverLimit = true
            const tail = confirmOverLimitBalancedDest(text, i, parenDepth)
            badDest = tail.badDest
            destEnd = tail.destEnd
            closeParen = tail.closeParen
            break
          }
        }
        if (badDest || destEnd <= destStart) continue
        if (closeParen === -1) {
          const afterDest = findInlineCloseAfterDest(text, destEnd)
          if (afterDest.closeParen === -1) continue
          closeParen = afterDest.closeParen
          titleOverLimit = afterDest.titleOverLimit
        }
        targetStart = destStart
        targetEnd = destEnd
        if (destEnd - destStart > MAX_LINK_DEST_LEN) destOverLimit = true
      } else if (ws !== -1 && ws < nextCloseParen) {
        // Whitespace occurs before the first `)` — either a destination followed by
        // optional whitespace / CommonMark title (`./guide.md "Title"`, `'Title'`, `(Title)`)
        // or a single-paragraph `#fragment with spaces` (preserved for compatibility).
        while (nextHash !== -1 && nextHash < destStart) {
          nextHash = text.indexOf('#', destStart)
        }
        const hashBeforeWs = nextHash !== -1 && nextHash < ws
        const afterDest =
          ws > destStart
            ? findInlineCloseAfterDest(text, ws)
            : { closeParen: -1, titleOverLimit: false, sawTitleOpener: false }
        if (afterDest.closeParen !== -1) {
          targetStart = destStart
          targetEnd = ws
          closeParen = afterDest.closeParen
          titleOverLimit = afterDest.titleOverLimit
          destOverLimit = ws - destStart > MAX_LINK_DEST_LEN
        } else if (hashBeforeWs && !afterDest.sawTitleOpener) {
          const blank = findNextBlankLine(destStart)
          if (blank !== -1 && blank < nextCloseParen) continue
          targetStart = destStart
          targetEnd = nextCloseParen
          closeParen = nextCloseParen
          destOverLimit = nextCloseParen - destStart > MAX_LINK_DEST_LEN
        } else {
          continue
        }
      } else {
        // Fast O(1) path: no `(`, no `\`, and no whitespace before `nextCloseParen`.
        if (nextCloseParen === destStart) continue
        targetStart = destStart
        targetEnd = nextCloseParen
        closeParen = nextCloseParen
        destOverLimit = nextCloseParen - destStart > MAX_LINK_DEST_LEN
      }
    }

    const end = closeParen + 1
    if (beginsInside(skipped, open) || beginsInside(skipped, mid) || crossesBreak(syntaxBreaks, open, end)) continue
    if (collectTails) {
      const tailStart = mid + 2
      while (nextTick !== -1 && nextTick < tailStart) {
        nextTick = text.indexOf('`', tailStart)
      }
      if (nextTick !== -1 && nextTick < end) {
        collectTails.push({ open, mid, tailStart, end })
      }
    }
    if (labelOverLimit || destOverLimit || titleOverLimit) {
      // Skip fragment-only constructs (`[a](#...)` / `[a](\#...)`), which have empty href.
      if (text[targetStart] === '#' || (text[targetStart] === '\\' && text[targetStart + 1] === '#')) {
        suppressedInlineRanges.push([open, end])
        cursor = end
        floor = end
        continue
      }
      suppressedInlineRanges.push([open, end])
      recordLimitViolation(
        limitViolations,
        { start: open, end },
        labelOverLimit
          ? `inline link label exceeds ${MAX_LINK_LABEL_LEN} UTF-16 code unit scanner limit`
          : destOverLimit
            ? `inline link destination exceeds ${MAX_LINK_DEST_LEN} UTF-16 code unit scanner limit`
            : `inline link title exceeds ${MAX_LINK_TITLE_LEN} UTF-16 code unit scanner limit`,
      )
      cursor = end
      floor = end
      continue
    }

    const writtenTarget = text.slice(targetStart, targetEnd)
    const { href, fragment, rawHrefLength } = decodeAndSplitDest(writtenTarget)
    if (!href) {
      suppressedInlineRanges.push([open, end])
      if (embed) {
        const embedStart = open - 1
        while (inlineEmbedSpans.length > 0 && inlineEmbedSpans[inlineEmbedSpans.length - 1][0] >= embedStart) {
          inlineEmbedSpans.pop()
        }
        inlineEmbedSpans.push([embedStart, end])
        floor = savedFloor
      } else {
        floor = end
      }
      cursor = end
      continue
    }
    if (embed) {
      const embedStart = open - 1
      while (inlineEmbedSpans.length > 0 && inlineEmbedSpans[inlineEmbedSpans.length - 1][0] >= embedStart) {
        inlineEmbedSpans.pop()
      }
      inlineEmbedSpans.push([embedStart, end])
      // Preserve `savedFloor` so an enclosing `[...](outer)` around this image can still locate its `[`.
      floor = savedFloor
    } else {
      nonEmbedInlineRanges.push([open, end])
      floor = end
    }
    inlineLinks.push({
      syntax: 'markdown',
      embed,
      href,
      fragment,
      range: { start: open, end },
      targetRange: { start: targetStart, end: targetStart + rawHrefLength },
    })
    cursor = end
  }
  return { inlineLinks, nonEmbedInlineRanges, inlineEmbedSpans, suppressedInlineRanges }
}

// Bounded forward scanner for reference-style Markdown link uses (`[text][ref]`,
// `![][ref]`, `[ref][]`, `[ref]`), including outer reference links wrapping
// inline image embeds (`[![alt](img)][ref]`). Emits at most one occurrence per
// referenced definition anchored at the definition's own `range` and `targetRange`
// so `targetRange` always lies inside `range` and downstream rewriters update
// shared definitions once without overlapping byte edits.
function scanReferenceMarkdownLinks(text, skipped, consumed, embedSpans, refDefs, beginsInside, overlaps, syntaxBreaks = null) {
  if (refDefs.size === 0) return []
  const usedDefs = new Map()
  const recordUse = (refKey, embed) => {
    if (!refDefs.has(refKey)) return
    let uses = usedDefs.get(refKey)
    if (!uses) {
      uses = []
      usedDefs.set(refKey, uses)
    }
    uses.push({ embed })
  }

  let cursor = 0
  let prevClose = -1
  let lineStart = 0
  let nextLf = text.indexOf('\n')
  let nextCr = text.indexOf('\r')
  const lineStartFor = (pos) => {
    while (true) {
      if (nextLf !== -1 && nextLf < lineStart) nextLf = text.indexOf('\n', lineStart)
      if (nextCr !== -1 && nextCr < lineStart) nextCr = text.indexOf('\r', lineStart)
      const eol =
        nextCr !== -1 && (nextLf === -1 || nextCr < nextLf) ? nextCr : nextLf
      if (eol === -1 || eol >= pos) break
      lineStart = text[eol] === '\r' && text[eol + 1] === '\n' ? eol + 2 : eol + 1
    }
    return lineStart
  }

  while (cursor < text.length) {
    const close = text.indexOf(']', cursor)
    if (close === -1) break
    cursor = close + 1
    if (isEscapedAt(text, close)) continue
    // Skip `]` inside an already-matched inline image embed without advancing `prevClose`
    // so an enclosing `[![alt](img)][ref]` can locate its outer opening `[`.
    if (beginsInside(embedSpans, close)) continue

    const minOpen = Math.max(prevClose + 1, close - 1 - MAX_LINK_LABEL_LEN)
    const open = findLinkLabelOpen(text, close, minOpen, embedSpans)
    prevClose = close
    if (open === -1) continue

    const embed = open > 0 && text[open - 1] === '!' && !isEscapedAt(text, open - 1)
    const label1 = text.slice(open + 1, close)

    // Full (`[text][ref]`, `![][ref]`, multiline `[text][a\nb]`) or collapsed (`[ref][]`) reference link.
    if (text[close + 1] === '[') {
      const maxSecond = Math.min(text.length, close + 2 + MAX_LINK_LABEL_LEN + 1)
      let close2 = -1
      let sawNl2 = false
      let nonWsSinceNl2 = false
      for (let i = close + 2; i < maxSecond; i += 1) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < maxSecond && isAsciiPunctuation(text.charCodeAt(i + 1))) {
          nonWsSinceNl2 = true
          i += 1
          continue
        }
        if (ch === '[') break
        if (ch === ']') {
          close2 = i
          break
        }
        if (ch === '\n' || ch === '\r') {
          if (sawNl2 && !nonWsSinceNl2) break
          sawNl2 = true
          nonWsSinceNl2 = false
          if (ch === '\r' && i + 1 < maxSecond && text[i + 1] === '\n') i += 1
        } else if (ch !== ' ' && ch !== '\t') {
          nonWsSinceNl2 = true
        }
      }
      if (close2 !== -1) {
        const label2 = text.slice(close + 2, close2)
        const hasLabel1 = label1.trim().length > 0
        const hasLabel2 = label2.trim().length > 0
        if (hasLabel1 || (embed && hasLabel2)) {
          const refKey = normalizeRefLabel(hasLabel2 ? label2 : label1)
          const useStart = open
          const useEnd = close2 + 1
          if (
            refDefs.has(refKey) &&
            !beginsInside(skipped, useStart) &&
            !beginsInside(skipped, close) &&
            !beginsInside(embedSpans, useStart) &&
            !beginsInside(embedSpans, useEnd - 1) &&
            !overlaps(consumed, useStart, useEnd) &&
            !crossesBreak(syntaxBreaks, useStart, useEnd)
          ) {
            recordUse(refKey, embed)
            cursor = close2 + 1
            prevClose = close2
            continue
          }
        }
      }
    }

    // Shortcut reference (`[ref]`, `![ref]`). Check map membership first so
    // non-reference brackets skip line-prefix and range checks in O(1).
    if (!label1.trim()) continue
    const refKey = normalizeRefLabel(label1)
    if (!refDefs.has(refKey)) continue

    // Per CommonMark §6.5, only an immediately adjacent `[` or `(` disqualifies
    // a shortcut reference; horizontal whitespace (`[a] [b]`, `[a] (note)`) does not.
    if (text[close + 1] === '[' || text[close + 1] === '(') continue

    // Ignore GFM §5.3 task-list checkboxes (`- [ ]`, `- [x]`, `1. [X]`, `> - [x]`).
    if (!embed && (label1 === ' ' || label1 === 'x' || label1 === 'X')) {
      const ls = lineStartFor(open)
      const after = text[close + 1]
      if (
        isTaskCheckboxPrefix(text, ls, open) &&
        (after === undefined || after === ' ' || after === '\t' || after === '\r' || after === '\n')
      ) {
        continue
      }
    }

    const useStart = open
    const useEnd = close + 1
    if (
      !beginsInside(skipped, useStart) &&
      !beginsInside(skipped, close) &&
      !beginsInside(embedSpans, useStart) &&
      !beginsInside(embedSpans, useEnd - 1) &&
      !overlaps(consumed, useStart, useEnd) &&
      !crossesBreak(syntaxBreaks, useStart, useEnd)
    ) {
      recordUse(refKey, embed)
    }
  }

  const emitted = []
  for (const [refKey, uses] of usedDefs) {
    const def = refDefs.get(refKey)
    emitted.push({
      syntax: 'markdown',
      embed: uses.every((u) => u.embed),
      href: def.href,
      fragment: def.fragment,
      range: { ...def.defRange },
      targetRange: { ...def.targetRange },
    })
  }
  return emitted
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

// Regions whose text is never read as a link: block-level regions (front matter,
// fenced code, and HTML block types 1–7) plus inline code spans, paired with the
// unified block-pass reference definitions. Offsets index the text as read, with
// no newline normalization.
function unscannedRegionsAndRefDefs(text, limitViolations) {
  const bodyStart = frontMatterEnd(text)
  const scanned = scanBlocksAndRefDefs(text, bodyStart, limitViolations)
  const blockRanges = bodyStart > 0 ? [[0, bodyStart], ...scanned.fenceRanges] : [...scanned.fenceRanges]
  for (const hr of scanned.htmlRanges) blockRanges.push(hr)
  const syntaxBreaks = normalizeSyntaxBreaks(scanned.inlineBreaks)
  const ranges = [...blockRanges]

  // Inline code between unscanned block ranges, reference definitions, and
  // recognized block/table-cell boundaries. Share ONE monotone backtick cursor,
  // apply CommonMark §6.1 opening-backtick escape rules, keep parsed inline-link
  // destination/title backticks out of code-span pairing when the enclosing link
  // is not suppressed by a prior code span, and skip barrier sorting when no
  // backticks exist.
  const runRe = /`+/g
  runRe.lastIndex = bodyStart
  let nextRun = runRe.exec(text)
  if (nextRun) {
    let candidateTails = []
    if (text.indexOf('](', bodyStart) !== -1) {
      const blockAndDefSkipped = mergeSortedRanges(
        scanned.defRanges.length > 0 ? [...blockRanges, ...scanned.defRanges] : blockRanges,
      )
      scanInlineMarkdownLinks(text, blockAndDefSkipped, rangeContains, null, syntaxBreaks, candidateTails)
      if (candidateTails.length > 1) {
        candidateTails.sort((a, b) => a.tailStart - b.tailStart || a.open - b.open)
      }
    }
    const barrierInput = []
    for (const r of blockRanges) {
      if (r[0] >= bodyStart) barrierInput.push(r)
    }
    for (const r of scanned.defRanges) {
      if (r[0] >= bodyStart) barrierInput.push(r)
    }
    for (const r of syntaxBreaks) {
      if (r[0] >= bodyStart) barrierInput.push(r)
    }
    barrierInput.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    barrierInput.push([text.length, text.length])
    const blankRe = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)/g
    let nextBlank = null
    let blankScannedTo = bodyStart
    const findBlankAtOrAfter = (pos) => {
      if (nextBlank && nextBlank.index >= pos) return nextBlank.index
      if (blankScannedTo >= text.length) return -1
      blankRe.lastIndex = Math.max(pos, blankScannedTo)
      nextBlank = blankRe.exec(text)
      if (nextBlank) {
        blankScannedTo = nextBlank.index + 1
        return nextBlank.index
      }
      blankScannedTo = text.length
      return -1
    }
    const tailCursor = { idx: 0 }
    let segmentStart = bodyStart
    for (const [blockStart, blockEnd] of barrierInput) {
      if (segmentStart < blockStart) {
        if (nextRun && nextRun.index < segmentStart) {
          runRe.lastIndex = segmentStart
          nextRun = runRe.exec(text)
        }
        if (!nextRun) break
        if (nextRun.index < blockStart) {
          nextRun = inlineCodeRanges(
            text,
            segmentStart,
            blockStart,
            ranges,
            runRe,
            nextRun,
            findBlankAtOrAfter,
            candidateTails,
            tailCursor,
          )
        }
      }
      segmentStart = Math.max(segmentStart, blockEnd)
    }
  }
  return {
    allRanges: ranges.sort((a, b) => a[0] - b[0]),
    refDefs: scanned.refDefs,
    defRanges: scanned.defRanges,
    syntaxBreaks,
  }
}

// Monotone inline-code scanner across `[from, to)` using shared document-wide
// backtick and blank-line cursors, honoring CommonMark §6.1 backslash-escaped
// opening backticks and excluding backticks inside live inline-link tails
// (`(dest "title")`) whose link label was not killed by an earlier code span.
// Returns the next unread backtick match (at or after `to`).
function inlineCodeRanges(text, from, to, ranges, runRe, nextRun, findBlankAtOrAfter, candidateTails, tailCursor) {
  while (nextRun && nextRun.index < to) {
    const blankIdx = findBlankAtOrAfter(nextRun.index)
    const paragraphEnd = Math.min(to, blankIdx !== -1 ? blankIdx : text.length)

    const runs = []
    const byLen = new Map()
    while (nextRun && nextRun.index < paragraphEnd) {
      const len = nextRun[0].length
      const idx = runs.length
      runs.push({ start: nextRun.index, end: nextRun.index + len, len })
      let list = byLen.get(len)
      if (!list) {
        list = []
        byLen.set(len, list)
      }
      list.push(idx)
      nextRun = runRe.exec(text)
    }
    if (runs.length >= 2) {
      const codeSpans = []
      const runConsumed = candidateTails.length > 0 ? new Uint8Array(runs.length) : null
      if (runConsumed) {
        while (tailCursor.idx < candidateTails.length && candidateTails[tailCursor.idx].end <= runs[0].start) {
          tailCursor.idx += 1
        }
      }
      const cursors = new Map()
      let i = 0
      while (i < runs.length) {
        if (runConsumed) {
          const curRunStart = runs[i].start
          while (tailCursor.idx < candidateTails.length && candidateTails[tailCursor.idx].tailStart <= curRunStart) {
            const t = candidateTails[tailCursor.idx]
            tailCursor.idx += 1
            if (t.end <= curRunStart) continue
            if (!rangeContains(codeSpans, t.open) && !rangeContains(codeSpans, t.mid)) {
              // Binary search for first run at or after `t.tailStart` and mark all runs in `[t.tailStart, t.end)`.
              let lo = i
              let hi = runs.length - 1
              let firstR = runs.length
              while (lo <= hi) {
                const mid = (lo + hi) >>> 1
                if (runs[mid].start >= t.tailStart) {
                  firstR = mid
                  hi = mid - 1
                } else {
                  lo = mid + 1
                }
              }
              for (let r = firstR; r < runs.length && runs[r].start < t.end; r += 1) {
                runConsumed[r] = 1
              }
            }
          }
          if (runConsumed[i]) {
            i += 1
            continue
          }
        }
        let openStart = runs[i].start
        let openLen = runs[i].len
        if (isEscapedAt(text, openStart)) {
          if (openLen === 1) {
            i += 1
            continue
          }
          openStart += 1
          openLen -= 1
        }
        const list = byLen.get(openLen)
        if (!list) {
          i += 1
          continue
        }
        let c = cursors.get(openLen) ?? 0
        while (c < list.length && (list[c] <= i || (runConsumed && runConsumed[list[c]]))) c += 1
        if (c < list.length) {
          const j = list[c]
          const span = [openStart, runs[j].end]
          ranges.push(span)
          codeSpans.push(span)
          cursors.set(openLen, c + 1)
          i = j + 1
        } else {
          cursors.set(openLen, list.length)
          i += 1
        }
      }
    }
  }
  return nextRun
}

function scanMarkdownLinksDetailed(raw) {
  const text = String(raw ?? '')
  const found = []
  const wikiRanges = []
  const limitViolations = []
  const { allRanges, refDefs, defRanges, syntaxBreaks } = unscannedRegionsAndRefDefs(text, limitViolations)
  const skipped = mergeSortedRanges(allRanges)

  // Recognize inline Markdown links (and closed over-limit / fragment-only inline links)
  // before scanning wikilinks so `[[target]]` inside a recognized Markdown title or
  // destination never suppresses the enclosing link or its strict-mode diagnostics.
  // Exclude reference definition spans so inline markup inside definition titles is ignored.
  const inlineSkipped = defRanges.length > 0 ? mergeSortedRanges([...allRanges, ...defRanges]) : skipped
  const { inlineLinks, nonEmbedInlineRanges, inlineEmbedSpans, suppressedInlineRanges } = scanInlineMarkdownLinks(
    text,
    inlineSkipped,
    rangeContains,
    limitViolations,
    syntaxBreaks,
  )
  for (const link of inlineLinks) found.push(link)

  const inlineAndDefInput = []
  for (const r of nonEmbedInlineRanges) inlineAndDefInput.push(r)
  for (const r of inlineEmbedSpans) inlineAndDefInput.push(r)
  for (const r of suppressedInlineRanges) inlineAndDefInput.push(r)
  for (const r of defRanges) inlineAndDefInput.push(r)
  const inlineAndDefRanges = mergeSortedRanges(inlineAndDefInput)

  for (const m of text.matchAll(WIKILINK_RE)) {
    const start = m.index
    const end = start + m[0].length
    if (rangeContains(skipped, start) || rangeOverlaps(inlineAndDefRanges, start, end) || crossesBreak(syntaxBreaks, start, end)) {
      continue
    }
    wikiRanges.push([start, end])
    found.push({
      syntax: 'wikilink',
      embed: text[start - 1] === '!' && !isEscapedAt(text, start - 1),
      href: m[1].trim(),
      fragment: m[2] ?? '',
      range: { start, end },
      targetRange: { start: start + 2, end: start + 2 + m[1].length },
    })
  }

  if (refDefs.size > 0) {
    const consumedInput = []
    for (const r of wikiRanges) consumedInput.push(r)
    for (const r of nonEmbedInlineRanges) consumedInput.push(r)
    for (const r of suppressedInlineRanges) consumedInput.push(r)
    for (const r of defRanges) consumedInput.push(r)
    const consumed = mergeSortedRanges(consumedInput)
    const mergedEmbedSpans = mergeSortedRanges(inlineEmbedSpans)
    const refLinks = scanReferenceMarkdownLinks(
      text,
      skipped,
      consumed,
      mergedEmbedSpans,
      refDefs,
      rangeContains,
      rangeOverlaps,
      syntaxBreaks,
    )
    for (const link of refLinks) found.push(link)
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
    if (status === 'archived' || status === 'template') continue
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
    if (!VALID_STATUSES.has(node.status)) errors.push(`${node.repo}/${node.path}: invalid kg.status "${node.status}"`)
    if (!VALID_KG_TYPES.has(node.kgType) && !allowedExtraKgTypes.has(node.kgType)) {
      errors.push(`${node.repo}/${node.path}: invalid kg.type "${node.kgType}"`)
    }
    for (const [type, targets] of Object.entries(node.relations ?? {})) {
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
