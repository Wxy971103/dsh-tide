/**
 * The HTTP surface behind the settings page.
 *
 * The page can only reach the Host through the same origin it was served from,
 * so every read and every action goes through this one prefix route. Route
 * handlers own the whole response; the JSON shapes here are the page's only
 * contract with the Host.
 * @module dsh-memory/api
 */

import { BUDGETS } from './render.js'
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { readJson, errorMessage, charLength, nowIso } from './util.js'
import {
  backupMemory, exportMemory, importMemory, listBackups, planImport, restoreBackup,
} from './transfer.js'
import { listConflictFiles } from './conflicts.js'
import { exportFlat } from './flat.js'

/** Where the page's requests land. */
const PREFIX = '/memory/api'

/** Largest request body the action endpoint accepts. */
const MAX_BODY = 1024 * 1024

/**
 * Register the memory API when this Host actually serves a browser.
 * @param {any} ctx - host context.
 * @param {object} deps - shared plugin state.
 * @param {object} deps.store - the memory store.
 * @param {object} deps.paths - resolved paths.
 * @param {object} deps.config - resolved config.
 * @param {string} deps.host - this machine's audit identity.
 * @param {object} deps.logger - `{ warn, info }`.
 * @param {() => Promise<unknown>} deps.ensureReady - idempotent initialization.
 * @returns {void}
 */
export function registerApi(ctx, deps) {
  ctx.inject(['webServer'], (scope) => {
    if (typeof scope?.webServer?.register !== 'function') return () => {}
    const dispose = scope.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      handler: (req, res) => {
        handle(req, res, deps).catch((error) => {
          deps.logger.warn(`记忆设置页接口失败：${errorMessage(error)}`)
          send(res, 500, { ok: false, error: errorMessage(error) })
        })
      },
    })
    return () => dispose()
  })
}

/**
 * Dispatch one request.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {object} deps - shared plugin state.
 * @returns {Promise<void>}
 */
async function handle(req, res, deps) {
  const url = new URL(req.url ?? '/', 'http://memory.invalid')
  const route = url.pathname.slice(PREFIX.length) || '/'
  if (req.method === 'POST' && route === '/action') {
    await deps.ensureReady()
    const body = await readBody(req)
    send(res, 200, await act(body, deps))
    return
  }
  if (req.method !== 'GET') {
    send(res, 405, { ok: false, error: '只支持 GET 与 POST' })
    return
  }
  await deps.ensureReady()
  switch (route) {
    case '/overview':
      send(res, 200, { ok: true, data: overview(deps) })
      return
    case '/entries':
      send(res, 200, { ok: true, data: entries(url, deps) })
      return
    case '/entry':
      send(res, 200, entry(url.searchParams.get('id'), deps))
      return
    case '/merges':
      send(res, 200, { ok: true, data: merges(deps) })
      return
    case '/deletions':
      send(res, 200, { ok: true, data: deletions(deps) })
      return
    case '/ledger':
      send(res, 200, { ok: true, data: ledger(url.searchParams.get('session'), deps) })
      return
    default:
      send(res, 404, { ok: false, error: `未知接口 ${route}` })
  }
}

/**
 * Run one action from the page.
 * @param {Record<string, unknown>} body - `{ action, ... }`.
 * @param {object} deps - shared plugin state.
 * @returns {Promise<Record<string, unknown>>} result envelope.
 */
async function act(body, deps) {
  const { store, paths, config, host } = deps
  await deps.ensureReady()
  const action = String(body?.action ?? '')
  const id = String(body?.id ?? '')
  const needsConfirm = ['hardDelete', 'import', 'restoreBackup', 'writeSingleton', 'conflictResolve']
  if (needsConfirm.includes(action) && body?.confirm !== true) {
    return { ok: false, error: '这个动作需要二次确认' }
  }
  try {
    switch (action) {
      case 'confirm': {
        const priority = body?.priority === undefined ? undefined : String(body.priority)
        const result = store.confirm(id, priority === undefined ? {} : { priority })
        if (result.ok === false) return { ok: false, error: result.reason }
        await store.flush()
        return { ok: true, data: { id, text: result.text ?? '已确认' } }
      }
      case 'archive': {
        const result = store.forget(id, 'archive')
        if (result.ok === false) return { ok: false, error: result.reason }
        await store.flush()
        return { ok: true, data: { id, text: result.text ?? '已归档' } }
      }
      case 'restore': {
        const result = store.restore(id)
        if (result.ok === false) return { ok: false, error: result.reason }
        await store.flush()
        return { ok: true, data: { id, text: result.text ?? '已恢复' } }
      }
      case 'hardDelete': {
        backupMemory({ paths, config, reason: 'hard-delete' })
        const result = store.forget(id, 'hard')
        if (result.ok === false) return { ok: false, error: result.reason }
        await store.flush()
        return { ok: true, data: { id, text: result.text ?? '已硬删' } }
      }
      case 'rebuildIndex': {
        store.rebuildIndex()
        return { ok: true, data: { text: '索引已重建' } }
      }
      case 'writeSingleton': {
        const name = String(body?.name ?? '')
        if (name !== 'identity' && name !== 'user') return { ok: false, error: '只能写 identity 或 user' }
        const text = String(body?.text ?? '')
        if (text.trim() === '') return { ok: false, error: '内容不能为空' }
        store.writeSingleton(name, text)
        await store.flush()
        return { ok: true, data: { name, chars: charLength(text.trim()) } }
      }
      case 'export': {
        if (body?.flat === true) {
          const flat = exportFlat({ store, paths, host, target: typeof body?.path === 'string' && body.path.trim() !== '' ? body.path.trim() : undefined })
          return { ok: true, data: { target: flat.path, count: flat.entries, bytes: flat.bytes, flat: true } }
        }
        const target = typeof body?.path === 'string' && body.path.trim() !== ''
          ? body.path.trim()
          : join(paths.home, `memory-export-${host}-${stamp()}.tar.gz`)
        const result = await exportMemory({
          store, paths, config, host, target,
          includeLocal: body?.includeLocal === true,
          logger: deps.logger,
        })
        if (result?.ok === false) return { ok: false, error: result.text ?? '导出失败' }
        return {
          ok: true,
          data: { target: result?.path ?? target, count: result?.entries ?? 0, bytes: result?.bytes ?? null },
        }
      }
      case 'importPlan': {
        const source = String(body?.source ?? '')
        if (source === '') return { ok: false, error: '需要导入包路径' }
        const planned = await planImport({ store, paths, source })
        if (planned.ok === false) {
          return { ok: false, error: { code: planned.code ?? 'BAD_PACKAGE', text: planned.text ?? '无法读取包' } }
        }
        return { ok: true, data: { plan: planned.plan, source } }
      }
      case 'import': {
        const source = String(body?.source ?? '')
        if (source === '') return { ok: false, error: '需要导入包路径' }
        const result = await importMemory({
          store, paths, config, host, source,
          mode: body?.mode === 'replace' ? 'replace' : 'merge',
          includeLocal: body?.includeLocal === true,
          logger: deps.logger,
        })
        if (result?.ok === false) return { ok: false, error: result.text ?? '导入失败' }
        reload(store)
        // A plan with nothing to change returns without counts; the page reads a
        // number for both fields either way.
        return {
          ok: true,
          data: {
            applied: result?.applied ?? 0,
            conflicts: typeof result?.conflicts === 'number' ? result.conflicts : 0,
            backup: result?.backup ?? null,
            text: result?.text ?? '',
          },
        }
      }
      case 'backup': {
        const created = backupMemory({ paths, config, reason: 'manual' })
        return { ok: true, data: { backup: created } }
      }
      case 'conflictResolve': {
        return resolveConflict(deps, body)
      }

      case 'restoreBackup': {
        const name = String(body?.name ?? '')
        if (name === '') return { ok: false, error: '需要备份名' }
        backupMemory({ paths, config, reason: 'pre-restore' })
        await restoreBackup({ store, paths, name })
        reload(store)
        return { ok: true, data: { name } }
      }
      default:
        return { ok: false, error: `未知动作 ${action}` }
    }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/** Re-read every entry after a file-level change. */
function reload(store) {
  store.entries.clear()
  store.warnings.length = 0
  store.load()
}

/**
 * The overview tab: what the library holds and what the next injection costs.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} overview payload.
 */
function overview(deps) {
  const { store, paths, config, host } = deps
  const status = store.status()
  const audit = store.readAudit()
  const identity = store.readSingleton('identity')
  const user = store.readSingleton('user')
  const last = lastInjection(deps)
  const candidates = store
    .list({ status: 'candidate' })
    .map(entry => ({ id: entry.id, kind: entry.kind, title: entry.title, created: entry.created }))
  return {
    root: paths.root,
    home: paths.home,
    host,
    counts: status.counts ?? {},
    total: store.list({ includeArchived: true }).length,
    active: store.list().filter(entry => entry.status === 'active' && entry.archived !== true).length,
    superseded: status.superseded ?? 0,
    archived: status.archived ?? 0,
    candidates,
    // Portrait caps are configurable, and the same number is both the file
    // limit and the section budget: what you write is what gets injected.
    identity: { chars: charLength(identity), limit: store.portraitLimit('identity'), budget: store.portraitLimit('identity'), text: identity },
    user: { chars: charLength(user), limit: store.portraitLimit('user'), budget: store.portraitLimit('user'), text: user },
    budget: {
      total: config.budget,
      used: last?.budget?.used ?? null,
      at: last?.at ?? null,
      session: last?.session ?? null,
      turn: last?.turn ?? null,
    },
    audit: { seq: audit.length, last: audit.at(-1) ?? null },
    git: { available: status.git === true },
    syncState: store.readSyncState() ?? null,
    agentsFile: config.agentsFile,
    deletions: countDeletions(audit),
    lastMerge: lastMergeEvent(audit),
    conflicts: listConflictFiles(paths).length,
    warnings: status.warnings ?? [],
    paths: {
      root: paths.root,
      index: paths.index,
      audit: paths.audit,
      runs: paths.runs,
      backups: paths.backups,
      conflicts: paths.conflicts,
    },
  }
}

/**
 * The entry list every tab filters.
 * @param {URL} url - request URL.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} list payload.
 */
function entries(url, deps) {
  const kind = url.searchParams.get('kind') ?? undefined
  const status = url.searchParams.get('status') ?? undefined
  const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
  const includeArchived = url.searchParams.get('includeArchived') === '1'
  const rows = deps.store
    .list({ kind: kind === '' ? undefined : kind, status: status === '' ? undefined : status, includeArchived })
    .filter((entry) => {
      if (query === '') return true
      return [entry.id, entry.title, entry.summary, ...(entry.tags ?? [])]
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    .map(entry => ({
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      summary: entry.summary,
      status: entry.status,
      priority: entry.priority ?? null,
      confidence: entry.confidence ?? null,
      scope: entry.scope ?? 'global',
      tags: entry.tags ?? [],
      created: entry.created ?? null,
      updated: entry.updated ?? null,
      uses: entry.uses ?? 0,
      supersededBy: entry.supersededBy ?? null,
      archived: entry.archived === true,
    }))
    .sort((a, b) => String(b.updated ?? b.created ?? '').localeCompare(String(a.updated ?? a.created ?? '')))
  return { rows, at: nowIso() }
}

/**
 * One entry with its body, provenance and audit trail.
 * @param {string|null} id - entry id.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} entry payload.
 */
function entry(id, deps) {
  const found = deps.store.get(String(id ?? ''))
  if (found === undefined) return { ok: false, error: `找不到条目 ${id}` }
  const events = deps.store
    .readAudit()
    .filter(event => event.id === found.id)
    .map(event => ({ at: event.at, type: event.type, host: event.host, session: event.session ?? null }))
  return {
    ok: true,
    data: {
      id: found.id,
      kind: found.kind,
      title: found.title,
      summary: found.summary,
      status: found.status,
      priority: found.priority ?? null,
      confidence: found.confidence ?? null,
      scope: found.scope ?? 'global',
      tags: found.tags ?? [],
      created: found.created ?? null,
      updated: found.updated ?? null,
      uses: found.uses ?? 0,
      lastAccess: found.lastAccess ?? null,
      provenance: found.provenance ?? null,
      supersedes: found.supersedes ?? null,
      supersededBy: found.supersededBy ?? null,
      path: found.path,
      body: found.body ?? '',
      events,
    },
  }
}

/**
 * The merge log: imports, exports, conflicts and backups in one timeline.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} merges payload.
 */
function merges(deps) {
  const { paths, store } = deps
  const audit = store.readAudit()
  const interesting = new Set(['import', 'export', 'conflict_open', 'conflict_resolve', 'rollback'])
  const events = audit
    .filter(event => interesting.has(event.type))
    // One import writes one audit event per entry plus a summary event at the
    // end: the per-entry rows would bury the timeline, the summary carries the
    // numbers. Keep the summary, drop the bookkeeping.
    .filter(event => event.type !== 'import' || event.data?.applied !== undefined)
    .map(event => ({
      at: event.at,
      type: event.type,
      id: event.id ?? null,
      host: event.host ?? null,
      detail: mergeDetail(event),
    }))
    .reverse()
    .slice(0, 200)
  return {
    events,
    conflicts: listConflictFiles(paths),
    backups: listBackups(paths).map(item => ({
      name: item.name ?? item,
      at: item.at ?? null,
      bytes: item.bytes ?? null,
    })),
    syncState: store.readSyncState() ?? null,
  }
}

/**
 * Hard deletes that have not been undone, derived from the audit log.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} deletions payload.
 */
function deletions(deps) {
  const audit = deps.store.readAudit()
  const tomb = new Map()
  for (const event of audit) {
    if (event.type === 'hard_delete' && event.id !== undefined) {
      tomb.set(String(event.id), {
        id: String(event.id),
        title: event.data?.title ?? null,
        kind: event.kind ?? null,
        at: event.at ?? null,
        host: event.host ?? null,
        undid: null,
      })
    } else if (event.type === 'restore_hard' && event.id !== undefined) {
      const existing = tomb.get(String(event.id))
      if (existing !== undefined) existing.undid = event.at ?? null
    }
  }
  const rows = [...tomb.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return { rows, at: nowIso() }
}

/**
 * Injection ledger: sessions by recency, and one session's turns on demand.
 * @param {string|null} session - session id, or null for the session list.
 * @param {object} deps - shared plugin state.
 * @returns {Record<string, unknown>} ledger payload.
 */
function ledger(session, deps) {
  const { paths } = deps
  if (session === null || session === '') {
    const rows = []
    for (const name of safeReadDir(paths.runs)) {
      const dir = join(paths.runs, name)
      let files = []
      try {
        files = readdirSync(dir).filter(file => file.endsWith('.json'))
      } catch {
        continue
      }
      const records = files
        .map(file => readJson(join(dir, file)))
        .filter(record => record !== undefined)
      const latest = records.at(-1)
      if (latest === undefined) continue
      rows.push({
        session: latest.session ?? name,
        turns: records.length,
        at: latest.at ?? null,
        used: latest.budget?.used ?? null,
        total: latest.budget?.total ?? null,
        entries: Array.isArray(latest.entries) ? latest.entries.length : 0,
        skipped: Array.isArray(latest.skipped) ? latest.skipped.length : 0,
      })
    }
    rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    return { sessions: rows.slice(0, 50) }
  }
  const dir = join(paths.runs, safeName(session))
  const records = safeReadDir(dir)
    .filter(file => file.endsWith('.json'))
    .map(file => readJson(join(dir, file)))
    .filter(record => record !== undefined)
  return {
    session,
    turns: records.map(record => ({
      turn: record.turn ?? null,
      at: record.at ?? null,
      used: record.budget?.used ?? null,
      total: record.budget?.total ?? null,
      blockSha: record.blockSha ?? null,
      channel: record.channel ?? null,
      entries: record.entries ?? [],
      skipped: record.skipped ?? [],
      // A failed injection writes error-<ts>.json next to the turns; it must
      // not read as an ordinary turn with an empty block.
      error: typeof record.error === 'string' && record.error !== '' ? record.error : null,
    })),
  }
}

/** Most recent ledger record anywhere, for the overview's budget line. */
function lastInjection(deps) {
  let best
  for (const name of safeReadDir(deps.paths.runs)) {
    const dir = join(deps.paths.runs, name)
    for (const file of safeReadDir(dir)) {
      if (!file.endsWith('.json')) continue
      const record = readJson(join(dir, file))
      if (record === undefined) continue
      if (best === undefined || String(record.at ?? '') > String(best.at ?? '')) best = record
    }
  }
  return best
}

/** How many hard deletes the audit still records. */
function countDeletions(audit) {
  const tomb = new Set()
  for (const event of audit) {
    if (event.type === 'hard_delete' && event.id !== undefined) tomb.add(String(event.id))
    else if (event.type === 'restore_hard' && event.id !== undefined) tomb.delete(String(event.id))
  }
  return tomb.size
}

/** The newest import, export or rollback, for the overview's one-line summary. */
function lastMergeEvent(audit) {
  for (let index = audit.length - 1; index >= 0; index -= 1) {
    const event = audit[index]
    if (event?.type === 'import' && event.data?.applied === undefined) continue
    if (['import', 'export', 'rollback'].includes(event?.type)) {
      return { type: event.type, at: event.at ?? null, detail: mergeDetail(event) }
    }
  }
  return null
}

/** One readable line for a merge-ish audit event. */
function mergeDetail(event) {
  const data = event.data ?? {}
  if (event.type === 'export') {
    const count = typeof data.entries === 'number' ? data.entries : null
    return [count === null ? null : `${count} 条`, data.path ?? null].filter(Boolean).join(' → ') || null
  }
  if (event.type === 'import') {
    const parts = []
    if (data.host !== undefined || data.source !== undefined) parts.push(`来自 ${data.host ?? data.source}`)
    if (typeof data.applied === 'number') parts.push(`${data.applied} 项`)
    if (typeof data.conflicts === 'number' && data.conflicts > 0) parts.push(`冲突 ${data.conflicts}`)
    return parts.length === 0 ? null : parts.join('，')
  }
  if (event.type === 'rollback') return data.backup === undefined ? null : `${data.backup}`
  if (event.type === 'conflict_open') return data.path ?? data.during ?? null
  return data.path ?? event.reason ?? null
}

/** Conflict files as the merge tab lists them. */
/** Sections a conflict file uses for the copy that did not win. */
const REMOTE_SECTIONS = new Set(['## 远端正文', '## 候选正文'])

/** The incoming body stored in a conflict file, or null when there is none. */
function conflictRemoteBody(text) {
  const lines = text.split('\n')
  const start = lines.findIndex(line => REMOTE_SECTIONS.has(line.trim()))
  if (start < 0) return null
  const body = []
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/u.test(line)) break
    body.push(line)
  }
  const trimmed = body.join('\n').trim()
  if (trimmed === '' || trimmed === '_（无正文）_' || trimmed === '_（空）_') return null
  return trimmed
}

/**
 * A human decided a conflict: keep the local copy, or adopt the incoming one.
 * The file moves to conflicts/resolved/ instead of vanishing, so the decision
 * stays reviewable.
 * @param {object} deps - shared plugin state.
 * @param {Record<string, unknown>} body - { file, choice }.
 * @returns {{ok: boolean, data?: object, error?: string}} action result.
 */
function resolveConflict(deps, body) {
  const { store, paths, host } = deps
  const file = body?.file
  if (typeof file !== 'string' || file === '' || file.includes('/') || file.includes('\\')) {
    return { ok: false, error: '需要一个冲突文件名' }
  }
  const path = join(paths.conflicts, file)
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { ok: false, error: `没有冲突文件 ${file}` }
  }
  const id = file.split('@')[0].replace(/\.md$/u, '')
  const choice = body?.choice === 'adopt' ? 'adopt' : 'keep'
  let message
  if (choice === 'adopt') {
    const remote = conflictRemoteBody(text)
    if (remote === null) return { ok: false, error: '这个冲突文件里没有可采用的正文' }
    if (id === 'identity' || id === 'user') {
      store.writeSingleton(id, remote)
      store.audit({ type: 'conflict_resolve', id, data: { file, choice, action: 'adopt-singleton', host } })
      message = `已采用导入的 ${id}.md`
    } else {
      const adopted = store.applyRemote(id, { body: remote })
      if (adopted.ok !== true) return { ok: false, error: adopted.reason ?? `本地没有条目 ${id}` }
      message = `已采用导入的正文（${id}）`
    }
  } else {
    store.audit({ type: 'conflict_resolve', id, data: { file, choice, action: 'keep-local', host } })
    message = `已保留本地版本（${id}）`
  }
  const resolved = join(paths.conflicts, 'resolved')
  mkdirSync(resolved, { recursive: true })
  try {
    renameSync(path, join(resolved, file))
  } catch {
    /* the decision is already recorded; a stuck file must not undo it */
  }
  store.git?.schedule?.('memory: resolve conflict')
  return { ok: true, data: { id, choice, text: message } }
}

/** A timestamp fragment safe for filenames. */
function stamp() {
  return nowIso().replace(/[-:]/gu, '').replace(/\..*$/u, '').replace('T', '-')
}

/** Directory owner names, tolerating a missing directory. */
function safeReadDir(dir) {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** A session id is used as one directory name, so keep it to that. */
function safeName(name) {
  return String(name).replace(/[^\w.-]+/gu, '_').slice(0, 120)
}

/**
 * Read a JSON request body.
 * @param {import('node:http').IncomingMessage} req - request.
 * @returns {Promise<Record<string, unknown>>} parsed body.
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        resolve(parsed !== null && typeof parsed === 'object' ? parsed : {})
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

/**
 * Write one JSON response.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {number} code - status code.
 * @param {unknown} payload - JSON-serializable body.
 */
function send(res, code, payload) {
  const text = JSON.stringify(payload)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}
