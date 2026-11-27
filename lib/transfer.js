/**
 * Portable memory packages: export one host's memory base into a verified
 * tarball, and import such a tarball back with a plan, a backup, and conflict
 * files instead of silent overwrites.
 * @module dsh-memory/transfer
 */

import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'

import { parseFrontmatter } from './frontmatter.js'
import { KIND_DIRS, KINDS } from './paths.js'
import { normalizeEntry, serializeEntry } from './store.js'
import {
  ensureDir,
  errorMessage,
  nowIso,
  parseIso,
  readJson,
  sha256,
  writeJson,
  writeTextAtomic,
} from './util.js'

const execFileAsync = promisify(execFile)

export const LIMITS = Object.freeze({ entries: 5000, fileBytes: 1024 * 1024, packageBytes: 200 * 1024 * 1024 })
const PACKAGE_README = `# DSH memory package

This archive is a portable slice of one host's long-term memory.

- \`manifest.json\` — generator, counts, and a sha256 for every file in \`memory/\`.
- \`entries.json\` — one row per exported entry (id, kind, status, sha, timestamps).
- \`base.json\` — the exporting host's view, used as the merge base on import.
- \`derivedFrom\` — which host and sync point the base came from.
- \`audit.jsonl\` — audit events that belong to the exported entries only.
- \`memory/\` — the markdown tree exactly as it is on disk (no \`.git\`).

Import never overwrites silently: unchanged files fast-forward, both-sides-changed
entries land in \`conflicts/\` for a human call, and \`identity.md\` / \`user.md\` are
never merged automatically.
`

/** Recursively list files under a directory, relative to it. */
function walk(dir, base = dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const info = statSync(path)
    if (info.isDirectory()) {
      if (name === '.git') continue
      out.push(...walk(path, base))
    } else {
      out.push(relative(base, path))
    }
  }
  return out
}

/** Copy one file, creating parents. */
function copyInto(from, to) {
  ensureDir(dirname(to))
  copyFileSync(from, to)
}

/** Current `HHMMSS`-style stamp used for backup and conflict names. */
function stamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/gu, '-')
}

/**
 * Export a verified package.
 * @param {{ store: any, paths: any, config: any, host: string, target: string,
 *   includeLocal?: boolean, logger?: any }} options
 * @returns {Promise<{ ok: boolean, path?: string, entries?: number, bytes?: number, text: string }>}
 */
export async function exportMemory({ store, paths, config, host, target, includeLocal = false, logger }) {
  const selected = []
  const skippedLocal = []
  for (const entry of store.entries.values()) {
    if (entry.archived) continue
    if (!includeLocal && entry.scope === 'local') {
      skippedLocal.push(entry.id)
      continue
    }
    selected.push(entry)
  }
  if (selected.length > LIMITS.entries) {
    return { ok: false, text: `条目过多（${selected.length} > ${LIMITS.entries}），请先归档。` }
  }

  const stage = join(paths.home, `.export-${process.pid}-${Date.now()}`)
  rmSync(stage, { recursive: true, force: true })
  ensureDir(join(stage, 'memory'))

  const files = []
  const record = (relPath) => {
    const source = join(paths.root, relPath)
    if (!existsSync(source)) return
    const bytes = statSync(source).size
    if (bytes > LIMITS.fileBytes) throw new Error(`${relPath} 超过单文件上限 1MB`)
    const text = readFileSync(source)
    files.push({ path: relPath, sha256: sha256(text.toString('utf8')), bytes })
    copyInto(source, join(stage, 'memory', relPath))
  }

  try {
    for (const name of ['identity.md', 'user.md']) record(name)
    for (const entry of selected) {
      const relPath = relative(paths.root, entry.path)
      record(relPath)
    }
  } catch (error) {
    rmSync(stage, { recursive: true, force: true })
    return { ok: false, text: `导出失败：${errorMessage(error)}` }
  }

  const entries = selected.map(entry => ({
    id: entry.id,
    kind: entry.kind,
    status: entry.status,
    scope: entry.scope,
    priority: entry.priority,
    title: entry.title,
    summary: entry.summary,
    path: relative(paths.root, entry.path),
    sha: sha256(serializeEntry(entry)),
    created: entry.created,
    updated: entry.updated,
  }))

  const base = {
    v: 1,
    host,
    at: nowIso(),
    entries: Object.fromEntries(entries.map(entry => [entry.id, { sha: entry.sha, updated: entry.updated }])),
    singletons: {
      identity: sha256(store.readSingleton('identity')),
      user: sha256(store.readSingleton('user')),
    },
  }

  const includedIds = new Set(selected.map(entry => entry.id))
  const auditLines = store
    .readAudit()
    .filter(event => event.id !== undefined && includedIds.has(event.id))
    .map(event => JSON.stringify(event))

  const manifest = {
    v: 1,
    kind: 'memory-export',
    host,
    createdAt: nowIso(),
    generator: { name: 'dsh-memory', version: store.pluginVersion ?? '1.0.0' },
    counts: { entries: entries.length, files: files.length },
    skippedLocal: skippedLocal.length,
    files,
    totals: {
      entries: entries.length,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    },
  }

  writeJson(join(stage, 'manifest.json'), manifest)
  writeJson(join(stage, 'entries.json'), entries)
  writeJson(join(stage, 'base.json'), base)
  writeJson(join(stage, 'derivedFrom'), { host: base.host, at: base.at, syncState: readJson(paths.syncState, undefined) })
  writeTextAtomic(join(stage, 'audit.jsonl'), auditLines.length > 0 ? `${auditLines.join('\n')}\n` : '')
  writeTextAtomic(join(stage, 'README.md'), PACKAGE_README)
  ensureDir(join(stage, 'plugin'))
  writeJson(join(stage, 'plugin', 'package.json'), { name: 'dsh-memory', version: store.pluginVersion ?? '1.0.0' })

  ensureDir(dirname(target))
  try {
    await execFileAsync('tar', ['-czf', target, '-C', stage, '.'])
  } catch (error) {
    rmSync(stage, { recursive: true, force: true })
    return { ok: false, text: `打包失败：${errorMessage(error)}` }
  }
  rmSync(stage, { recursive: true, force: true })

  const size = statSync(target).size
  if (size > LIMITS.packageBytes) {
    return { ok: false, text: `包过大（${size} 字节 > 200MB），请拆分。` }
  }

  store.writeSyncState({
    lastExportAt: nowIso(),
    lastExportHost: host,
    lastExportPath: target,
    exportedEntries: entries.length,
  })
  store.audit({ type: 'export', data: { path: target, entries: entries.length, skippedLocal: skippedLocal.length } })
  logger?.info?.(`导出 ${entries.length} 条到 ${target}`)
  return {
    ok: true,
    path: target,
    entries: entries.length,
    bytes: size,
    text: `已导出 ${entries.length} 条记忆到 ${target}（${(size / 1024).toFixed(1)} KB${skippedLocal.length > 0 ? `，跳过本地作用域 ${skippedLocal.length} 条` : ''}）。`,
  }
}

/** Extract a package into a scratch directory and verify every checksum. */
function unpack(source, paths) {
  if (!existsSync(source)) throw new Error(`找不到包：${source}`)
  const size = statSync(source).size
  if (size > LIMITS.packageBytes) throw new Error('包超过 200MB 上限')
  const stage = join(paths.home, `.import-${process.pid}-${Date.now()}`)
  rmSync(stage, { recursive: true, force: true })
  ensureDir(stage)
  return execFileAsync('tar', ['-xzf', source, '-C', stage]).then(() => {
    const manifest = readJson(join(stage, 'manifest.json'), undefined)
    if (manifest === undefined || manifest.kind !== 'memory-export') throw new Error('不是 dsh-memory 导出包（缺少 manifest.json）')
    if (!Array.isArray(manifest.files)) throw new Error('manifest.json 缺少 files 清单')
    if (Number(manifest.counts?.entries ?? 0) > LIMITS.entries) throw new Error('条目数超过 5000 上限')
    for (const file of manifest.files) {
      const path = join(stage, 'memory', file.path)
      if (!existsSync(path)) throw new Error(`包内缺少文件：${file.path}`)
      const bytes = statSync(path).size
      if (bytes > LIMITS.fileBytes) throw new Error(`${file.path} 超过单文件上限`)
      const actual = sha256(readFileSync(path, 'utf8'))
      if (actual !== file.sha256) throw new Error(`校验失败：${file.path} 的 sha256 与清单不符`)
    }
    return { stage, manifest }
  }).catch((error) => {
    rmSync(stage, { recursive: true, force: true })
    throw error
  })
}

/** Parse every entry inside an unpacked package. */
function readPackageEntries(stage) {
  const result = new Map()
  for (const kind of KINDS) {
    const dir = join(stage, 'memory', KIND_DIRS[kind])
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.md')) continue
      const path = join(dir, name)
      const text = readFileSync(path, 'utf8')
      const { data, body, hasFrontmatter } = parseFrontmatter(text)
      if (!hasFrontmatter || data.id === undefined) continue
      const entry = normalizeEntry({ ...data, kind: data.kind ?? kind }, path)
      entry.body = body.replace(/\s+$/u, '')
      result.set(entry.id, { entry, sha: sha256(text) })
    }
  }
  return result
}

/**
 * Work out what an import would do, without touching the base.
 * @returns {Promise<{ ok: boolean, plan?: any, text: string }>}
 */
/**
 * Ids this host hard-deleted and has not resurrected, mapped to the instant of
 * the delete. Import must treat these as tombstones: a package that still holds
 * the entry may not quietly bring it back (acceptance A12/A13).
 */
function tombstones(store) {
  const deleted = new Map()
  for (const event of store.readAudit()) {
    if (event.type === 'hard_delete' && typeof event.id === 'string') deleted.set(event.id, event.at)
    if (event.type === 'restore_hard' && typeof event.id === 'string') deleted.delete(event.id)
  }
  return deleted
}
export async function planImport({ store, paths, source }) {
  let unpacked
  try {
    unpacked = await unpack(source, paths)
  } catch (error) {
    return { ok: false, code: 'BAD_PACKAGE', text: `无法读取包：${errorMessage(error)}` }
  }
  const { stage, manifest } = unpacked
  // The merge base is the state both sides last agreed on: what this host recorded
  // the previous time it accepted a package from that host. `base.json` only says
  // where the sender stood, so using it directly would make every sender-side edit
  // look like "no change on the remote".
  const recorded = store.readSyncState().bases?.[manifest.host]
  const baseEntries = recorded?.entries ?? {}
  const remote = readPackageEntries(stage)
  const steps = []
  const deletedAt = tombstones(store)
  for (const [id, remoteEntry] of remote) {
    const local = store.get(id)
    const baseSha = baseEntries[id]
    if (local === undefined) {
      const removedAt = deletedAt.get(id)
      if (removedAt !== undefined) {
        const remoteTouched = (parseIso(remoteEntry.entry.updated ?? remoteEntry.entry.created) ?? 0)
          > (parseIso(removedAt) ?? 0)
        if (remoteTouched) {
          steps.push({
            id,
            action: 'conflict',
            kind: remoteEntry.entry.kind,
            summary: `删除冲突：本机已硬删，远端在删除后又改过（${remoteEntry.entry.summary}）`,
            reason: 'delete-conflict',
          })
          continue
        }
        // Deleted here, untouched there: the deletion wins. Never resurrect.
        steps.push({ id, action: 'keep-local', kind: remoteEntry.entry.kind, summary: '本机已硬删，保持删除', reason: 'tombstone' })
        continue
      }
      steps.push({ id, action: 'add', kind: remoteEntry.entry.kind, summary: remoteEntry.entry.summary })
      continue
    }
    const localSha = sha256(serializeEntry(local))
    if (localSha === remoteEntry.sha) {
      steps.push({ id, action: 'identical', kind: local.kind, summary: local.summary })
      continue
    }
    const localChanged = baseSha !== undefined && localSha !== baseSha
    const remoteChanged = baseSha !== undefined && remoteEntry.sha !== baseSha
    if (baseSha !== undefined && !localChanged && remoteChanged) {
      steps.push({ id, action: 'fast-forward', kind: local.kind, summary: remoteEntry.entry.summary })
      continue
    }
    if (baseSha !== undefined && localChanged && !remoteChanged) {
      steps.push({ id, action: 'keep-local', kind: local.kind, summary: local.summary })
      continue
    }
    steps.push({
      id,
      action: 'conflict',
      kind: local.kind,
      summary: `${local.summary} ↔ ${remoteEntry.entry.summary}`,
    })
  }

  const singletons = []
  for (const name of ['identity', 'user']) {
    const localText = store.readSingleton(name)
    const remotePath = join(stage, 'memory', `${name}.md`)
    if (!existsSync(remotePath)) continue
    const remoteText = readFileSync(remotePath, 'utf8')
    if (remoteText.trim() === localText.trim()) continue
    singletons.push({ name, action: localText.trim() === '' ? 'adopt' : 'conflict' })
  }

  rmSync(stage, { recursive: true, force: true })
  const counts = steps.reduce((accumulator, step) => {
    accumulator[step.action] = (accumulator[step.action] ?? 0) + 1
    return accumulator
  }, {})
  return {
    ok: true,
    plan: { steps, singletons, counts, host: manifest.host, createdAt: manifest.createdAt, entries: remote.size },
    text: `包来自 ${manifest.host}（${manifest.createdAt}），共 ${remote.size} 条：新增 ${counts.add ?? 0}、快进 ${counts['fast-forward'] ?? 0}、相同 ${counts.identical ?? 0}、保留本地 ${counts['keep-local'] ?? 0}、冲突 ${counts.conflict ?? 0}${singletons.length > 0 ? `；单例需处理 ${singletons.length} 个` : ''}。`,
  }
}

/** Copy the memory tree into a timestamped backup and prune old ones. */
export function backupMemory({ paths, config, reason = 'import' }) {
  const target = join(paths.backups, stamp())
  ensureDir(target)
  for (const relPath of walk(paths.root)) {
    copyInto(join(paths.root, relPath), join(target, relPath))
  }
  writeJson(join(target, 'backup.json'), { at: nowIso(), reason, entries: walk(paths.root).length })
  const kept = readdirSync(paths.backups).filter(name => !name.startsWith('.')).sort()
  const limit = Number(config.backupCount ?? 10)
  for (const name of kept.slice(0, Math.max(0, kept.length - limit))) {
    rmSync(join(paths.backups, name), { recursive: true, force: true })
  }
  return target
}

/** Import a package: backup, apply steps, write conflict files. */
export async function importMemory({ store, paths, config, host, source, dryRun = false, includeLocal = false, mode = 'merge', logger }) {
  const planned = await planImport({ store, paths, source })
  if (!planned.ok) return planned
  const { steps, singletons } = planned.plan
  const interesting = steps.filter(step => step.action !== 'identical')
  if (interesting.length === 0 && singletons.length === 0) {
    return { ok: true, applied: 0, text: `没有需要变更的条目（${planned.text}）` }
  }
  if (dryRun) return { ok: true, dryRun: true, plan: planned.plan, text: `预演：${planned.text}` }

  const backupPath = backupMemory({ paths, config, reason: 'import' })

  let unpacked
  try {
    unpacked = await unpack(source, paths)
  } catch (error) {
    return { ok: false, code: 'BAD_PACKAGE', text: `读取包失败：${errorMessage(error)}` }
  }
  const { stage } = unpacked
  const remote = readPackageEntries(stage)
  const conflicts = []
  let applied = 0
  try {
    for (const step of steps) {
      if (step.action === 'identical' || step.action === 'keep-local') continue
      const payload = remote.get(step.id)
      if (payload === undefined) continue
      if (!includeLocal && payload.entry.scope === 'local') continue
      if (step.action === 'conflict' && mode !== 'replace') {
        const name = `${step.id}@${host}-${stamp()}`
        const path = join(paths.conflicts, `${name}.md`)
        writeTextAtomic(path, [
          `# 导入冲突：${payload.entry.title}`,
          '',
          `- 本地：${store.get(step.id)?.summary ?? '（已不存在）'}`,
          `- 远端（${planned.plan.host}）：${payload.entry.summary}`,
          `- 发现于：${nowIso()}`,
          '',
          '## 远端正文',
          '',
          payload.entry.body === '' ? '_（无正文）_' : payload.entry.body,
          '',
        ].join('\n'))
        store.audit({ type: 'conflict_open', id: step.id, kind: payload.entry.kind, data: { path, during: 'import' } })
        conflicts.push(step.id)
        continue
      }
      const entry = { ...payload.entry, path: store.pathOf(payload.entry.kind, payload.entry.id) }
      entry.updated = nowIso()
      store.persist(entry)
      store.audit({ type: 'import', id: entry.id, kind: entry.kind, status: entry.status, data: { action: step.action === 'conflict' ? 'replace' : step.action, from: planned.plan.host } })
      applied += 1
    }

    for (const item of singletons) {
      const remoteText = readFileSync(join(stage, 'memory', `${item.name}.md`), 'utf8')
      if (item.action === 'adopt') {
        store.writeSingleton(item.name, remoteText.trim())
        store.audit({ type: 'import', id: item.name, data: { action: 'adopt-singleton', from: planned.plan.host } })
        applied += 1
      } else {
        const path = join(paths.conflicts, `${item.name}@${host}-${stamp()}.md`)
        writeTextAtomic(path, [
          `# 导入冲突：${item.name}（单例，永不自动合并）`,
          '',
          '## 远端正文',
          '',
          remoteText.trim() === '' ? '_（空）_' : remoteText.trim(),
          '',
        ].join('\n'))
        store.audit({ type: 'conflict_open', id: item.name, data: { path, during: 'import' } })
        conflicts.push(item.name)
      }
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }

  store.markIndexDirty()
  store.rebuildIndex()
  // Record what we now share with that host, so the next import has a real base.
  const syncState = store.readSyncState()
  const hostBases = { ...(syncState.bases ?? {}) }
  const agreed = { ...(hostBases[planned.plan.host]?.entries ?? {}) }
  for (const step of steps) {
    const payload = remote.get(step.id)
    if (payload === undefined) continue
    if (step.action === 'add' || step.action === 'fast-forward' || (step.action === 'conflict' && mode === 'replace')) agreed[step.id] = payload.sha
  }
  hostBases[planned.plan.host] = { at: nowIso(), entries: agreed }
  store.updateSyncState({ bases: hostBases })

  store.updateSyncState({
    lastImportAt: nowIso(),
    lastImportHost: planned.plan.host,
    lastImportSource: source,
    lastBackup: backupPath,
    applied,
    conflicts: conflicts.length,
  })
  store.audit({ type: 'import', data: { applied, conflicts: conflicts.length, source, host } })
  logger?.info?.(`导入 ${applied} 条，冲突 ${conflicts.length} 个`)
  return {
    ok: true,
    applied,
    conflicts,
    backup: backupPath,
    text: `已导入 ${applied} 项（含 ${singletons.length} 个单例），冲突 ${conflicts.length} 个（见 conflicts/），导入前备份在 ${basename(backupPath)}。`,
  }
}

/** Restore the memory tree from a backup directory. */
export async function restoreBackup({ store, paths, name }) {
  const dir = join(paths.backups, name)
  if (!existsSync(dir)) return { ok: false, text: `找不到备份：${name}` }
  backupMemory({ paths, config: { backupCount: 10 }, reason: 'pre-restore' })
  // Restore is a mirror, not a merge: files created after the backup must go, or the
  // memory would quietly keep entries the backup never had.
  const keep = new Set(walk(dir))
  for (const relPath of walk(paths.root)) {
    if (relPath.startsWith('.git') || relPath.startsWith('.audit')) continue
    if (relPath === 'index.md' || relPath === 'log.md') continue
    if (!keep.has(relPath)) rmSync(join(paths.root, relPath), { force: true })
  }
  for (const relPath of walk(dir)) {
    if (relPath === 'backup.json') continue
    copyInto(join(dir, relPath), join(paths.root, relPath))
  }
  store.entries.clear()
  store.load()
  store.warnings.length = 0
  store.rebuildIndex()
  store.audit({ type: 'rollback', data: { backup: name } })
  return { ok: true, text: `已从备份 ${name} 恢复。` }
}

/** List available backups, newest last. */
export function listBackups(paths) {
  if (!existsSync(paths.backups)) return []
  return readdirSync(paths.backups)
    .filter(name => !name.startsWith('.'))
    .sort()
    .map((name) => {
      const info = readJson(join(paths.backups, name, 'backup.json'), undefined)
      return { name, at: info?.at, reason: info?.reason }
    })
}
