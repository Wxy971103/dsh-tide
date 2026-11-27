/**
 * The settings page's HTTP surface, driven over a real socket.
 *
 * The route handler gets plain `node:http` objects, so the test mounts the
 * registered route on an actual server and talks JSON to it — the same path
 * the browser takes.
 */

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { apply } from '../lib/index.js'

const cleanups = []
after(() => {
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup()
    } catch {
      /* ignore */
    }
  }
})

/** A host context that records the web route instead of serving it. */
function makeHost(routes) {
  const tools = new Map()
  const listeners = new Map()
  const ctx = {
    tools: { register: definition => tools.set(definition.name, definition) },
    commands: { register: () => () => {} },
    webServer: { register: route => { routes.push(route); return () => {} } },
    on: (event, handler) => {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => listeners.set(event, (listeners.get(event) ?? []).filter(entry => entry !== handler))
    },
    effect: factory => { factory(); return () => {} },
    inject: (_deps, callback) => { callback(ctx); return () => {} },
    get: () => undefined,
    logger: () => {},
  }
  return { ctx, tools, listeners }
}

/** Mount the plugin, then serve its route on an ephemeral port. */
async function mount() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-api-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  // The run ledger, backups and exports live under DSH_HOME, not under the root.
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, 'home')
  cleanups.push(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
  const routes = []
  const host = makeHost(routes)
  apply(host.ctx, { root: join(dir, 'memory'), git: false, agentsMdDebounceMs: 0, budget: 4000 })
  await host.tools.get('memory_status').execute({}, {})
  assert.equal(routes.length, 1, 'the plugin registers exactly one route')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/memory/api')
  const server = createServer((req, res) => routes[0].handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise(resolve => server.close(resolve)))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}/memory/api`
  return { ...host, dir, base }
}

/** One GET against the memory API. */
async function get(base, path) {
  const response = await fetch(`${base}${path}`)
  return response.json()
}

/** One POST action. */
async function post(base, body) {
  const response = await fetch(`${base}/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.json()
}

let mounted
before(async () => {
  mounted = await mount()
})

test('the overview reports counts, budget and the singleton sizes', async () => {
  const { tools, base } = mounted
  await tools.get('memory_write').execute({
    kind: 'fact',
    title: 'deploys run on k8s',
    summary: 'deploys run on k8s',
    body: 'the cluster lives in eu-west',
    confidence: 'stated',
  }, {})
  const payload = await get(base, '/overview')
  assert.equal(payload.ok, true)
  assert.equal(payload.data.counts.fact, 1)
  assert.equal(payload.data.root.includes('dsh-memory-api-'), true)
  assert.equal(payload.data.budget.total, 4000)
  assert.equal(payload.data.budget.used, null, 'no injection has happened yet')
  assert.equal(typeof payload.data.identity.chars, 'number')
  assert.equal(payload.data.identity.limit, 350)
  assert.equal(payload.data.user.limit, 900)
  assert.equal(Array.isArray(payload.data.candidates), true)
})

test('pending rules are listed, confirmed from the page, and then active', async () => {
  const { tools, base } = mounted
  await tools.get('memory_write').execute({
    kind: 'rule',
    title: 'never add a disclaimer',
    summary: 'never add a disclaimer',
    body: 'no disclaimers in answers',
    priority: 'P1',
  }, {})
  const pending = await get(base, '/entries?status=candidate')
  assert.equal(pending.ok, true)
  assert.equal(pending.data.rows.length, 1)
  const id = pending.data.rows[0].id
  assert.equal(pending.data.rows[0].kind, 'rule')
  assert.equal(pending.data.rows[0].priority, 'P1')

  const confirmed = await post(base, { action: 'confirm', id, priority: 'P0' })
  assert.equal(confirmed.ok, true)

  const active = await get(base, '/entries?status=active&kind=rule')
  assert.equal(active.data.rows.length, 1)
  assert.equal(active.data.rows[0].priority, 'P0')
})

test('one entry comes back with its body, provenance and audit trail', async () => {
  const { tools, base } = mounted
  const written = await tools.get('memory_write').execute({
    kind: 'lesson',
    title: 'queue drains stall under load',
    summary: 'queue drains stall under load',
    body: 'the consumer reconnected on every poll',
  }, {})
  const payload = await get(base, `/entry?id=${encodeURIComponent(written.id)}`)
  assert.equal(payload.ok, true)
  assert.equal(payload.data.body, 'the consumer reconnected on every poll')
  assert.equal(Array.isArray(payload.data.events), true)
  assert.equal(payload.data.events.some(event => event.type === 'write'), true)
  assert.equal((await get(base, '/entry?id=nope-1')).ok, false)
})

test('a destructive action needs the second confirmation, and leaves a tombstone', async () => {
  const { tools, base } = mounted
  const written = await tools.get('memory_write').execute({
    kind: 'fact',
    title: 'staging is on port 8080',
    summary: 'staging is on port 8080',
    body: 'staging serves on 8080',
  }, {})

  const refused = await post(base, { action: 'hardDelete', id: written.id })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /二次确认/u)

  const done = await post(base, { action: 'hardDelete', id: written.id, confirm: true })
  assert.equal(done.ok, true)

  const tombstones = await get(base, '/deletions')
  assert.equal(tombstones.ok, true)
  assert.equal(tombstones.data.rows.some(row => row.id === written.id), true)
  assert.equal(tombstones.data.rows.find(row => row.id === written.id).undid, null)
  assert.equal((await get(base, `/entry?id=${encodeURIComponent(written.id)}`)).ok, false)
})

test('the ledger lists sessions, then that session’s turns', async () => {
  const { base, listeners } = mounted
  const agent = {
    session: { id: 'session-api-test', meta: { id: 'session-api-test', cwd: '/tmp/project' } },
    status: 'idle',
    inject: () => {},
  }
  for (const handler of listeners.get('agent/created') ?? []) {
    await handler({ agent, source: 'startup' })
  }
  const sessions = await get(base, '/ledger')
  assert.equal(sessions.ok, true)
  const row = sessions.data.sessions.find(item => item.session === 'session-api-test')
  assert.notEqual(row, undefined, 'the injection is recorded')
  assert.equal(row.turns, 1)
  assert.equal(typeof row.used, 'number')

  const detail = await get(base, '/ledger?session=session-api-test')
  assert.equal(detail.ok, true)
  assert.equal(detail.data.turns.length, 1)
  assert.equal(detail.data.turns[0].turn, 1)
  assert.equal(detail.data.turns[0].channel, 'agent.inject')
  assert.equal(detail.data.turns[0].blockSha.length, 64)

  const budget = await get(base, '/overview')
  assert.equal(typeof budget.data.budget.used, 'number', 'the overview reads the same ledger')
})

test('merges lists backups and conflict files', async () => {
  const { base, dir } = mounted
  const backedUp = await post(base, { action: 'backup' })
  assert.equal(backedUp.ok, true)
  const payload = await get(base, '/merges')
  assert.equal(payload.ok, true)
  assert.equal(payload.data.backups.length >= 1, true)
  assert.equal(Array.isArray(payload.data.events), true)
})

test('unknown routes and actions are refused rather than guessed', async () => {
  const { base } = mounted
  assert.equal((await get(base, '/nope')).ok, false)
  const unknown = await post(base, { action: 'explode' })
  assert.equal(unknown.ok, false)
  assert.match(unknown.error, /未知动作/u)
})

test('the singleton can be rewritten from the page', async () => {
  const { base } = mounted
  const unconfirmed = await post(base, { action: 'writeSingleton', name: 'identity', text: 'I am a memory keeper.' })
  assert.equal(unconfirmed.ok, false, 'replacing a singleton needs the second confirmation')
  const written = await post(base, { action: 'writeSingleton', name: 'identity', text: 'I am a memory keeper.', confirm: true })
  assert.equal(written.ok, true)
  assert.equal(written.data.chars, 21)
  const overview = await get(base, '/overview')
  assert.equal(overview.data.identity.text, 'I am a memory keeper.')
  const refused = await post(base, { action: 'writeSingleton', name: 'password', text: 'x', confirm: true })
  assert.equal(refused.ok, false)
})

test('a write from another process shows up on the next read', async () => {
  const { base, tools } = mounted
  const before = await get(base, '/overview')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const config = { host: 'other', git: false }
  const paths = resolvePaths({ root: before.data.root }, config)
  const other = new MemoryStore({ paths, config, host: 'other', logger: () => {} })
  await other.init()
  other.write({
    kind: 'fact',
    title: 'written by the cli',
    summary: 'written by the cli',
    body: 'a second process wrote this',
    confidence: 'observed',
    provenance: { session: 'cli', turn: 1 },
  })
  await other.flush()
  await other.shutdown()

  const after = await get(base, '/overview')
  assert.equal(after.data.counts.fact, before.data.counts.fact + 1, 'the page sees the outside write')
  const rows = await get(base, '/entries?status=active&kind=fact')
  assert.equal(rows.data.rows.some(row => row.title === 'written by the cli'), true)
})

test('the overview states git honestly and counts only what is in force', async () => {
  const { tools, base } = mounted
  const written = await tools.get('memory_write').execute({
    kind: 'rule',
    title: 'answer in the user language',
    summary: 'answer in the user language',
    body: 'mirror the language of the request',
    priority: 'P2',
  }, {})
  const before = await get(base, '/overview')
  assert.equal(typeof before.data.git.available, 'boolean', 'the page branches on availability, not on a boolean')
  assert.equal(before.data.git.available, false, 'this base runs without git')
  assert.equal(before.data.candidates.some(item => item.id === written.id), true,
    'a rule waits for confirmation before it counts')

  const confirmed = await post(base, { action: 'confirm', id: written.id, priority: 'P2' })
  assert.equal(confirmed.ok, true, 'the page can confirm a pending rule')
  const after = await get(base, '/overview')
  assert.equal(after.data.active, before.data.active + 1, 'confirming adds exactly one entry in force')
  assert.equal(after.data.candidates.some(item => item.id === written.id), false)
  const detail = await get(base, `/entry?id=${encodeURIComponent(written.id)}`)
  assert.equal(detail.data.status, 'active')
  assert.equal(detail.data.priority, 'P2')

  await post(base, { action: 'archive', id: written.id })
  const archived = await get(base, '/overview')
  assert.equal(archived.data.active, after.data.active - 1, 'an archived entry stops counting as in force')
  assert.equal(archived.data.archived, after.data.archived + 1)
})

test('a hard delete is listed with the title it had and the machine that did it', async () => {
  const { tools, base } = mounted
  await tools.get('memory_write').execute({
    kind: 'lesson',
    title: 'measure before optimizing',
    summary: 'measure before optimizing',
    body: 'profile first',
    confidence: 'observed',
  }, {})
  const rows = await get(base, '/entries?kind=lesson')
  const found = rows.data.rows.find(row => row.title === 'measure before optimizing')
  assert.notEqual(found, undefined, 'the entry is listed under its own title')
  const id = found.id
  const refused = await post(base, { action: 'hardDelete', id })
  assert.equal(refused.ok, false, 'a hard delete without the second confirmation is refused')
  const done = await post(base, { action: 'hardDelete', id, confirm: true })
  assert.equal(done.ok, true)

  const deletions = await get(base, '/deletions')
  const row = deletions.data.rows.find(item => item.id === id)
  assert.notEqual(row, undefined)
  assert.equal(row.title, 'measure before optimizing', 'the tombstone keeps the title, not a blank line')
  assert.equal(typeof row.host, 'string')
  assert.equal(row.kind, 'lesson')
})

test('the merge timeline keeps the summary event and drops per-entry bookkeeping', async () => {
  const { base, tools, dir } = mounted
  const target = join(dir, 'export.tar.gz')
  const exported = await post(base, { action: 'export', path: target })
  assert.equal(exported.ok, true)
  assert.equal(typeof exported.data.count, 'number', 'the page prints a count, not a null')
  assert.equal(exported.data.count >= 1, true)
  assert.equal(exported.data.target, target)

  const planned = await post(base, { action: 'importPlan', source: target })
  assert.equal(planned.ok, true)
  assert.equal(planned.data.plan.counts.identical >= 1, true, 'the plan says how many entries are already identical')
  const imported = await post(base, { action: 'import', source: target, confirm: true })
  assert.equal(imported.ok, true)
  assert.equal(typeof imported.data.conflicts, 'number', 'conflicts is a number the page can print')
  const payload = await get(base, '/merges')
  const exports = payload.data.events.filter(event => event.type === 'export')
  assert.equal(exports.length >= 1, true)
  assert.match(String(exports[0].detail), /条/u, 'the export line says how many entries it carried')
  assert.equal(Array.isArray(payload.data.conflicts), true)
  assert.equal(payload.data.events.some(event => event.type === 'import' && event.id !== null), false,
    'a per-entry import event never reaches the timeline')
  assert.equal(typeof tools, 'object')
})

test('a failed injection is reported as a failure, not as an empty turn', async () => {
  const { dir: workDir } = mounted
  const session = 'session-failed'
  // The run ledger lives under DSH_HOME, not under the memory root.
  const dir = join(workDir, 'home', 'memory-runs', session)
  const { mkdirSync, writeFileSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'error-1.json'), JSON.stringify({ session, error: 'boom', at: '2026-01-01T00:00:00Z' }))
  writeFileSync(join(dir, 'turn-001.json'), JSON.stringify({
    v: 1,
    session,
    turn: 1,
    at: '2026-01-01T00:00:01Z',
    channel: 'agent.inject',
    budget: { total: 4000, used: 12 },
    entries: [{ path: 'facts/x.md', sha: 'a'.repeat(64), chars: 12 }],
    skipped: [{ path: 'facts/y.md', reason: 'budget' }],
    blockSha: 'b'.repeat(64),
  }))
  const sessions = await get(mounted.base, '/ledger')
  assert.equal(sessions.data.sessions.some(row => row.session === session), true)
  const turns = await get(mounted.base, `/ledger?session=${session}`)
  const errorRow = turns.data.turns.find(row => row.error === 'boom')
  assert.notEqual(errorRow, undefined, 'the failure record survives into the response')
  const normal = turns.data.turns.find(row => row.turn === 1)
  assert.equal(normal.skipped[0].reason, 'budget', 'skipped entries keep their reason')
})

test('a conflict can be resolved from the page, keeping either copy', async () => {
  const { tools, base, dir } = mounted
  const conflicts = join(dir, 'memory', 'conflicts')
  const written = await tools.get('memory_write').execute({
    kind: 'fact',
    title: 'conflict resolution target',
    summary: 'conflict resolution target',
    body: '本地正文',
  }, {})
  const stamp = '2026-11-26T00-00-00-000Z'

  const adoptFile = `${written.id}@hostB-${stamp}.md`
  writeFileSync(join(conflicts, adoptFile), [
    `# 导入冲突：${written.title}`,
    '',
    '- 本地：本地正文',
    '- 远端（hostB）：远端正文',
    '',
    '## 远端正文',
    '',
    '远端正文',
    '',
  ].join('\n'))

  const listed = await get(base, '/merges')
  const item = listed.data.conflicts.find(entry => entry.name === adoptFile)
  assert.notEqual(item, undefined, 'the conflict file is listed')
  assert.equal(item.id, written.id)
  assert.equal(item.host, 'hostB', 'the machine is the prefix, not the timestamp')

  const adopted = await post(base, { action: 'conflictResolve', file: adoptFile, choice: 'adopt', confirm: true })
  assert.equal(adopted.ok, true)
  assert.match(adopted.data.text, /hostB|已采用/u)
  const detail = await get(base, `/entry?id=${encodeURIComponent(written.id)}`)
  assert.equal(detail.data.body.trim(), '远端正文', 'adopting replaces the local body')
  assert.equal(readdirSync(conflicts).includes(adoptFile), false, 'the resolved file leaves the list')
  assert.equal(readdirSync(join(conflicts, 'resolved')).includes(adoptFile), true, 'but stays reviewable')

  const keepFile = `${written.id}@hostC-${stamp}.md`
  writeFileSync(join(conflicts, keepFile), [
    `# 导入冲突：${written.title}`,
    '',
    '## 远端正文',
    '',
    '另一份远端正文',
    '',
  ].join('\n'))
  const kept = await post(base, { action: 'conflictResolve', file: keepFile, choice: 'keep', confirm: true })
  assert.equal(kept.ok, true)
  const unchanged = await get(base, `/entry?id=${encodeURIComponent(written.id)}`)
  assert.equal(unchanged.data.body.trim(), '远端正文', 'keeping the local copy changes nothing')

  const missing = await post(base, { action: 'conflictResolve', file: 'nope@host-2026.md', choice: 'keep', confirm: true })
  assert.equal(missing.ok, false)
})

test('a broken package is refused when the page asks for a plan', async () => {
  const { base, dir } = mounted
  const bad = join(dir, 'not-a-package.tar.gz')
  writeFileSync(bad, 'definitely not a tarball')
  const planned = await post(base, { action: 'importPlan', source: bad })
  assert.equal(planned.ok, false, 'a typo must not render as an empty plan')
  assert.match(String(planned.error?.text ?? planned.error), /包|失败|校验/u)
})

test('unreadable memory files are reported instead of vanishing', async () => {
  const { base, dir } = mounted
  writeFileSync(join(dir, 'memory', 'rules', 'broken.md'), 'no frontmatter here')
  const overview = await get(base, '/overview')
  assert.equal((overview.data.warnings ?? []).length >= 1, true, 'the page can show what it skipped')
  const user = overview.data.user
  assert.equal(user.limit, 900, 'the user portrait holds 900 chars by default')
  assert.equal(user.budget, user.limit, 'and the block carries exactly what the file holds')
})

test('the page can ask for a single readable file instead of a package', async () => {
  const { base } = mounted
  const written = await post(base, { action: 'export', flat: true })
  assert.equal(written.ok, true)
  assert.equal(written.data.flat, true)
  const text = readFileSync(written.data.target, 'utf8')
  assert.match(text, /^<!-- dsh-memory flat export host=/u)
  assert.match(text, /## 我是谁/u)
  assert.ok(written.data.count >= 1)
})
