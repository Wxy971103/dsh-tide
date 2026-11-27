/**
 * Export/import round trip: verification, fast-forward, both-sides-changed
 * conflicts, singleton handling, tamper rejection, and backup/restore.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { MemoryStore } from '../lib/store.js'
import { exportFlat } from '../lib/flat.js'
import { resolveConfig } from '../lib/index.js'
import { resolvePaths } from '../lib/paths.js'
import { backupMemory, exportMemory, importMemory, listBackups, planImport, restoreBackup } from '../lib/transfer.js'

const dirs = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

async function openHome(name, host = 'host-a') {
  const dir = mkdtempSync(join(tmpdir(), `dsh-memory-${name}-`))
  dirs.push(dir)
  const config = resolveConfig({ root: join(dir, 'memory'), git: false, agentsFile: 'off', agentsMdDebounceMs: 0 })
  const paths = resolvePaths(config, { DSH_HOME: dir })
  const store = await new MemoryStore({ paths, config, host }).init()
  return { dir, config, paths, store }
}

test('a package round-trips and verifies its checksums', async () => {
  const source = await openHome('src')
  source.store.writeSingleton('identity', '我是 YG 的协作者。')
  const entry = source.store.write({ kind: 'fact', title: '部署机规格', summary: '4C8G Debian 12' }).entry
  const target = join(source.dir, 'pkg.tar.gz')
  const exported = await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target })
  assert.equal(exported.ok, true)
  assert.equal(exported.entries, 1)

  const destination = await openHome('dst', 'host-b')
  const planned = await planImport({ store: destination.store, paths: destination.paths, source: target })
  assert.equal(planned.ok, true)
  assert.equal(planned.plan.counts.add, 1)
  // Only identity differs: an empty singleton on both sides needs no adoption.
  assert.deepEqual(planned.plan.singletons.map(item => [item.name, item.action]), [['identity', 'adopt']])

  const imported = await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: target })
  assert.equal(imported.ok, true)
  assert.equal(imported.conflicts.length, 0)
  const restored = destination.store.get(entry.id)
  assert.equal(restored.summary, '4C8G Debian 12')
  assert.equal(destination.store.readSingleton('identity'), '我是 YG 的协作者。')
  assert.ok(listBackups(destination.paths).length >= 1)
})

test('a second import of the same package is a no-op', async () => {
  const source = await openHome('idem-src')
  source.store.write({ kind: 'fact', title: '一条事实', summary: '只写一次' })
  const target = join(source.dir, 'pkg.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target })
  const destination = await openHome('idem-dst', 'host-b')
  await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: target })
  const again = await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: target })
  assert.equal(again.ok, true)
  assert.equal(again.applied ?? 0, 0)
})

test('an entry changed on both sides lands in conflicts instead of overwriting', async () => {
  const source = await openHome('conflict-src')
  const entry = source.store.write({ kind: 'decision', title: '用 pnpm', summary: '选 pnpm 不选 npm' }).entry
  const first = join(source.dir, 'base.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target: first })

  const destination = await openHome('conflict-dst', 'host-b')
  await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: first })

  // Both hosts edit the same entry after the shared base.
  const localEntry = destination.store.get(entry.id)
  destination.store.persist({ ...localEntry, summary: '本地改成 npm' })
  const remoteEntry = source.store.get(entry.id)
  source.store.persist({ ...remoteEntry, summary: '远端改成 bun' })
  const second = join(source.dir, 'next.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target: second })

  const planned = await planImport({ store: destination.store, paths: destination.paths, source: second })
  assert.equal(planned.plan.counts.conflict, 1)
  const imported = await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: second })
  assert.deepEqual(imported.conflicts, [entry.id])
  assert.equal(destination.store.get(entry.id).summary, '本地改成 npm')
  const conflictFiles = readdirSync(destination.paths.conflicts)
  assert.equal(conflictFiles.length, 1)
  assert.match(readFileSync(join(destination.paths.conflicts, conflictFiles[0]), 'utf8'), /远端改成 bun/u)
})

test('a tampered package is rejected before touching the base', async () => {
  const source = await openHome('tamper-src')
  source.store.write({ kind: 'fact', title: '原始事实', summary: '内容未被改动' })
  const target = join(source.dir, 'pkg.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target })

  const destination = await openHome('tamper-dst', 'host-b')
  const before = destination.store.list().length
  // Rewrite the archive with a mutated entry body but the original manifest.
  const stage = join(source.dir, 'stage')
  const { execFileSync } = await import('node:child_process')
  execFileSync('mkdir', ['-p', stage])
  execFileSync('tar', ['-xzf', target, '-C', stage])
  const factsDir = join(stage, 'memory', 'facts')
  const name = readdirSync(factsDir)[0]
  writeFileSync(join(factsDir, name), readFileSync(join(factsDir, name), 'utf8').replace('内容未被改动', '被篡改'))
  const tampered = join(source.dir, 'tampered.tar.gz')
  execFileSync('tar', ['-czf', tampered, '-C', stage, '.'])

  const planned = await planImport({ store: destination.store, paths: destination.paths, source: tampered })
  assert.equal(planned.ok, false)
  assert.equal(planned.code, 'BAD_PACKAGE')
  assert.match(planned.text, /校验失败/u)
  assert.equal(destination.store.list().length, before)
})

test('identity is never merged automatically; the conflict is written down', async () => {
  const source = await openHome('single-src')
  source.store.writeSingleton('identity', '我是远端的身份。')
  const target = join(source.dir, 'pkg.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target })

  const destination = await openHome('single-dst', 'host-b')
  destination.store.writeSingleton('identity', '我是本地的身份。')
  const imported = await importMemory({ store: destination.store, paths: destination.paths, config: destination.config, host: 'host-b', source: target })
  assert.ok(imported.conflicts.includes('identity'))
  assert.equal(destination.store.readSingleton('identity'), '我是本地的身份。')
  const names = readdirSync(destination.paths.conflicts)
  assert.ok(names.some(name => name.startsWith('identity@')))
})

test('backups are pruned and restore brings the previous state back', async () => {
  const home = await openHome('backup', 'host-c')
  home.store.write({ kind: 'fact', title: '第一条', summary: '会保留' })
  const backup = backupMemory({ paths: home.paths, config: { backupCount: 2 }, reason: 'test' })
  home.store.write({ kind: 'fact', title: '第二条', summary: '会消失' })
  home.store.rebuildIndex()

  const restored = await restoreBackup({ store: home.store, paths: home.paths, name: backup.split('/').pop() })
  assert.equal(restored.ok, true)
  const titles = home.store.list().map(entry => entry.title)
  assert.ok(titles.includes('第一条'))
  assert.ok(!titles.includes('第二条'))
})

test('a flat export is one readable file with every entry', async () => {
  const home = await openHome('flat')
  home.store.writeSingleton('identity', '我是 YG 的协作者。')
  home.store.write({ kind: 'rule', title: '不加免责声明', summary: '不加免责声明', priority: 'P1' })
  home.store.write({ kind: 'fact', title: '部署机规格', summary: '4C8G Debian 12', body: '系统盘 40G。' })

  const flat = exportFlat({ store: home.store, paths: home.paths, host: 'host-a' })
  const text = readFileSync(flat.path, 'utf8')
  assert.equal(flat.entries, 2)
  assert.match(text, /^<!-- dsh-memory flat export host=host-a/u)
  assert.match(text, /## 我是谁/u)
  // Any model can read it: title, summary and body all appear as plain markdown.
  assert.match(text, /### 不加免责声明/u)
  assert.match(text, /4C8G Debian 12/u)
  assert.match(text, /系统盘 40G/u)
  assert.equal(readdirSync(home.dir).some(name => name === 'pkg.tar.gz'), false)
})

test('a package cannot resurrect a hard-deleted entry, and flags a delete conflict', async () => {
  const source = await openHome('tomb-src', 'host-a')
  const kept = source.store.write({ kind: 'fact', title: '保留的条目', summary: '这条谁都没删' }).entry
  const deleted = source.store.write({ kind: 'fact', title: '会被删的条目', summary: '本机硬删了它' }).entry
  const packagePath = join(source.dir, 'pkg.tar.gz')
  await exportMemory({ store: source.store, paths: source.paths, config: source.config, host: 'host-a', target: packagePath })

  // The receiving host imports once (agreement), then hard-deletes one entry.
  const destination = await openHome('tomb-dst', 'host-b')
  const plan = await planImport({ store: destination.store, paths: destination.paths, source: packagePath })
  assert.equal(plan.ok, true)
  await importMemory({
    store: destination.store, paths: destination.paths, config: destination.config,
    host: 'host-b', source: packagePath, includeLocal: true,
  })
  assert.ok(destination.store.get(kept.id))
  destination.store.forget(deleted.id, 'hard')
  assert.equal(destination.store.get(deleted.id), undefined)

  // Same package again: the untouched entry stays deleted (A12), no resurrection.
  const again = await importMemory({
    store: destination.store, paths: destination.paths, config: destination.config,
    host: 'host-b', source: packagePath, includeLocal: true,
  })
  assert.equal(destination.store.get(deleted.id), undefined)
  assert.equal(again.applied, 0)
  assert.match(again.text, /已导入 0 项|没有需要变更/u)

  // Now the sender edits that entry *after* the delete: that is a delete conflict,
  // not a resurrection (A13).
  const late = new Date(Date.now() + 60_000).toISOString()
  const editedStore = source.store
  const local = editedStore.get(deleted.id)
  local.summary = '远端在删除之后又改过它'
  local.updated = late
  editedStore.persist(local)
  const secondPackage = join(source.dir, 'pkg2.tar.gz')
  await exportMemory({ store: editedStore, paths: source.paths, config: source.config, host: 'host-a', target: secondPackage })
  const replanned = await planImport({ store: destination.store, paths: destination.paths, source: secondPackage })
  const step = replanned.plan.steps.find(item => item.id === deleted.id)
  assert.equal(step.action, 'conflict')
  assert.equal(step.reason, 'delete-conflict')
  assert.match(step.summary, /删除冲突/u)
})

test('two libraries that each wrote something end up with both', async () => {
  const left = await openHome('merge-left', 'host-a')
  const right = await openHome('merge-right', 'host-b')
  left.store.write({ kind: 'fact', title: '左边的条目', summary: '只有 A 机知道的事' })
  right.store.write({ kind: 'fact', title: '右边的条目', summary: '只有 B 机知道的事' })
  const packagePath = join(left.dir, 'left.tar.gz')
  await exportMemory({ store: left.store, paths: left.paths, config: left.config, host: 'host-a', target: packagePath })

  const result = await importMemory({
    store: right.store, paths: right.paths, config: right.config, host: 'host-b', source: packagePath,
  })
  assert.equal(result.ok, true)
  const titles = [...right.store.entries.values()].map(entry => entry.title).sort()
  assert.deepEqual(titles, ['右边的条目', '左边的条目'])
  assert.equal(right.store.status().conflicts, 0)
})
