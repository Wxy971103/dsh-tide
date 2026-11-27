/**
 * The `/memory` command: the same operations as the tools, typed by the user.
 * `/memory note <text>` is the escape hatch — the user's own words go straight
 * into the base without the model deciding what matters.
 * @module dsh-memory/command
 */

import { existsSync, readdirSync } from 'node:fs'

import { join } from 'node:path'

import { KINDS } from './paths.js'
import { exportMemory, importMemory, listBackups, restoreBackup } from './transfer.js'
import { relativePath } from './render.js'
import { charLength, nowIso, parseIso, readTextOrUndefined, truncateChars } from './util.js'
import { diagnose } from './doctor.js'

const LABELS = Object.freeze({
  rule: '规则',
  preference: '偏好',
  decision: '决策',
  lesson: '教训',
  fact: '事实',
  project: '项目',
  digest: '会话摘要',
})

/**
 * Register the `/memory` command.
 * @param {any} ctx - host context with the commands service.
 * @param {object} deps - dependencies.
 */
export function registerCommand(ctx, deps) {
  const { store, paths, config, lifecycle, ensureReady, host = 'local' } = deps

  ctx.commands.register({
    name: 'memory',
    description: '长期记忆：status|rules|recall <词>|get <id>|why <id>|audit [n]|note <原话>|portrait [identity|user] [文本]|confirm <id> [P0]|forget <id> [hard]|index|doctor|export|import|backups|restore',
    input: { hint: 'status | recall <query> | note <text>' },
    handler: async (inv) => {
      try {
        await ensureReady?.()
        const parsed = parseInput(inv?.rawInput ?? '')
        return runCommand(parsed, { store, paths, config, lifecycle })
      } catch (error) {
        return { kind: 'error', text: `记忆命令失败：${error?.message ?? error}` }
      }
    },
  })
}

/** Split `/memory` input into a subcommand and its argument text. */
function parseInput(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return { name: 'status', rest: '' }
  const [head, ...tail] = text.split(/\s+/u)
  return { name: head.toLowerCase(), rest: text.slice(head.length).trim(), args: tail }
}

/** Dispatch one subcommand. */
async function runCommand({ name, rest, args = [] }, { store, paths, config, lifecycle }) {
  switch (name) {
    case 'status': {
      const status = store.status()
      const counts = KINDS.map(kind => `${LABELS[kind]} ${status.counts[kind] ?? 0}`).join(' · ')
      const lines = [
        `记忆库：${status.root}`,
        `版本历史：${status.git ? 'git 可用' : '无（纯文件模式）'}`,
        `条目：${counts}`,
        `identity ${status.identityChars} 字 · user ${status.userChars} 字 · 预算 ${config.budget} 字`,
        `待确认：${status.candidates.length} 条 · 已取代：${status.superseded ?? 0} 条 · 冲突文件：${status.conflicts} 个`,
      ]
      if (status.warnings.length > 0) lines.push(`告警：${status.warnings.length} 个文件未能解析（见 doctor）`)
      return { kind: 'success', text: lines.join('\n') }
    }

    case 'rules': {
      const rules = store.list({ kind: 'rule' }).sort((left, right) => (left.priority ?? 'P1').localeCompare(right.priority ?? 'P1'))
      if (rules.length === 0) return { kind: 'success', text: '还没有规则。' }
      const lines = rules.map((entry) => {
        const mark = entry.status === 'candidate' ? '（待确认）' : ''
        return `${entry.priority ?? 'P1'} · ${entry.id} ${entry.summary}${mark}`
      })
      const p0 = rules.filter(entry => entry.priority === 'P0').reduce((sum, entry) => sum + charLength(entry.summary), 0)
      return { kind: 'success', text: `规则 ${rules.length} 条（P0 占 ${p0}/300 字）：\n${lines.join('\n')}` }
    }

    case 'recall': {
      if (rest === '') return { kind: 'error', text: '用法：/memory recall <关键词>' }
      const result = await recall(store, rest)
      return { kind: 'success', text: result }
    }

    case 'get': {
      const id = args[0]
      if (!id) return { kind: 'error', text: '用法：/memory get <id>' }
      const entry = store.get(id)
      if (!entry) return { kind: 'error', text: `没有条目 ${id}` }
      store.touch([entry.id])
      store.flush()
      return { kind: 'success', text: describeEntry(entry) }
    }

    case 'why': {
      const id = args[0]
      if (!id) return { kind: 'error', text: '用法：/memory why <id>' }
      return { kind: 'success', text: why(store, paths, id) }
    }

    case 'audit': {
      const limit = Math.max(1, Math.min(200, Number(args[0] ?? 20) || 20))
      const lines = tailAudit(paths, limit)
      return { kind: 'success', text: lines.length === 0 ? '审计日志为空。' : lines.join('\n') }
    }

    case 'note': {
      if (rest === '') return { kind: 'error', text: '用法：/memory note <你希望记住的原话>' }
      const result = store.write({
        kind: 'fact',
        title: truncateChars(rest.replace(/\s+/gu, ' '), 40),
        summary: truncateChars(rest.replace(/\s+/gu, ' '), 50),
        body: rest,
        tags: ['user-note'],
        confidence: 'stated',
        provenance: { session: 'user', quote: rest.slice(0, 200) },
      })
      if (!result.ok) return { kind: 'error', text: `未写入（${result.code}）：${result.reason}` }
      return { kind: 'success', text: `已记下 ${result.entry.id}：${result.entry.summary}` }
    }

    case 'portrait': {
      const target = args[0]
      if (target === undefined) {
        const identity = store.readSingleton('identity')
        const user = store.readSingleton('user')
        return {
          kind: 'success',
          text: `我是谁（${charLength(identity)}/${store.portraitLimit('identity')}）：${identity === '' ? '（空）' : identity}\n\n用户（${charLength(user)}/${store.portraitLimit('user')}）：${user === '' ? '（空）' : user}`,
        }
      }
      if (target !== 'identity' && target !== 'user') {
        return { kind: 'error', text: '用法：/memory portrait [identity|user] [文本]' }
      }
      const result = store.writePortrait(target, args.slice(1).join(' '))
      if (!result.ok) return { kind: 'error', text: `未更新（${result.code}）：${result.reason}` }
      return { kind: 'success', text: `已更新 ${target}（${result.chars}/${result.limit} 字），下一轮注入生效。` }
    }

    case 'confirm': {
      const id = args[0]
      if (!id) return { kind: 'error', text: '用法：/memory confirm <id> [P0|P1|P2]' }
      const priority = args[1]?.toUpperCase()
      const result = store.confirm(id, { priority })
      if (!result.ok) return { kind: 'error', text: `未确认（${result.code}）：${result.reason}` }
      void lifecycle
      return { kind: 'success', text: `已确认 ${result.entry.id}：${result.entry.summary}` }
    }

    case 'forget': {
      const id = args[0]
      if (!id) return { kind: 'error', text: '用法：/memory forget <id> [hard]' }
      const result = store.forget(id, args[1] === 'hard' ? 'hard' : 'archive')
      if (!result.ok) return { kind: 'error', text: `未删除（${result.code}）：${result.reason}` }
      return { kind: 'success', text: result.mode === 'hard' ? `已硬删 ${result.entry.id}` : `已归档 ${result.entry.id}` }
    }

    case 'index': {
      store.rebuildIndex()
      return { kind: 'success', text: `已重建索引：${paths.index}` }
    }

    case 'doctor': {
      return { kind: 'success', text: doctor(store, paths) }
    }

    case 'export': {
      const target = parsed.args[0] ?? join(paths.home, `memory-export-${host}-${nowIso().replace(/[:.]/gu, '-')}.tar.gz`)
      const result = await exportMemory({ store, paths, config, host, target, includeLocal: parsed.args.includes('--local') })
      return { kind: result.ok ? 'success' : 'error', text: result.text }
    }

    case 'import': {
      if (parsed.args[0] === undefined) return { kind: 'error', text: '用法：/memory import <包路径> [--dry-run] [--replace] [--local]' }
      const result = await importMemory({
        store,
        paths,
        config,
        host,
        source: parsed.args[0],
        mode: parsed.args.includes('--replace') ? 'replace' : 'merge',
        includeLocal: parsed.args.includes('--local'),
        dryRun: parsed.args.includes('--dry-run'),
      })
      return { kind: result.ok ? 'success' : 'error', text: result.text }
    }

    case 'backups': {
      const backups = listBackups(paths)
      if (backups.length === 0) return { kind: 'success', text: '还没有备份。' }
      return { kind: 'success', text: backups.map(item => `- ${item.name}  ${item.reason ?? ''}`).join('\n') }
    }

    case 'restore': {
      if (parsed.args[0] === undefined) return { kind: 'error', text: '用法：/memory restore <备份名>（先用 /memory backups 看）' }
      const result = await restoreBackup({ store, paths, name: parsed.args[0] })
      return { kind: result.ok ? 'success' : 'error', text: result.text }
    }

    default:
      return { kind: 'error', text: `未知子命令 ${name}。可用：status / rules / recall / get / why / audit / note / confirm / forget / index / doctor / export / import / backups / restore` }
  }
}

/** Simple keyword recall for the command line. */
async function recall(store, query) {
  const tokens = Array.from(query.toLowerCase().replace(/\s+/gu, '')).filter(char => char.trim() !== '')
  const hits = store.list().map((entry) => {
    const haystack = `${entry.title} ${entry.summary} ${entry.tags.join(' ')} ${entry.body}`.toLowerCase()
    let score = 0
    for (const token of tokens) if (haystack.includes(token)) score += 1
    return { entry, score }
  }).filter(hit => hit.score > 0).sort((left, right) => right.score - left.score).slice(0, 5)
  if (hits.length === 0) return `没有命中「${query}」的记忆。`
  store.touch(hits.map(hit => hit.entry.id))
  store.flush()
  return hits.map(({ entry }) => `${entry.id} [${LABELS[entry.kind]}] ${entry.summary}`).join('\n')
}

/** Render one entry in full. */
function describeEntry(entry) {
  const lines = [
    `${entry.id} · ${LABELS[entry.kind]} · ${entry.status} · ${entry.confidence}${entry.priority ? ` · ${entry.priority}` : ''}`,
    `路径：${relativePath(entry)}`,
    `创建：${entry.created} · 更新：${entry.updated} · 使用：${entry.uses}`,
  ]
  if (entry.tags.length > 0) lines.push(`标签：${entry.tags.join(', ')}`)
  if (entry.supersedes) lines.push(`取代：${entry.supersedes}`)
  if (entry.supersededBy) lines.push(`被取代：${entry.supersededBy}`)
  lines.push('', entry.summary, '', entry.body === '' ? '_（无正文）_' : entry.body)
  return lines.join('\n')
}

/** Explain where one entry came from and what happened to it. */
function why(store, paths, id) {
  const entry = store.get(id)
  const events = readAudit(paths).filter(event => event.id === id || event.entryId === id)
  const lines = []
  if (entry) {
    lines.push(describeEntry(entry))
    if (entry.provenance?.session) {
      lines.push('', `来源：${entry.provenance.session}${entry.provenance.turn === undefined ? '' : ` 第 ${entry.provenance.turn} 轮`}`)
      if (entry.provenance.quote) lines.push(`原话：${entry.provenance.quote}`)
    }
  } else {
    const tombstone = events.find(event => event.type === 'hard_delete')
    lines.push(tombstone ? `${id} 已被硬删（${tombstone.at}），留有墓碑。` : `没有条目 ${id}。`)
  }
  if (events.length > 0) {
    lines.push('', '审计：')
    for (const event of events) lines.push(`- ${event.at} ${event.type}${event.data?.reason ? `：${event.data.reason}` : ''}`)
  }
  return lines.join('\n')
}

/** Read the whole audit log, skipping unreadable lines. */
function readAudit(paths) {
  const text = readTextOrUndefined(paths.audit) ?? ''
  const events = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      /* a hand-broken line must not hide the rest */
    }
  }
  return events
}

/** Last `limit` audit events, newest last. */
function tailAudit(paths, limit) {
  return readAudit(paths).slice(-limit).map((event) => {
    const at = String(event.at ?? '').replace('T', ' ').replace(/\..*$/u, '')
    const detail = event.data?.title ?? event.data?.summary ?? event.data?.note ?? ''
    return `${at} ${event.type} ${event.id ?? event.entryId ?? ''} ${detail}`.trim()
  })
}

/** Consistency report over the memory tree. */
function doctor(store, paths) {
  const { problems } = diagnose(store)
  const events = readAudit(paths)
  const badTimestamps = events.filter(event => event.at !== undefined && parseIso(event.at) === undefined)
  if (badTimestamps.length > 0) problems.push(`${badTimestamps.length} 条审计事件时间无法解析`)
  if (!existsSync(paths.root)) problems.push(`记忆库目录不存在：${paths.root}`)
  const p0 = store.list({ kind: 'rule', status: 'active' }).filter(entry => entry.priority === 'P0')
  const p0Chars = p0.reduce((sum, entry) => sum + charLength(entry.summary), 0)
  const lines = [
    `检查时间：${nowIso()}`,
    `条目 ${store.entries.size} 条 · P0 ${p0.length} 条占 ${p0Chars}/300 字 · 审计 ${events.length} 事件`,
    problems.length === 0 ? '未发现问题。' : `发现 ${problems.length} 个问题：\n${problems.map(item => `- ${item}`).join('\n')}`,
  ]
  return lines.join('\n')
}

