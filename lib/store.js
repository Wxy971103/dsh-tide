/**
 * The memory base: one git-tracked directory tree of markdown entries plus an
 * append-only audit log. Every mutation funnels through here so the audit
 * trail, the derived index, and the git history stay consistent.
 * @module dsh-memory/store
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

import { hostname } from 'node:os'

import { formatFrontmatter, parseFrontmatter } from './frontmatter.js'
import {
  fingerprint,
  findContradiction,
  findDuplicate,
  lengthViolations,
  scanSecrets,
} from './gates.js'
import { archivedPath, entryPath, KIND_DIRS, KINDS, KIND_PREFIXES } from './paths.js'
import {
  appendLine,
  charLength,
  ensureDir,
  errorMessage,
  nowIso,
  readJson,
  readTextOrUndefined,
  sha256,
  shortId,
  truncateChars,
  writeJson,
  writeTextAtomic,
} from './util.js'

const execFileAsync = promisify(execFile)

const HASH_SEPARATOR = String.fromCharCode(10)

/** Stable hash of everything a user can hand-edit in one entry. */
export function entryBodySha(entry) {
  return sha256([entry.title, entry.summary, entry.body ?? ''].join(HASH_SEPARATOR))
}

/** Frontmatter key order used for every entry file. */
const FIELD_ORDER = [
  'id',
  'kind',
  'title',
  'summary',
  'status',
  'confidence',
  'priority',
  'scope',
  'project',
  'tags',
  'created',
  'updated',
  'last_access',
  'uses',
  'fingerprint',
  'provenance',
  'supersedes',
  'superseded_by',
  'archived_from',
]

/** Defaults applied to a freshly written entry. */
function normalizeEntry(raw, path) {
  const kind = String(raw.kind ?? '')
  const tags = Array.isArray(raw.tags) ? raw.tags.map(String) : []
  const entry = {
    id: String(raw.id ?? ''),
    kind,
    title: String(raw.title ?? ''),
    summary: String(raw.summary ?? ''),
    status: String(raw.status ?? 'active'),
    confidence: String(raw.confidence ?? 'stated'),
    priority: raw.priority === undefined || raw.priority === null ? undefined : String(raw.priority),
    scope: String(raw.scope ?? 'global'),
    project: raw.project === undefined || raw.project === null ? undefined : String(raw.project),
    tags,
    created: String(raw.created ?? nowIso()),
    updated: String(raw.updated ?? raw.created ?? nowIso()),
    lastAccess: String(raw.last_access ?? raw.last_access === undefined ? (raw.last_access ?? raw.created ?? nowIso()) : raw.last_access),
    uses: Number.isFinite(raw.uses) ? Number(raw.uses) : 0,
    fingerprint: String(raw.fingerprint ?? ''),
    provenance: raw.provenance && typeof raw.provenance === 'object'
      ? {
          session: raw.provenance.session === undefined ? undefined : String(raw.provenance.session),
          turn: raw.provenance.turn === undefined ? undefined : Number(raw.provenance.turn),
          quote: raw.provenance.quote === undefined ? undefined : String(raw.provenance.quote),
          // main | sub — so a later reader can tell a delegated write from a
          // first-person one (acceptance A28).
          agent: raw.provenance.agent === undefined ? undefined : String(raw.provenance.agent),
        }
      : undefined,
    supersedes: raw.supersedes === undefined || raw.supersedes === null ? undefined : String(raw.supersedes),
    supersededBy: raw.superseded_by === undefined || raw.superseded_by === null ? undefined : String(raw.superseded_by),
    archivedFrom: raw.archived_from === undefined || raw.archived_from === null ? undefined : String(raw.archived_from),
    body: '',
    path,
    archived: false,
  }
  entry.lastAccess = String(raw.last_access ?? raw.created ?? nowIso())
  return entry
}

/** Serialize one entry to markdown. */
function serializeEntry(entry) {
  const data = {
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    summary: entry.summary,
    status: entry.status,
    confidence: entry.confidence,
    priority: entry.priority,
    scope: entry.scope,
    project: entry.project,
    tags: entry.tags,
    created: entry.created,
    updated: entry.updated,
    last_access: entry.lastAccess,
    uses: entry.uses,
    fingerprint: entry.fingerprint,
    provenance: entry.provenance,
    supersedes: entry.supersedes,
    superseded_by: entry.supersededBy,
    archived_from: entry.archivedFrom,
  }
  const ordered = {}
  for (const key of FIELD_ORDER) if (data[key] !== undefined) ordered[key] = data[key]
  return formatFrontmatter(ordered, entry.body)
}

/** A tiny serialized git helper; absent git degrades to file-only mode. */
class GitCli {
  constructor(root, logger) {
    this.root = root
    this.logger = logger
    this.available = false
    this.queue = Promise.resolve()
    this.pendingMessage = undefined
    this.timer = undefined
  }

  /** Probe for `git` and initialize the repository when needed. */
  async init() {
    try {
      await execFileAsync('git', ['--version'])
      this.available = true
    } catch {
      this.available = false
      this.logger?.warn?.('git 不可用，记忆库以纯文件模式运行')
      return
    }
    if (!existsSync(join(this.root, '.git'))) {
      try {
        await this.run(['init', '-q'])
        await this.run(['config', 'user.name', 'DSH Memory'])
        await this.run(['config', 'user.email', `memory@${hostname()}`])
      } catch (error) {
        this.logger?.warn?.(`git init 失败：${errorMessage(error)}`)
      }
    }
  }

  /** Run one git command inside the repository. */
  run(args) {
    return execFileAsync('git', ['-C', this.root, ...args], { windowsHide: true })
  }

  /** Queue a commit, coalescing bursts into one commit. */
  schedule(message, delayMs = 400) {
    if (!this.available) return
    this.pendingMessage = this.pendingMessage ?? message
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const text = this.pendingMessage ?? message
      this.pendingMessage = undefined
      this.queue = this.queue.then(() => this.commitNow(text)).catch((error) => {
        this.logger?.warn?.(`git commit 失败：${errorMessage(error)}`)
      })
    }, delayMs)
    this.timer.unref?.()
  }

  /** Commit everything currently staged in the working tree. */
  async commitNow(message) {
    if (!this.available) return
    await this.run(['add', '-A'])
    const { stdout } = await this.run(['status', '--porcelain'])
    if (stdout.trim() === '') return
    await this.run(['commit', '-q', '-m', message])
  }

  /** Flush any scheduled commit immediately. */
  async flush() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
      const text = this.pendingMessage
      this.pendingMessage = undefined
      if (text !== undefined) {
        this.queue = this.queue.then(() => this.commitNow(text)).catch(() => {})
      }
    }
    await this.queue
  }
}

/** The memory base. */
/** Portrait limits: the two documents injected on every turn. */
export const PORTRAIT_LIMITS = { identity: 350, user: 900 }

export class MemoryStore {
  /**
   * @param {object} options - construction options.
   * @param {Record<string, string>} options.paths - resolved layout.
   * @param {Record<string, unknown>} options.config - resolved plugin config.
   * @param {string} options.host - host id used in audit event identities.
   * @param {{ warn?: (message: string) => void, info?: (message: string) => void }} [options.logger]
   */
  constructor({ paths, config, host, logger }) {
    this.paths = paths
    this.config = config
    this.host = host
    this.logger = logger
    this.entries = new Map()
    this.auditSeq = 0
    this.dirty = new Set()
    this.warnings = []
    this.git = new GitCli(paths.root, logger)
    this.indexDirty = false
  }

  /** Create the tree, initialize git, and load every entry. */
  async init() {
    const { root, archive, conflicts, assets, auditDir } = this.paths
    ensureDir(root)
    for (const dir of Object.values(KIND_DIRS)) ensureDir(join(root, dir))
    ensureDir(archive)
    ensureDir(conflicts)
    ensureDir(assets)
    ensureDir(auditDir)
    this.ensureSingleton(this.paths.identity)
    this.ensureSingleton(this.paths.user)
    if (this.config.git !== false) await this.git.init()
    this.auditSeq = this.readAuditSeq()
    this.load()
    this.loadedStamp = this.diskStamp()
    this.loadedFileStamp = this.fileStamp()
    return this
  }

  /** Create an empty singleton document when missing. */
  ensureSingleton(path) {
    if (existsSync(path)) return
    writeTextAtomic(path, '')
  }

  /** Highest audit sequence currently on disk. */
  readAuditSeq() {
    const text = readTextOrUndefined(this.paths.audit)
    if (text === undefined) return 0
    let max = 0
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const event = JSON.parse(line)
        if (Number.isFinite(event.seq)) max = Math.max(max, Number(event.seq))
      } catch {
        /* an unreadable line keeps its bytes; the seq counter skips it */
      }
    }
    return max
  }

  /** Rescan every entry file on disk into memory. */
  load() {
    this.entries.clear()
    for (const kind of KINDS) {
      const dir = join(this.paths.root, KIND_DIRS[kind])
      if (!existsSync(dir)) continue
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.md')) continue
        const path = join(dir, name)
        this.readEntryFile(path, kind)
      }
    }
    if (existsSync(this.paths.archive)) {
      for (const name of readdirSync(this.paths.archive)) {
        if (!name.endsWith('.md')) continue
        const path = join(this.paths.archive, name)
        const entry = this.readEntryFile(path, undefined)
        if (entry) entry.archived = true
      }
    }
    return this
  }

  /**
   * A cheap fingerprint of the audit log. Every mutation appends there, so a
   * changed size or mtime means another process (the CLI, a second window, an
   * outside editor) touched the base and this copy is stale.
   */
  diskStamp() {
    try {
      const stat = statSync(this.paths.audit)
      return `${stat.size}:${stat.mtimeMs}`
    } catch {
      return ''
    }
  }

  /**
   * A fingerprint of the entry directories. The audit log does not change when
   * someone drops a broken file straight into rules/, and that is exactly the
   * case where the page must report what it skipped.
   */
  fileStamp() {
    const parts = []
    for (const dir of new Set(Object.values(KIND_DIRS))) {
      try {
        const stat = statSync(join(this.paths.root, dir))
        parts.push(`${dir}:${stat.mtimeMs}`)
      } catch {
        parts.push(`${dir}:`)
      }
    }
    try {
      parts.push(`archive:${statSync(this.paths.archive).mtimeMs}`)
    } catch {
      parts.push('archive:')
    }
    return parts.join('|')
  }

  /**
   * Rescan when the base changed underneath this process, and report whether it
   * did. Pending use counters are flushed first so a reload cannot drop them.
   */
  refresh() {
    const stamp = this.diskStamp()
    const files = this.fileStamp()
    if (this.loadedStamp === undefined) {
      this.loadedStamp = stamp
      this.loadedFileStamp = files
      return false
    }
    if (stamp === this.loadedStamp && files === this.loadedFileStamp) return false
    this.flush()
    this.warnings.length = 0
    this.entries.clear()
    this.load()
    this.auditSeq = this.readAuditSeq()
    this.loadedStamp = this.diskStamp()
    this.loadedFileStamp = this.fileStamp()
    return true
  }

  /** Load one entry file into the map. */
  readEntryFile(path, kindHint) {
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      this.warnings.push({ path, message: errorMessage(error) })
      return undefined
    }
    const { data, body, hasFrontmatter } = parseFrontmatter(text)
    if (!hasFrontmatter || data.id === undefined) {
      this.warnings.push({ path, message: '缺少 frontmatter，已跳过' })
      return undefined
    }
    const entry = normalizeEntry({ ...data, kind: data.kind ?? kindHint }, path)
    entry.body = body.replace(/\s+$/u, '')
    if (!this.entries.has(entry.id)) this.entries.set(entry.id, entry)
    return entry
  }

  /** Every loaded entry. */
  list({ kind, includeArchived = false, status } = {}) {
    const result = []
    for (const entry of this.entries.values()) {
      if (kind !== undefined && entry.kind !== kind) continue
      if (!includeArchived && (entry.archived || entry.status === 'archived')) continue
      if (status !== undefined && entry.status !== status) continue
      result.push(entry)
    }
    return result
  }

  /** All audit events, oldest first; a torn trailing line is ignored. */
  readAudit() {
    const text = readTextOrUndefined(this.paths.audit)
    if (text === undefined) return []
    const events = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        events.push(JSON.parse(line))
      } catch {
        /* an interrupted append must not make the whole log unreadable */
      }
    }
    return events
  }

  /** Absolute path a new entry of this kind would get. */
  pathOf(kind, id) {
    return entryPath(this.paths, kind, id)
  }

  /** One entry by id. */
  get(id) {
    return this.entries.get(String(id ?? ''))
  }

  /** Read a singleton document (`identity` or `user`). */
  readSingleton(name) {
    const path = name === 'user' ? this.paths.user : this.paths.identity
    // The trailing newline is a file convention, not part of the document.
    return (readTextOrUndefined(path) ?? '').replace(/\s+$/u, '')
  }

  /**
   * Replace one portrait document (`identity` = 我是谁, `user` = 用户).
   * Portraits are injected on every turn, so they stay small and are gated the
   * same way an entry is: no secrets, hard length limits, audit trail.
   * @returns {{ok: true, name: string, chars: number, limit: number} | {ok: false, code: string, reason: string}}
   */
  writePortrait(name, text) {
    const limit = this.portraitLimit(name)
    if (limit === undefined) {
      return { ok: false, code: 'BAD_TARGET', reason: `只能写 ${Object.keys(PORTRAIT_LIMITS).join(' 或 ')}，收到 ${String(name)}` }
    }
    const clean = String(text ?? '').trim()
    const chars = charLength(clean)
    if (chars > limit) {
      return {
        ok: false,
        code: 'TOO_LONG',
        reason: `${name} 最多 ${limit} 字，当前 ${chars} 字。只留长期有效的画像，细节写成 fact 或 preference。`,
      }
    }
    const secret = scanSecrets(clean)
    if (secret) {
      return { ok: false, code: 'SECRET', reason: `内容看起来包含密钥（${secret.name}），已拒绝写入。` }
    }
    this.writeSingleton(name, clean)
    return { ok: true, name, chars, limit }
  }

  /** Configured cap for one portrait, falling back to the built-in default. */
  portraitLimit(name) {
    const fallback = PORTRAIT_LIMITS[name]
    if (fallback === undefined) return undefined
    const configured = name === 'user' ? this.config?.portraitUser : this.config?.portraitIdentity
    const number = Number(configured)
    if (!Number.isFinite(number) || number <= 0) return fallback
    return Math.max(60, Math.min(2000, Math.round(number)))
  }

  /** Replace a singleton document. */
  writeSingleton(name, text) {
    const path = name === 'user' ? this.paths.user : this.paths.identity
    writeTextAtomic(path, `${String(text ?? '').trim()}\n`)
    this.audit({
      type: 'write',
      id: name,
      kind: 'singleton',
      data: { chars: charLength(String(text ?? '')) },
    })
    this.git.schedule(`mem(singleton): ${name}`)
  }

  /** Append one audit event. */
  audit(event) {
    const seq = ++this.auditSeq
    const record = {
      eventId: `${this.host}-${seq}`,
      seq,
      at: new Date().toISOString(),
      host: this.host,
      ...event,
    }
    appendLine(this.paths.audit, JSON.stringify(record))
    // Our own append is not a foreign change: re-stamp so the next read does
    // not rescan the base we just wrote.
    this.loadedStamp = this.diskStamp()
    this.loadedFileStamp = this.fileStamp()
    return record
  }

  /**
   * Write a new entry after the admission gates.
   * @param {object} request - entry fields.
   * @returns {{ ok: boolean, code?: string, reason?: string, entry?: object, warnings?: string[], duplicate?: object, conflict?: object }}
   */
  write(request) {
    const kind = String(request.kind ?? '')
    if (!KINDS.includes(kind)) {
      return { ok: false, code: 'BAD_KIND', reason: `未知 kind：${kind}（可用：${KINDS.join(' / ')}）` }
    }
    const title = String(request.title ?? '').trim()
    const summary = String(request.summary ?? '').trim()
    const body = String(request.body ?? '').trim()
    if (title === '' || summary === '') {
      return { ok: false, code: 'EMPTY', reason: 'title 与 summary 都不能为空' }
    }
    const secret = scanSecrets(`${title}\n${summary}\n${body}`)
    if (secret) {
      return { ok: false, code: 'SECRET', reason: `内容疑似包含密钥（${secret.name}），已拒绝写入。请移除敏感信息后重试。` }
    }
    const priority = kind === 'rule' ? String(request.priority ?? 'P1') : undefined
    if (kind === 'rule' && !['P0', 'P1', 'P2'].includes(priority)) {
      return { ok: false, code: 'BAD_PRIORITY', reason: `rule 的 priority 只能是 P0/P1/P2（收到 ${priority}）` }
    }
    const problems = lengthViolations({ kind, priority, title, summary, body })
    if (problems.length > 0) return { ok: false, code: 'TOO_LONG', reason: problems.join('；') }

    // P0 is a hard promise: those rules always ride along in full. Refuse to break
    // it rather than silently squeezing an older P0 out of the block (design §3.6).
    if (kind === 'rule' && priority === 'P0') {
      const activeP0 = this.list({ kind: 'rule' })
        .filter(entry => entry.status === 'active' && entry.priority === 'P0' && !entry.archived)
      const used = activeP0.reduce((sum, entry) => sum + charLength(entry.summary), 0)
      const P0_BUDGET = 300
      if (used + charLength(summary) > P0_BUDGET) {
        return {
          ok: false,
          code: 'P0_BUDGET',
          reason: `P0 规则已占 ${used}/${P0_BUDGET} 字，再加这一条会超出。`
            + '先合并相近的 P0（memory_supersede），或把它降为 P1（重新写入时 priority: "P1"）；旧 P0 不会被挤掉。',
        }
      }
    }

    const sameKind = this.list({ kind })
    const duplicate = findDuplicate(sameKind, { kind, title, summary })
    if (duplicate?.level === 'reject') {
      return {
        ok: false,
        code: 'DUPLICATE',
        reason: `与已有条目 ${duplicate.entry.id} 几乎相同（相似度 ${duplicate.score}）：「${duplicate.entry.summary}」。如需更新请用 memory_supersede。`,
        duplicate: duplicate.entry.id,
      }
    }
    const conflict = findContradiction(sameKind, { kind, title, summary })
    if (conflict) {
      return {
        ok: false,
        code: 'CONFLICT',
        reason: `与现有条目 ${conflict.id}「${conflict.summary}」语义相反，已转成冲突待人工裁决（conflicts/${conflict.id}.md）。`,
        conflict: conflict.id,
        pending: this.openConflict({ kind, title, summary, body, against: conflict }),
      }
    }

    const warnings = duplicate ? [`已存在相似条目 ${duplicate.entry.id}（相似度 ${duplicate.score}），本条已写入，请确认是否需要合并。`] : []
    const now = nowIso()
    const entry = {
      id: shortId(KIND_PREFIXES[kind], title),
      kind,
      title,
      summary,
      // Rules always wait for a human. Everything else is in force right away
      // unless the caller says the fact is only inferred — an inferred decision
      // still rides along, marked "(待确认)" (design §3.3).
      status: kind === 'rule'
        ? 'candidate'
        : (String(request.confidence ?? 'stated') === 'inferred' ? 'candidate' : 'active'),
      confidence: String(request.confidence ?? 'stated'),
      priority,
      scope: String(request.scope ?? 'global'),
      project: request.project === undefined ? undefined : String(request.project),
      tags: Array.isArray(request.tags) ? request.tags.map(String).filter(Boolean).slice(0, 12) : [],
      created: now,
      updated: now,
      lastAccess: now,
      uses: 0,
      fingerprint: fingerprint(title, summary),
      provenance: request.provenance,
      supersedes: request.supersedes === undefined ? undefined : String(request.supersedes),
      supersededBy: undefined,
      body,
      archived: false,
    }
    entry.path = entryPath(this.paths, kind, entry.id)
    this.persist(entry)
    this.audit({
      type: 'write',
      id: entry.id,
      kind,
      status: entry.status,
      session: entry.provenance?.session,
      turn: entry.provenance?.turn,
      data: {
        title: entry.title,
        summary: entry.summary,
        priority: entry.priority,
        scope: entry.scope,
        // Lets `doctor` notice a hand edit: the file no longer matches the write
        // that produced it (acceptance A31).
        bodySha: entryBodySha(entry),
      },
    })
    if (kind === 'rule') {
      this.audit({ type: 'write', id: entry.id, kind, data: { note: 'rule 以候选写入，需人工确认后注入' } })
    }
    this.git.schedule(this.commitMessage(entry))
    this.markIndexDirty()
    return { ok: true, entry, warnings }
  }

  /** Persist one entry to disk and into the in-memory map. */
  persist(entry) {
    entry.updated = entry.updated ?? nowIso()
    writeTextAtomic(entry.path, serializeEntry(entry))
    this.entries.set(entry.id, entry)
  }

  /** Commit subject for one entry, in the documented mem(<kind>) shape. */
  commitMessage(entry, verb) {
    const subject = `mem(${entry.kind}): ${verb === undefined ? '' : verb + ' '}${entry.title}`
    const trailer = [
      entry.provenance?.session === undefined ? '' : `session:${entry.provenance.session}`,
      entry.provenance?.turn === undefined ? '' : `turn:${entry.provenance.turn}`,
      entry.confidence === undefined ? '' : `confidence:${entry.confidence}`,
    ].filter(Boolean).join(' ')
    return trailer === '' ? subject : `${subject}\n\n${trailer}`
  }

  /** Open a conflict record and return its path. */
  openConflict(candidate) {
    const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
    const name = `${candidate.against?.id ?? 'unknown'}@${this.host}-${stamp}.md`
    const path = join(this.paths.conflicts, name)
    const text = [
      `# 冲突待裁决：${candidate.title}`,
      '',
      `- 候选：${candidate.summary}`,
      `- 现有：${candidate.against?.id} ${candidate.against?.summary ?? ''}`,
      `- 发现于：${nowIso()}`,
      '',
      '## 候选正文',
      '',
      candidate.body === '' ? '_（无正文）_' : candidate.body,
      '',
    ].join('\n')
    writeTextAtomic(path, text)
    this.audit({
      type: 'conflict_open',
      id: candidate.against?.id,
      kind: candidate.kind,
      data: { file: basename(path), candidate: candidate.summary },
    })
    this.git.schedule('memory: open conflict')
    return path
  }

  /**
   * Adopt the incoming copy of an entry after a human resolved a conflict.
   * The id stays the same: it is the same memory, only its body was wrong here.
   */
  applyRemote(id, patch = {}) {
    const entry = this.get(id)
    if (!entry) return { ok: false, code: 'NOT_FOUND', reason: `没有条目 ${id}` }
    if (typeof patch.body === 'string') entry.body = patch.body
    if (typeof patch.summary === 'string' && patch.summary !== '') entry.summary = patch.summary
    entry.updated = nowIso()
    this.persist(entry)
    this.audit({ type: 'conflict_resolve', id, kind: entry.kind, data: { action: 'adopt' } })
    this.git.schedule(this.commitMessage(entry, '采用远端'))
    this.markIndexDirty()
    return { ok: true, entry }
  }

  /** Confirm a candidate rule (or decision) into the injectable set. */
  confirm(id, options = {}) {
    const entry = this.get(id)
    if (!entry) return { ok: false, code: 'NOT_FOUND', reason: `没有条目 ${id}` }
    if (entry.status !== 'candidate') {
      return { ok: false, code: 'NOT_CANDIDATE', reason: `条目 ${id} 状态是 ${entry.status}，不需要确认` }
    }
    entry.status = 'active'
    if (options.priority && entry.kind === 'rule') {
      if (!['P0', 'P1', 'P2'].includes(options.priority)) {
        return { ok: false, code: 'BAD_PRIORITY', reason: 'priority 只能是 P0/P1/P2' }
      }
      entry.priority = options.priority
    }
    entry.updated = nowIso()
    this.persist(entry)
    this.audit({ type: 'confirm', id: entry.id, kind: entry.kind, data: { priority: entry.priority } })
    this.git.schedule(this.commitMessage(entry, '确认'))
    this.markIndexDirty()
    return { ok: true, entry }
  }

  /** Replace an entry with an updated one. */
  supersede(id, patch = {}) {
    const old = this.get(id)
    if (!old) return { ok: false, code: 'NOT_FOUND', reason: `没有条目 ${id}` }
    if (old.status === 'superseded') {
      return { ok: false, code: 'ALREADY', reason: `条目 ${id} 已被 ${old.supersededBy} 取代` }
    }
    const summary = String(patch.summary ?? old.summary).trim()
    const body = String(patch.body ?? old.body).trim()
    const title = String(patch.title ?? old.title).trim()
    const secret = scanSecrets(`${summary}\n${body}`)
    if (secret) return { ok: false, code: 'SECRET', reason: `内容疑似包含密钥（${secret.name}），已拒绝。` }
    const problems = lengthViolations({ kind: old.kind, priority: old.priority, title, summary, body })
    if (problems.length > 0) return { ok: false, code: 'TOO_LONG', reason: problems.join('；') }

    const now = nowIso()
    const entry = {
      ...old,
      id: shortId(KIND_PREFIXES[old.kind], title),
      title,
      summary,
      body,
      status: old.kind === 'rule' ? 'candidate' : 'active',
      created: now,
      updated: now,
      lastAccess: now,
      uses: 0,
      fingerprint: fingerprint(title, summary),
      supersedes: old.id,
      supersededBy: undefined,
      archived: false,
    }
    entry.path = entryPath(this.paths, entry.kind, entry.id)
    old.status = 'superseded'
    old.supersededBy = entry.id
    old.updated = now
    this.persist(old)
    this.persist(entry)
    this.audit({
      type: 'supersede',
      id: entry.id,
      kind: entry.kind,
      data: { supersedes: old.id, reason: String(patch.reason ?? '') },
    })
    this.git.schedule(this.commitMessage(entry, '替代'))
    this.markIndexDirty()
    return { ok: true, entry, previous: old }
  }

  /** Archive (reversible) or hard-delete (tombstoned) one entry. */
  forget(id, mode = 'archive') {
    const entry = this.get(id)
    if (!entry) return { ok: false, code: 'NOT_FOUND', reason: `没有条目 ${id}` }
    const now = nowIso()
    if (mode === 'hard') {
      try {
        unlinkSync(entry.path)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') return { ok: false, code: 'IO', reason: errorMessage(error) }
      }
      this.entries.delete(entry.id)
      this.audit({ type: 'hard_delete', id: entry.id, kind: entry.kind, data: { title: entry.title } })
      this.git.schedule(this.commitMessage(entry, '硬删除'))
      this.markIndexDirty()
      return { ok: true, entry, mode }
    }
    // Remember what it was, otherwise 恢复 silently demotes a confirmed rule
    // back to 待确认 and the button looks like it did nothing.
    entry.archivedFrom = entry.status === 'archived' ? entry.archivedFrom : entry.status
    entry.status = 'archived'
    entry.updated = now
    entry.archived = true
    const target = archivedPath(this.paths, entry.kind, entry.id)
    entry.path = target
    this.persist(entry)
    // Remove the live copy so the entry is not counted twice.
    const live = entryPath(this.paths, entry.kind, entry.id)
    if (live !== target) {
      try {
        unlinkSync(live)
      } catch {
        /* already gone */
      }
    }
    this.audit({ type: 'archive', id: entry.id, kind: entry.kind })
    this.git.schedule(this.commitMessage(entry, '归档'))
    this.markIndexDirty()
    return { ok: true, entry, mode: 'archive' }
  }

  /** Restore an archived entry to the live tree. */
  restore(id) {
    const entry = this.get(id)
    if (!entry) return { ok: false, code: 'NOT_FOUND', reason: `没有条目 ${id}` }
    if (!entry.archived && entry.status !== 'archived') {
      return { ok: false, code: 'NOT_ARCHIVED', reason: `条目 ${id} 未被归档` }
    }
    entry.archived = false
    const previous = entry.archivedFrom
    entry.status = previous !== undefined && previous !== 'archived'
      ? previous
      : (entry.kind === 'rule' ? 'candidate' : 'active')
    delete entry.archivedFrom
    entry.updated = nowIso()
    entry.path = entryPath(this.paths, entry.kind, entry.id)
    this.persist(entry)
    try {
      unlinkSync(archivedPath(this.paths, entry.kind, entry.id))
    } catch {
      /* already gone */
    }
    this.audit({ type: 'restore', id: entry.id, kind: entry.kind })
    this.git.schedule(this.commitMessage(entry, '恢复'))
    this.markIndexDirty()
    return { ok: true, entry }
  }

  /** Record one injection use of an entry (persisted on flush). */
  touch(ids) {
    const now = nowIso()
    for (const id of ids) {
      const entry = this.get(id)
      if (!entry) continue
      entry.uses += 1
      entry.lastAccess = now
      this.dirty.add(id)
    }
  }

  /** Persist use counters accumulated since the last flush. */
  flush() {
    if (this.dirty.size === 0) return
    for (const id of this.dirty) {
      const entry = this.get(id)
      if (entry) this.persist(entry)
    }
    this.dirty.clear()
    this.git.schedule('memory: touch')
  }

  /** Mark the derived index stale. */
  markIndexDirty() {
    this.indexDirty = true
  }

  /** Rebuild `index.md` from the current entries. */
  rebuildIndex() {
    const lines = ['# 记忆索引', '', `生成于 ${nowIso()}`, '']
    for (const kind of KINDS) {
      const entries = this.list({ kind })
      lines.push(`## ${kind}（${entries.length}）`, '')
      if (entries.length === 0) {
        lines.push('_（空）_', '')
        continue
      }
      for (const entry of entries) {
        const mark = entry.status === 'candidate' ? '（待确认）' : ''
        const priority = entry.priority ? ` ${entry.priority}` : ''
        lines.push(`- \`${entry.id}\`${priority} ${truncateChars(entry.summary, 60)}${mark}`)
      }
      lines.push('')
    }
    writeTextAtomic(this.paths.index, `${lines.join('\n').trimEnd()}\n`)
    this.indexDirty = false
  }

  /** Machine-readable snapshot for tools and the settings page. */
  status() {
    // Counts describe memories that are still in play: archived and superseded
    // entries are history and would otherwise inflate every number the user sees.
    const counts = {}
    for (const kind of KINDS) counts[kind] = this.list({ kind }).filter(entry => entry.status !== 'superseded').length
    const superseded = this.list().filter(entry => entry.status === 'superseded').length
    const candidates = this.list({ status: 'candidate' })
    return {
      root: this.paths.root,
      host: this.host,
      git: this.git.available,
      counts,
      superseded,
      candidates: candidates.map(entry => ({ id: entry.id, kind: entry.kind, summary: entry.summary, priority: entry.priority })),
      archived: this.list({ includeArchived: true }).filter(entry => entry.archived).length,
      auditSeq: this.auditSeq,
      warnings: this.warnings.slice(0, 20),
      identityChars: charLength(this.readSingleton('identity')),
      userChars: charLength(this.readSingleton('user')),
      conflicts: countFiles(this.paths.conflicts),
      // Always an object: a missing file must not leave an `undefined` in a tool
      // result, which the runtime rejects as "not lossless JSON".
      syncState: readJson(this.paths.syncState, {}),
    }
  }

  /** Record the last successful sync (used by import/export). */
  writeSyncState(state) {
    writeJson(this.paths.syncState, state)
  }

  /** Current sync state (import/export bookkeeping and per-host merge bases). */
  readSyncState() {
    return readJson(this.paths.syncState, {})
  }

  /** Merge a patch into the sync state and persist it. */
  updateSyncState(patch) {
    const next = { ...this.readSyncState(), ...patch }
    this.writeSyncState(next)
    return next
  }

  /** Flush pending work: counters, index, and the git commit. */
  async shutdown() {
    this.flush()
    if (this.indexDirty) this.rebuildIndex()
    await this.git.flush()
  }

  /** Delete one file, tolerating a missing target. */
  static removeQuietly(path) {
    try {
      if (existsSync(path)) rmSync(path, { force: true })
    } catch {
      /* best effort */
    }
  }
}

/** Count markdown files in a directory. */
function countFiles(dir) {
  try {
    return readdirSync(dir).filter(name => name.endsWith('.md')).length
  } catch {
    return 0
  }
}

export { serializeEntry, normalizeEntry }
