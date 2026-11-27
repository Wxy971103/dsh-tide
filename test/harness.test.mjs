/**
 * Harness-level tests: mount the plugin on a fake host context, then drive the
 * registered tools, the command, and the injection lifecycle the way the real
 * host would. No model and no network involved.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { apply } from '../lib/index.js'

/** Collect the registrations the plugin makes on a fake host. */
function makeHost() {
  const tools = new Map()
  const commands = new Map()
  const listeners = new Map()
  const effects = []
  const ctx = {
    tools: { register: (definition) => tools.set(definition.name, definition) },
    commands: { register: (definition) => commands.set(definition.name, definition) },
    on: (event, handler) => {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        listeners.set(event, current.filter(entry => entry !== handler))
      }
    },
    effect: (factory) => {
      effects.push(factory())
      return () => {}
    },
    inject: (_deps, callback) => {
      callback(ctx)
      return () => {}
    },
    get: () => undefined,
    logger: () => {},
  }
  return { ctx, tools, commands, listeners, effects }
}

const dirs = []
after(() => {
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

/** Mount the plugin with a fresh memory root. */
async function mount(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-host-'))
  dirs.push(dir)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, 'home')
  const host = makeHost()
  apply(host.ctx, { root: join(dir, 'memory'), git: false, agentsMdDebounceMs: 0, ...overrides })
  // Let initialization settle: touch a tool so its readiness guard resolves.
  await host.tools.get('memory_status').execute({}, {})
  return { ...host, dir, restore: () => { process.env.DSH_HOME = previous } }
}

/** A minimal agent stand-in for lifecycle tests. */
function fakeAgent(cwd = '/tmp/project', id = 'session-test') {
  const injected = []
  return {
    injected,
    agent: {
      session: { id, meta: { id, cwd } },
      status: 'idle',
      inject: message => injected.push(message),
    },
  }
}

test('registers the nine tools and the memory command', async () => {
  const { tools, commands } = await mount()
  assert.deepEqual([...tools.keys()].sort(), [
    'memory_confirm',
    'memory_digest',
    'memory_forget',
    'memory_get',
    'memory_portrait',
    'memory_recall',
    'memory_status',
    'memory_supersede',
    'memory_write',
  ])
  assert.ok(commands.has('memory'))
})

test('memory_portrait rewrites the injected portrait and enforces its limit', async () => {
  const { tools } = await mount()
  const portrait = tools.get('memory_portrait')
  const saved = await portrait.execute({ target: 'user', text: '王总，全栈工程师，公司做 AI 项目。' }, {})
  assert.equal(saved.ok, true)
  assert.equal(saved.chars > 0, true)
  assert.equal(saved.limit, 900)

  const status = await tools.get('memory_status').execute({}, {})
  assert.equal(status.identityChars, 0)
  assert.match(status.text, /画像：我是谁 0\/350 字 · 用户 19\/900 字/u)

  const tooLong = await portrait.execute({ target: 'user', text: '字'.repeat(901) }, {})
  assert.equal(tooLong.ok, false)
  assert.match(tooLong.text, /TOO_LONG/u)

  // The caps are config, not constants: a tighter profile rejects sooner.
  const tight = await mount({ portraitUser: 120 })
  assert.equal((await tight.tools.get('memory_portrait').execute({ target: 'user', text: '字'.repeat(121) }, {})).ok, false)
  assert.equal((await tight.tools.get('memory_portrait').execute({ target: 'user', text: '字'.repeat(120) }, {})).ok, true)
})

test('memory_write then memory_recall round-trips through the host', async () => {
  const { tools } = await mount()
  const write = tools.get('memory_write')
  const recall = tools.get('memory_recall')
  const result = await write.execute({
    kind: 'lesson',
    title: 'pnpm 在 Docker 里要加 --shamefully-hoist',
    summary: 'pnpm 装在 Docker 里要加 --shamefully-hoist',
    body: '否则符号链接会失效。',
    tags: ['pnpm', 'docker'],
  }, {})
  assert.equal(result.ok, true)
  assert.match(result.id, /^l-/u)

  const hits = await recall.execute({ query: 'pnpm Docker', limit: 3 }, {})
  assert.equal(hits.ok, true)
  assert.equal(hits.count, 1)
  assert.match(hits.text, /shamefully-hoist/u)
})

test('memory_status reports counts and pending candidates', async () => {
  const { tools } = await mount()
  await tools.get('memory_write').execute({ kind: 'rule', title: '不加免责声明', summary: '不加免责声明', priority: 'P0' }, {})
  const status = await tools.get('memory_status').execute({}, {})
  assert.equal(status.counts.rule, 1)
  assert.equal(status.candidates.length, 1)
  assert.match(status.text, /待确认规则：1 条/u)
})

test('every tool result survives a JSON round trip', async () => {
  const { tools } = await mount()
  await tools.get('memory_write').execute({ kind: 'fact', title: '预算是 4000 字', summary: '注入块预算 4000 字' }, {})
  // `syncState` is undefined until the first import; an undefined anywhere in a
  // result makes the runtime reject the call as "not lossless JSON" — which is
  // exactly what a real session reported before this test existed.
  const status = await tools.get('memory_status').execute({}, {})
  assert.deepEqual(JSON.parse(JSON.stringify(status)), status)
  assert.equal(typeof status.syncState, 'object')
})

test('memory_get rejects paths outside the memory root', async () => {
  const { tools } = await mount()
  const result = await tools.get('memory_get').execute({ path: '../../../etc/passwd' }, {})
  assert.equal(result.ok, false)
  assert.match(result.text, /必须位于记忆库内/u)
})

test('memory_digest upserts one entry per session', async () => {
  const { tools } = await mount()
  const { agent } = fakeAgent('/tmp/project', 'session-digest')
  const digest = tools.get('memory_digest')
  const first = await digest.execute({ what: '读完设计稿', conclusion: '按 V1a 开工', next: '写注入渲染' }, { agent })
  assert.equal(first.ok, true)
  const second = await digest.execute({ what: '写完注入渲染', next: '跑 e2e' }, { agent })
  assert.equal(second.supersedes, first.id)
  const status = await tools.get('memory_status').execute({}, {})
  assert.equal(status.counts.digest, 1)
})

test('memory_write upserts the project entry for the session cwd', async () => {
  const { tools } = await mount()
  const { agent } = fakeAgent('/tmp/project-a')
  const write = tools.get('memory_write')
  const first = await write.execute({ kind: 'project', title: '项目 A', summary: '项目 A 刚开始', body: '目标：跑通' }, { agent })
  assert.equal(first.ok, true)
  const second = await write.execute({ kind: 'project', title: '项目 A', summary: '项目 A 已完成一半' }, { agent })
  assert.equal(second.supersedes, first.id)
  const status = await tools.get('memory_status').execute({}, {})
  assert.equal(status.counts.project, 1)
})

test('lifecycle injects a block array and writes one ledger file', async () => {
  const { ctx, tools } = await mount()
  await tools.get('memory_write').execute({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' }, {})
  const { agent, injected } = fakeAgent('/tmp/project-b', 'session-inject')
  const created = ctx.on  // keep reference so the listener list is alive
  assert.equal(typeof created, 'function')

  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-life-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off' })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.write({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' })
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  await lifecycle.onSessionStart(agent, 'startup')

  assert.equal(injected.length, 1)
  assert.ok(Array.isArray(injected[0].content))
  assert.equal(injected[0].content[0].type, 'text')
  assert.match(injected[0].content[0].text, /^<memory-context version="1"/u)
  assert.equal(injected[0].source.kind, 'memory')
  const ledgers = readdirSync(join(paths.runs, 'session-inject')).filter(name => name.endsWith('.json'))
  assert.equal(ledgers.length, 1)
  const ledger = JSON.parse(readFileSync(join(paths.runs, 'session-inject', ledgers[0]), 'utf8'))
  assert.equal(ledger.channel, 'agent.inject')
  assert.ok(ledger.entries.length >= 1)
  assert.equal(ledger.blockSha.length, 64)
  lifecycle.dispose()
})

test('lifecycle skips subagents unless configured', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-sub-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off', agentsMdDebounceMs: 0 })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.write({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' })
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const { agent, injected } = fakeAgent('/tmp/project-c', 'sub-1')
  agent.session.meta.origin = 'subagent'
  await lifecycle.onSessionStart(agent, 'startup')
  assert.equal(injected.length, 0)

  // A subagent still writes — and the entry says where it came from (A28).
  const { registerTools } = await import('../lib/tools.js')
  const tools = new Map()
  registerTools({
    tools: { register: definition => tools.set(definition.name, definition) },
  }, { store, paths, config, lifecycle, ensureReady: async () => {} })
  await tools.get('memory_write').execute(
    { kind: 'fact', title: '子任务里记下的事实', summary: '子 agent 也能写记忆', body: '' },
    { agent },
  )
  const { MemoryStore: Store } = await import('../lib/store.js')
  const fresh = new Store({ paths, config, host: 'test' })
  await fresh.init()
  const sub = [...fresh.entries.values()].find(entry => entry.title === '子任务里记下的事实')
  assert.equal(sub.provenance.agent, 'sub')
  lifecycle.dispose()
})

test('two injections that are still pending do not collide', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-inbox-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off' })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.write({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' })
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })

  // The durable inbox rejects a second message whose id is still pending, and a
  // missing id counts as one shared id — so back-to-back injections without a
  // consumed step must still carry distinct ids.
  const pending = new Set()
  const injected = []
  const agent = {
    session: { id: 'inbox-session', meta: { id: 'inbox-session', cwd: '/tmp/inbox' } },
    status: 'idle',
    inject: (message) => {
      if (pending.has(message.id)) throw new Error(`message "${message.id}" is already pending`)
      pending.add(message.id)
      injected.push(message)
    },
  }

  await lifecycle.onSessionStart(agent, 'startup')
  store.write({ kind: 'fact', title: '第二条', summary: '回合结束时有新记忆', body: '' })
  agent.status = 'running'
  await lifecycle.onTurnEnd(agent, 1)

  assert.equal(injected.length, 2)
  assert.equal(typeof injected[0].id, 'string')
  assert.ok(injected[0].id.length > 0)
  assert.notEqual(injected[0].id, injected[1].id)
  lifecycle.dispose()
})

test('an injection failure is reported instead of swallowed', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-fail-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off' })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const seen = []
  let first = true
  const agent = {
    session: { id: 'fail-session', meta: { id: 'fail-session', cwd: '/tmp/x' } },
    status: 'idle',
    inject: (message) => {
      if (first) {
        first = false
        throw new Error('boom')
      }
      seen.push(message)
    },
  }
  await assert.rejects(() => lifecycle.onSessionStart(agent, 'startup'), /boom/u)
  assert.equal(seen.length, 1)
  assert.match(seen[0].content[0].text, /^⚠️ 记忆注入失败：boom/u)
  const errorNames = readdirSync(join(paths.runs, 'fail-session'))
  assert.ok(errorNames.some(name => name.startsWith('error-')))
  lifecycle.dispose()
})

test('AGENTS.md projection is idempotent and refuses hand edits', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-agents-'))
  dirs.push(dir)
  const home = join(dir, 'home')
  const config = resolveConfig({ root: join(dir, 'memory'), git: false, agentsFile: 'global' })
  const paths = resolvePaths(config, { DSH_HOME: home })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.writeSingleton('identity', '我是 YG 的长期协作者，中文为主。')
  const rule = store.write({ kind: 'rule', title: '不加免责声明', summary: '不加免责声明，不写作为AI', priority: 'P0' }).entry
  store.confirm(rule.id)
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const target = join(home, 'AGENTS.md')
  lifecycle.project(target)
  const first = readFileSync(target, 'utf8')
  assert.match(first, /dsh-memory:begin v1 sha=/u)
  assert.match(first, /不加免责声明/u)
  assert.ok(Buffer.byteLength(first, 'utf8') <= 2048 + 200)
  lifecycle.project(target)
  assert.equal(readFileSync(target, 'utf8'), first)

  writeFileSync(target, first.replace('不加免责声明，不写作为AI', '手改的内容'))
  lifecycle.project(target)
  assert.match(readFileSync(target, 'utf8'), /手改的内容/u)
  lifecycle.dispose()
})

test('AGENTS.md follows a portrait written mid-session', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-agents-live-'))
  dirs.push(dir)
  const home = join(dir, 'home')
  const config = resolveConfig({ root: join(dir, 'memory'), git: false, agentsFile: 'global', agentsMdDebounceMs: 0 })
  const paths = resolvePaths(config, { DSH_HOME: home })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const target = join(home, 'AGENTS.md')

  // Session start writes the placeholder, because nothing has been written yet.
  const { agent } = fakeAgent()
  agent.status = 'running'
  await lifecycle.onSessionStart(agent, 'startup')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.match(readFileSync(target, 'utf8'), /身份：（未设置）/u)

  // Learning who I am during the session has to reach the file at turn end.
  store.writePortrait('identity', '我是 DeepSeek，网友叫我大肥鱼。')
  await lifecycle.onTurnEnd(agent)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.match(readFileSync(target, 'utf8'), /身份：我是 DeepSeek，网友叫我大肥鱼。/u)
  lifecycle.dispose()
})

test('the /memory command handles status, note, and unknown subcommands', async () => {
  const { commands } = await mount()
  const command = commands.get('memory')
  const status = await command.handler({ rawInput: 'status' })
  assert.equal(status.kind, 'success')
  assert.match(status.text, /记忆库：/u)

  const note = await command.handler({ rawInput: 'note 记住：我偏好中文注释' })
  assert.equal(note.kind, 'success')

  const get = await command.handler({ rawInput: 'recall 中文注释' })
  assert.match(get.text, /中文注释/u)

  const unknown = await command.handler({ rawInput: 'nonsense' })
  assert.equal(unknown.kind, 'error')
})

test('an unchanged block is not injected again, round after round', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-sha-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off' })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.write({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' })
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const { agent, injected } = fakeAgent('/tmp/project-sha', 'sha-session')

  await lifecycle.onSessionStart(agent, 'startup')
  assert.equal(injected.length, 1, 'the session starts with a block')
  // A real agent still reports `running` while `turn-stopping` fires; that must
  // not be mistaken for "the human is waiting".
  agent.status = 'running'
  const ledgerDir = join(paths.runs, 'sha-session')
  const afterStart = readdirSync(ledgerDir).filter(name => name.startsWith('turn-')).length

  for (let round = 0; round < 5; round += 1) await lifecycle.onTurnEnd(agent)
  assert.equal(injected.length, 1, 'nothing changed, so nothing is re-injected')
  assert.equal(
    readdirSync(ledgerDir).filter(name => name.startsWith('turn-')).length,
    afterStart,
    'and the ledger does not grow either',
  )

  store.write({ kind: 'fact', title: '新事实', summary: '临时记一条', body: '正文' })
  await lifecycle.onTurnEnd(agent)
  assert.equal(injected.length, 2, 'a changed block is injected once')
  assert.match(injected[1].content[0].text, /^（记忆更新；仍不得覆盖用户当前指令）\n/u)
  lifecycle.dispose()
})

test('recall answers stay under 1500 characters and still name every hit', async () => {
  const { ctx, tools } = await mount()
  const write = tools.get('memory_write')
  for (let index = 0; index < 5; index++) {
    await write.execute({
      kind: 'fact',
      title: `检索预算 ${index}`,
      summary: `检索预算第 ${index} 条`,
      body: '把这一条写得长一点，用来把 recall 的输出顶到上限之上，正文里反复提到检索预算这个词，让它必然被命中。'.repeat(4),
    }, { agent: fakeAgent('session-budget') })
  }
  const result = await tools.get('memory_recall').execute({ query: '检索预算' }, { agent: fakeAgent('session-budget') })
  assert.ok(result.count >= 5)
  assert.ok(result.text.length <= 1500, `recall 输出 ${result.text.length} 字，超过 1500`)
  for (const id of result.ids) assert.ok(result.text.includes(id), `${id} 没出现在摘要里`)
  void ctx
})

test('the ledger records the block it actually injected, byte for byte', async () => {
  const { MemoryLifecycle } = await import('../lib/lifecycle.js')
  const { MemoryStore } = await import('../lib/store.js')
  const { resolveConfig } = await import('../lib/index.js')
  const { resolvePaths } = await import('../lib/paths.js')
  const { sha256 } = await import('../lib/util.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-ledger-'))
  dirs.push(dir)
  const config = resolveConfig({ root: dir, git: false, agentsFile: 'off', agentsMdDebounceMs: 0 })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test' }).init()
  store.write({ kind: 'preference', title: '中文', summary: '始终用中文回复', body: '' })
  const lifecycle = new MemoryLifecycle({ store, paths, config, turnOf: () => 1 })
  const { agent, injected } = fakeAgent('/tmp/project-c', 'session-ledger')
  await lifecycle.onSessionStart(agent, 'compact')

  const ledgerFile = readdirSync(join(paths.runs, 'session-ledger')).find(name => name.endsWith('.json'))
  const ledger = JSON.parse(readFileSync(join(paths.runs, 'session-ledger', ledgerFile), 'utf8'))
  // Acceptance A1: what the model received is what the ledger says it received.
  assert.equal(sha256(injected[0].content[0].text), ledger.blockSha)
  assert.equal(ledger.blockChars, Array.from(injected[0].content[0].text).length)
  // Acceptance A27: a compacted session re-injects and says why.
  assert.equal(ledger.reason, 'compact')
  lifecycle.dispose()
})
