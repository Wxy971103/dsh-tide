/**
 * Smoke tests for the memory core: entry lifecycle, gates, and the injection
 * block. Run with `node --test test/`.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { resolveConfig } from '../lib/index.js'
import { resolvePaths } from '../lib/paths.js'
import { renderBlock } from '../lib/render.js'
import { MemoryStore, serializeEntry } from '../lib/store.js'
import { diagnose } from '../lib/doctor.js'

/** Build a store rooted in a fresh directory. */
async function makeStore(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-test-'))
  const config = resolveConfig({ root: dir, git: false, ...overrides })
  const paths = resolvePaths(config, { DSH_HOME: join(dir, 'home') })
  const store = await new MemoryStore({ paths, config, host: 'test', logger: { warn: () => {} } }).init()
  return { store, paths, config, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const dirs = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

test('writes an entry, audits it, and reads it back', async () => {
  const { store, cleanup } = await makeStore()
  void cleanup
  const result = store.write({
    kind: 'preference',
    title: '变量名不缩写',
    summary: '变量名不缩写',
    body: '代码里写完整单词。',
    tags: ['style'],
  })
  assert.equal(result.ok, true)
  assert.match(result.entry.id, /^p-/u)
  const reloaded = new MemoryStore({ paths: store.paths, config: store.config, host: 'test' })
  await reloaded.init()
  assert.equal(reloaded.get(result.entry.id).body, '代码里写完整单词。')
  assert.equal(reloaded.auditSeq, 1)
})

test('rejects secrets, near-duplicates, and over-long summaries', async () => {
  const { store } = await makeStore()
  const secret = store.write({ kind: 'fact', title: 'key', summary: 'sk-abcdefghijklmnopqrstuvwxyz012345', body: '' })
  assert.equal(secret.ok, false)
  assert.equal(secret.code, 'SECRET')

  const first = store.write({ kind: 'preference', title: '中文回复', summary: '始终用中文回复用户', body: '' })
  assert.equal(first.ok, true)
  const duplicate = store.write({ kind: 'preference', title: '中文回复', summary: '始终用中文回复用户', body: '' })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'DUPLICATE')

  const long = store.write({ kind: 'fact', title: '长', summary: 'x'.repeat(60), body: '' })
  assert.equal(long.ok, false)
  assert.equal(long.code, 'TOO_LONG')
})

test('rules are candidates until confirmed', async () => {
  const { store } = await makeStore()
  const written = store.write({ kind: 'rule', title: '不加免责声明', summary: '不加免责声明，不写作为AI', priority: 'P0' })
  assert.equal(written.entry.status, 'candidate')

  const before = renderBlock({
    identity: '',
    user: '',
    entries: [...store.entries.values()],
    total: 1,
    now: new Date('2026-11-26T10:00:00+08:00'),
  })
  assert.equal(before.text.includes('不加免责声明'), false)

  store.confirm(written.entry.id)
  const afterBlock = renderBlock({
    identity: '',
    user: '',
    entries: [...store.entries.values()],
    total: 1,
    now: new Date('2026-11-26T10:00:00+08:00'),
  })
  assert.equal(afterBlock.text.includes('不加免责声明'), true)
  assert.match(afterBlock.text, /^<memory-context version="1" budget="\d+\/4000"/u)
  assert.equal(afterBlock.ledger.blockSha.length, 64)
})

test('render is a pure function of the snapshot (byte-identical reruns)', async () => {
  const { store } = await makeStore()
  store.write({ kind: 'preference', title: '中文', summary: '用中文回复', body: '' })
  store.write({ kind: 'decision', title: '不用 Redis', summary: '单机够用，省运维', body: '' })
  const snapshot = {
    identity: '我是 YG 的长期协作者。',
    user: '称呼：YG。',
    entries: [...store.entries.values()],
    total: 2,
    cwd: '/tmp/project',
    now: new Date('2026-11-26T10:00:00+08:00'),
  }
  const first = renderBlock(snapshot)
  const second = renderBlock(snapshot)
  assert.equal(first.text, second.text)
  assert.equal(first.ledger.blockSha, second.ledger.blockSha)
})

test('the block truncates sections in the documented order', async () => {
  const { store } = await makeStore()
  for (let index = 0; index < 40; index++) {
    store.write({
      kind: 'decision',
      title: `决策 ${index}`,
      summary: `第 ${index} 条决策的理由描述`,
      body: '',
    })
  }
  const block = renderBlock({
    identity: '我是谁'.repeat(10),
    user: '用户画像',
    entries: [...store.entries.values()],
    total: 40,
    now: new Date('2026-11-26T10:00:00+08:00'),
    budget: 1500,
  })
  assert.ok(block.text.length <= 1500 + 200, `block length ${block.text.length}`)
  assert.ok(block.ledger.skipped.length > 0)
})

test('forget archives reversibly and hard-deletes with a tombstone', async () => {
  const { store } = await makeStore()
  const entry = store.write({ kind: 'fact', title: '服务器', summary: '服务器是 4C8G', body: '' }).entry
  const archived = store.forget(entry.id, 'archive')
  assert.equal(archived.ok, true)
  assert.equal(store.list().some(item => item.id === entry.id), false)
  assert.equal(store.restore(entry.id).ok, true)

  const removed = store.forget(entry.id, 'hard')
  assert.equal(removed.ok, true)
  assert.equal(store.get(entry.id), undefined)
  const events = store.status()
  assert.ok(events.auditSeq >= 3)
})

test('supersede links both directions', async () => {
  const { store } = await makeStore()
  const old = store.write({ kind: 'decision', title: '用 Jest', summary: '测试用 Jest', body: '' }).entry
  const result = store.supersede(old.id, { summary: '测试用 Vitest', reason: '启动更快' })
  assert.equal(result.ok, true)
  assert.equal(store.get(old.id).status, 'superseded')
  assert.equal(store.get(old.id).supersededBy, result.entry.id)
  assert.equal(result.entry.supersedes, old.id)
})

test('config bounds are clamped', () => {
  assert.equal(resolveConfig({ budget: 99 }).budget, 1500)
  assert.equal(resolveConfig({ budget: 99_999 }).budget, 6000)
  assert.equal(resolveConfig({ agentsFile: 'nope' }).agentsFile, 'global')
  assert.equal(resolveConfig({}).injectSubagents, false)
})

test('archiving remembers the status, so restore puts the rule back', async () => {
  const { store } = await makeStore()
  const written = store.write({ kind: 'rule', title: '不加免责声明', summary: '不加免责声明', body: '直接回答', priority: 'P1' })
  assert.equal(written.ok, true)
  assert.equal(written.entry.status, 'candidate', 'a rule starts as a candidate')
  store.confirm(written.entry.id, { priority: 'P1' })
  assert.equal(store.get(written.entry.id).status, 'active')

  store.forget(written.entry.id)
  assert.equal(store.get(written.entry.id).status, 'archived')
  store.restore(written.entry.id)
  assert.equal(store.get(written.entry.id).status, 'active',
    'restoring a confirmed rule returns it to force, not to 待确认')
  assert.equal(store.get(written.entry.id).archivedFrom, undefined)
})

test('a P0 that would overflow the P0 budget is refused, old P0 untouched', async () => {
  const { store } = await makeStore()
  const long = '提交代码前必须先跑完整测试套件，不许跳过任何一条已知失败的用例；如果确实跑不完，必须明确告诉用户哪些没跑、为什么没跑，以及风险在哪里，不许用"应该没问题"来代替验证'
  const words = [
    '写数据库迁移的时候永远先把生产库完整备份一份，并且在副本上把回滚路径走一遍，确认真的能退回上一版本之后再去动生产，整个过程都要留日志给用户看，让用户随时知道进行到哪一步，可以叫停',
    '对外发送任何消息之前先给自己发一份看效果，确认排版、链接、附件和称呼全部正确之后，再发给真正的收件人，避免对方看到半成品或者错误的对象，发完之后再回读一遍确认对方收到的是什么',
    '执行任何删除动作之前都要先列出确认清单，逐条核对路径与影响范围，把要删的东西复述给用户并得到明确许可之后再动手，删完立刻验证目标对象确实消失，同时把删掉的内容备份到可恢复的位置',
  ]
 const written = words.map((text, index) => {
    const result = store.write({ kind: 'rule', title: `规则${index}`, summary: text, priority: 'P0' })
    assert.equal(result.ok, true, `write ${index}: ${result.reason ?? ''}`)
    store.confirm(result.entry.id, { priority: 'P0' })
    return result.entry.id
  })
  const before = store.get(written[0]).summary

  const third = store.write({ kind: 'rule', title: '规则X', summary: long, priority: 'P0' })
  assert.equal(third.ok, false)
  assert.equal(third.code, 'P0_BUDGET')
  assert.match(third.reason, /P1|合并/u)
  assert.equal(store.get(written[0]).summary, before)
})

test('overflowing P1 rules drop to the index, and the block stops flapping', async () => {
  const { store } = await makeStore()
  const texts = [
    '提交前跑测试套件', '变量名写完整单词', '错误对象原样透传', '日志里带上请求上下文',
    '每个外部调用都要超时', '重试之间做指数退避', '异常要带上原始原因', '破坏性操作先备份',
    '配置变更需要评审记录', '删除入口做二次确认', '文档和代码同一个提交里改', '待办事项必须挂到具体人名下',
    '依赖版本全部锁定到补丁号', '长任务分页并且可以中断', '金额一律用整数分存储', '时间统一按 UTC 落库',
    '口令与令牌禁止进日志', '查询参数统一做转义', '空状态要有明确文案', '每一步都要能回滚到上一版',
  ]
 for (const text of texts) {
    const summary = `${text}：这是第 ${texts.indexOf(text)} 次复盘中定下的做法，写清楚触发条件、期望行为和判断标准`
    const entry = store.write({ kind: 'rule', title: text, summary, priority: 'P1' })
    assert.equal(entry.ok, true, `write ${text}: ${entry.reason ?? ''}`)
    store.confirm(entry.entry.id, { priority: 'P1' })
  }
  const entries = [...store.entries.values()]
  const snapshot = { identity: '', user: '', entries, total: entries.length, cwd: '/tmp/x', budget: 4000 }
  const first = renderBlock(snapshot)
  assert.ok(first.ledger.demoted.length > 0, 'lowest-use rules must fall into the index')
  assert.match(first.text, /\[P1\]/u)
  assert.ok(first.ledger.budget.used <= 4000)

  // Same library, one counter bumped: the text must not move (acceptance A24).
  const bumped = entries.map(entry => ({ ...entry, uses: (entry.uses ?? 0) + 3 }))
  const second = renderBlock({ ...snapshot, entries: bumped })
  assert.equal(second.ledger.blockSha, first.ledger.blockSha)

  // Sticky demotion: handing the demoted ids back keeps them in the index, so the
  // block cannot swing between tiers every round (acceptance A25).
  const third = renderBlock({ ...snapshot, pinned: new Set(first.ledger.demoted) })
  assert.equal(third.ledger.blockSha, first.ledger.blockSha)
})


test('a hand edit stays usable but shows up as an external modification', async () => {
  const { store } = await makeStore()
  const entry = store.write({ kind: 'fact', title: '部署机规格', summary: '4C8G Debian 12', body: '系统盘 40G。' }).entry
  assert.equal(diagnose(store).problems.some(text => text.startsWith('外部修改')), false)

  // The user edits the file by hand: the body on disk wins, and nothing rewrites it.
  const edited = serializeEntry({ ...store.get(entry.id), body: '系统盘 40G，数据盘 200G。' })
  writeFileSync(store.get(entry.id).path, edited)
  store.entries.clear()
  const reloaded = new MemoryStore({ paths: store.paths, config: store.config, host: 'test' })
  await reloaded.init()
  assert.match(reloaded.get(entry.id).body, /数据盘 200G/u)
  const problems = diagnose(reloaded).problems
  assert.equal(problems.some(text => text.startsWith('外部修改')), true)
  assert.match(problems.find(text => text.startsWith('外部修改')), new RegExp(entry.id, 'u'))
})

test('a candidate decision rides along marked, and a project only matches its cwd', async () => {
  const { store } = await makeStore()
  store.write({ kind: 'decision', title: '用 pnpm', summary: '用 pnpm 而不是 npm', body: '因为 workspace 好管。', confidence: 'inferred' })
  store.write({
    kind: 'project',
    title: 'dsh-memory',
    summary: '记忆体插件',
    body: '',
    project: '/tmp/work/memory',
  })
  const entries = [...store.entries.values()]
  const inside = renderBlock({ identity: '', user: '', entries, total: entries.length, cwd: '/tmp/work/memory/lib' })
  assert.match(inside.text, /待确认/u)
  assert.match(inside.text, /记忆体插件/u)

  const outside = renderBlock({ identity: '', user: '', entries, total: entries.length, cwd: '/tmp/other' })
  assert.doesNotMatch(outside.text, /记忆体插件/u)
})

test('the block is byte-identical across five rounds of counter churn', async () => {
  const { store } = await makeStore()
  for (const [index, text] of ['提交前跑测试', '变量名写完整', '错误原样透传', '日志带上下文', '超时必设置'].entries()) {
    const written = store.write({ kind: 'rule', title: text, summary: text, priority: 'P1' })
    store.confirm(written.entry.id, { priority: 'P1' })
    void index
  }
  const base = [...store.entries.values()]
  const blocks = []
  for (let round = 0; round < 5; round++) {
    const entries = base.map(entry => ({ ...entry, uses: (entry.uses ?? 0) + round }))
    blocks.push(renderBlock({ identity: '我是谁', user: '用户', entries, total: entries.length, cwd: '/tmp' }).ledger.blockSha)
  }
  assert.equal(new Set(blocks).size, 1)
})

test('a memory base without git still works', async () => {
  const { store } = await makeStore()
  const written = store.write({ kind: 'fact', title: '没有 git 也要能用', summary: '删掉 .git 之后仍然可写可读' })
  assert.equal(written.ok, true)
  const again = new MemoryStore({ paths: store.paths, config: store.config, host: 'test' })
  await again.init()
  assert.ok(again.get(written.entry.id))
  assert.equal(again.status().git, false)
})

test('git records who wrote what, with the session in the message', async () => {
  const { execFileSync } = await import('node:child_process')
  const { store } = await makeStore({ git: true })
  const written = store.write({
    kind: 'fact',
    title: '带上会话号写提交',
    summary: '每条记忆一次提交',
    provenance: { session: 'session-abc123', turn: 2 },
  })
  assert.equal(written.ok, true)
  store.flush()
  await store.git.flush()
  const log = execFileSync('git', ['-C', store.paths.root, 'log', '-1', '--pretty=%an|%ae|%s%n%b'], { encoding: 'utf8' })
  assert.match(log, /^DSH Memory\|memory@/u)
  assert.match(log, /mem\(fact\): /u)
  assert.match(log, /session:session-abc123/u)
  await store.shutdown()
})

test('portraits are written, limited, and reach the injected block', async () => {
  const { store } = await makeStore()
  assert.equal(store.readSingleton('identity'), '')

  const identity = store.writePortrait('identity', '我是 DeepSeek，民间形象是大肥鱼（鲸鱼娘）。回答直接，不铺垫，不写免责声明。')
  assert.equal(identity.ok, true)
  assert.equal(identity.chars > 0, true)

  const user = store.writePortrait('user', '王总，全栈工程师，公司做 AI 项目，业余玩单片机。喜欢直接给结论。')
  assert.equal(user.ok, true)

  // The files are the truth, and the block quotes them.
  assert.match(store.readSingleton('identity'), /大肥鱼/u)
  const snapshot = {
    identity: store.readSingleton('identity'),
    user: store.readSingleton('user'),
    entries: [],
    total: 0,
    cwd: '/tmp/project',
    now: new Date('2026-11-27T00:00:00Z'),
    budget: 4000,
  }
  const { text } = renderBlock(snapshot)
  assert.match(text, /## 我是谁\n我是 DeepSeek/u)
  assert.match(text, /## 用户\n王总/u)
  // Portraits are not entries, so they do not inflate the expanded count.
  assert.match(text, /共 0 条记忆，本轮展开 0 条/u)

  // Limits are enforced per document, not per character count of the whole.
  const tooLongUser = store.writePortrait('user', '字'.repeat(901))
  assert.equal(tooLongUser.ok, false)
  assert.equal(tooLongUser.code, 'TOO_LONG')
  assert.equal(store.writePortrait('nonsense', 'x').code, 'BAD_TARGET')
  assert.equal(store.writePortrait('identity', 'token sk-abcdefghijklmnopqrstuvwxyz012345').code, 'SECRET')
  // A rejected write leaves the previous text alone.
  assert.match(store.readSingleton('identity'), /大肥鱼/u)
})
