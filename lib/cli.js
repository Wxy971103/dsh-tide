#!/usr/bin/env node
/**
 * Host-side CLI for the memory base. Everything here works without a running
 * harness: it opens the same store the plugin uses and prints plain text.
 * @module dsh-memory/cli
 */

import { join } from 'node:path'

import { MemoryStore } from './store.js'
import { resolveConfig } from './index.js'
import { KINDS, resolvePaths } from './paths.js'
import { renderBlock } from './render.js'
import { exportFlat } from './flat.js'
import { exportMemory, importMemory, listBackups, planImport, restoreBackup } from './transfer.js'
import { charLength, dayOf, nowIso, readJson } from './util.js'
import { diagnose } from './doctor.js'

const LABELS = { rule: '规则', preference: '偏好', decision: '决策', lesson: '踩坑', fact: '事实', project: '项目', digest: '会话' }

const USAGE = `用法：memory <子命令>

  init                     初始化记忆库（建目录、写单例、可选 git init）
  status                   条目统计、预算、待确认与冲突
  inspect                  注入块预览（带每段字符数）
  index                    重建 index.md
  list [kind]              列出条目
  get <id>                 打印一条记忆
  why <id>                 一条记忆的来历：provenance、审计事件
  recall <query>           关键词检索
  audit [n]                最近 n 条审计事件（默认 20）
  rules                    按优先级列出规则
  note <原话>              把一句话记成事实（confidence=stated）
  portrait [identity|user] [文本]  查看或重写「我是谁 / 用户」画像（≤250 / ≤350 字）
  confirm <id> [P0|P1|P2]  确认候选规则
  forget <id> [--hard]     归档或硬删除
  digest [--last]          查看最近一次会话摘要
  export [path]            导出可迁移包（默认 $DSH_HOME/memory-export-<host>-<ts>.tar.gz）
  import <path> [--dry-run] [--replace] [--local]
  backups                  列出备份
  restore <name>           从备份恢复
  doctor                   体检：坏文件、断链、超长、预算
  help
`

/** Split a raw command line into argv, honouring simple quotes. */
function splitArgs(rawInput) {
  const text = String(rawInput ?? '').trim()
  if (text === '') return []
  const out = []
  let current = ''
  let quote
  for (const char of text) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/u.test(char)) {
      if (current !== '') out.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current !== '') out.push(current)
  return out
}

/** Render one entry as plain text. */
function describe(entry) {
  const lines = [
    `${entry.id}  [${LABELS[entry.kind] ?? entry.kind}·${entry.status}${entry.priority === undefined ? '' : `·${entry.priority}`}]`,
    `标题：${entry.title}`,
    `摘要：${entry.summary}`,
    `置信：${entry.confidence}  作用域：${entry.scope}${entry.project === undefined ? '' : `  项目：${entry.project}`}`,
    `创建：${entry.created}  更新：${entry.updated}  引用：${entry.uses} 次  最近：${entry.lastAccess}`,
  ]
  if (entry.supersedes !== undefined) lines.push(`取代：${entry.supersedes}`)
  if (entry.supersededBy !== undefined) lines.push(`被取代：${entry.supersededBy}`)
  if (entry.provenance !== undefined) {
    const parts = []
    if (entry.provenance.session !== undefined) parts.push(`会话 ${entry.provenance.session}`)
    if (entry.provenance.turn !== undefined) parts.push(`第 ${entry.provenance.turn} 轮`)
    if (entry.provenance.quote !== undefined) parts.push(`原话「${entry.provenance.quote}」`)
    if (parts.length > 0) lines.push(`来历：${parts.join(' · ')}`)
  }
  if (entry.tags.length > 0) lines.push(`标签：${entry.tags.join(', ')}`)
  if (entry.body !== '') lines.push('', entry.body)
  return lines.join('\n')
}

/**
 * Run one CLI invocation.
 * @param {{ argv?: string[], rawInput?: string, env?: NodeJS.ProcessEnv, config?: any, host?: string }} options
 * @returns {Promise<{ kind: 'success'|'error', text: string }>}
 */
export async function runCli({ argv, rawInput, env = process.env, config: rawConfig = {}, host } = {}) {
  const args = argv ?? splitArgs(rawInput)
  const name = args[0]
  if (name === undefined || name === 'help' || name === '--help' || name === '-h') return { kind: 'success', text: USAGE }

  const config = resolveConfig(rawConfig)
  const paths = resolvePaths(config, env)
  const resolvedHost = host ?? process.env.DSH_MEMORY_HOST ?? 'local'
  const store = new MemoryStore({ paths, config, host: resolvedHost })
  const flush = async () => {
    store.flush()
    await store.git.flush()
  }

  try {
    if (name === 'init') {
      await store.init()
      await flush()
      return { kind: 'success', text: `记忆库已就绪：${paths.root}\n版本历史：${store.git.available ? 'git 可用' : '纯文件模式'}` }
    }

    await store.init()

    switch (name) {
      case 'status': {
        const status = store.status()
        const counts = KINDS.map(kind => `${LABELS[kind]} ${status.counts[kind] ?? 0}`).join(' · ')
        const rendered = renderBlock({
          identity: store.readSingleton('identity'),
          user: store.readSingleton('user'),
          entries: store.list(),
          total: store.list().length,
          cwd: process.cwd(),
          now: new Date(),
          budget: config.budget,
        })
        return {
          kind: 'success',
          text: [
            `记忆库：${status.root}`,
            `条目：${counts}`,
            `identity ${status.identityChars} 字 · user ${status.userChars} 字 · 注入预算 ${config.budget} 字（当前 ${rendered.ledger.budget.used}）`,
            `待确认：${status.candidates.length} 条 · 已取代：${status.superseded ?? 0} 条 · 归档：${status.archived} 条 · 冲突文件：${status.conflicts} 个`,
            `审计事件：${status.auditSeq} 条 · 版本历史：${status.git ? 'git 可用' : '纯文件模式'}`,
            `机器标识：${status.host}`,
            ...(status.warnings.length === 0 ? [] : [`告警：${status.warnings.length} 个文件未能解析（memory doctor 查看）`]),
          ].join('\n'),
        }
      }

      case 'inspect': {
        const rendered = renderBlock({
          identity: store.readSingleton('identity'),
          user: store.readSingleton('user'),
          entries: store.list(),
          total: store.list().length,
          cwd: args[1] ?? process.cwd(),
          now: new Date(),
          budget: config.budget,
        })
        return {
          kind: 'success',
          text: `${rendered.text}\n\n—— 台账预览：${rendered.ledger.blockChars} 字（预算 ${rendered.ledger.budget.total}），条目 ${rendered.ledger.entries.length} 个，截断 ${rendered.ledger.skipped.length} 个`,
        }
      }

      case 'index': {
        store.markIndexDirty()
        store.rebuildIndex()
        await flush()
        return { kind: 'success', text: `已重建 ${paths.index}` }
      }

      case 'list': {
        const kind = args[1]
        const entries = store.list(kind === undefined ? {} : { kind }).sort((left, right) => String(left.created).localeCompare(String(right.created)))
        if (entries.length === 0) return { kind: 'success', text: '没有条目。' }
        return {
          kind: 'success',
          text: entries.map(entry => `- ${entry.id}　[${LABELS[entry.kind] ?? entry.kind}·${entry.status}${entry.priority === undefined ? '' : `·${entry.priority}`}]　${entry.summary}`).join('\n'),
        }
      }

      case 'get':
      case 'why': {
        const entry = store.get(args[1])
        if (entry === undefined) return { kind: 'error', text: `没有这一条：${args[1] ?? '（缺少 id）'}` }
        if (name === 'why') {
          const events = store.readAudit().filter(event => event.id === entry.id)
          store.touch([entry.id])
          await flush()
          return {
            kind: 'success',
            text: [
              describe(entry),
              '',
              `文件：${entry.path}`,
              '',
              `审计事件（${events.length}）：`,
              ...events.map(event => `- ${event.at} ${event.type} @${event.host}${event.session === undefined ? '' : ` session:${event.session}`}${event.turn === undefined ? '' : ` turn:${event.turn}`}`),
            ].join('\n'),
          }
        }
        store.touch([entry.id])
        await flush()
        return { kind: 'success', text: describe(entry) }
      }

      case 'recall': {
        const query = args.slice(1).join(' ')
        if (query === '') return { kind: 'error', text: '需要一个关键词。' }
        const { searchEntries } = await import('./search.js')
        const hits = searchEntries(store, { query, limit: Number(config.recallLimit ?? 5) })
        if (hits.length === 0) return { kind: 'success', text: `没有命中「${query}」。` }
        return { kind: 'success', text: hits.map(hit => `${describe(hit.entry)}\n（匹配度 ${hit.score.toFixed(2)}）`).join('\n\n') }
      }

      case 'audit': {
        const limit = Number(args[1] ?? 20)
        const events = store.readAudit().slice(-Math.max(1, limit))
        if (events.length === 0) return { kind: 'success', text: '审计日志为空。' }
        return {
          kind: 'success',
          text: events.map(event => `${event.at}  ${event.type.padEnd(14)} ${event.id ?? ''} ${event.host ?? ''}`.trimEnd()).join('\n'),
        }
      }

      case 'rules': {
        const priorityOrder = { P0: 0, P1: 1, P2: 2 }
        const rules = store.list({ kind: 'rule' }).sort((left, right) => (priorityOrder[left.priority ?? 'P1'] ?? 1) - (priorityOrder[right.priority ?? 'P1'] ?? 1))
        if (rules.length === 0) return { kind: 'success', text: '还没有规则。' }
        return {
          kind: 'success',
          text: rules.map(rule => `- ${rule.id} [${rule.priority ?? 'P1'}·${rule.status}] ${rule.summary}`).join('\n'),
        }
      }

      case 'note': {
        const quote = args.slice(1).join(' ')
        if (quote === '') return { kind: 'error', text: '需要一段原话。' }
        const result = store.write({
          kind: 'fact',
          title: quote.slice(0, 24),
          summary: quote.slice(0, 50),
          body: quote,
          confidence: 'stated',
          tags: ['user-note'],
          provenance: { session: 'cli', quote },
        })
        if (!result.ok) return { kind: 'error', text: result.reason }
        await flush()
        return { kind: 'success', text: `已记下：${result.entry.id}` }
      }

      case 'portrait': {
        const target = args[1]
        if (target === undefined) {
          const identity = store.readSingleton('identity')
          const user = store.readSingleton('user')
          return {
            kind: 'success',
            text: [
              `我是谁（${charLength(identity)}/${store.portraitLimit('identity')} 字）：${identity === '' ? '（空）' : ''}`,
              identity === '' ? '' : identity,
              '',
              `用户（${charLength(user)}/${store.portraitLimit('user')} 字）：${user === '' ? '（空）' : ''}`,
              user === '' ? '' : user,
            ].filter((line, index) => line !== '' || index === 2).join('\n'),
          }
        }
        const text = args.slice(2).join(' ')
        const result = store.writePortrait(target, text)
        if (!result.ok) return { kind: 'error', text: `${result.code}：${result.reason}` }
        await flush()
        return { kind: 'success', text: `已更新 ${target}（${result.chars}/${result.limit} 字），下一轮注入生效。` }
      }

      case 'confirm': {
        const priority = args[2]
        const result = store.confirm(args[1], priority === undefined ? {} : { priority })
        if (!result.ok) return { kind: 'error', text: result.reason }
        await flush()
        return { kind: 'success', text: `已确认 ${result.entry.id}${result.entry.priority === undefined ? '' : `（${result.entry.priority}）`}，下一轮注入生效。` }
      }

      case 'forget': {
        const hard = args.includes('--hard')
        const result = store.forget(args[1], hard ? 'hard' : 'archive')
        if (!result.ok) return { kind: 'error', text: result.reason }
        await flush()
        return { kind: 'success', text: hard ? `已硬删除 ${args[1]}（墓碑可审计恢复）。` : `已归档 ${args[1]}。` }
      }

      case 'digest': {
        const digest = store.list({ kind: 'digest' }).sort((left, right) => String(left.created).localeCompare(String(right.created))).pop()
        if (digest === undefined) return { kind: 'success', text: '还没有会话摘要。' }
        return { kind: 'success', text: describe(digest) }
      }

      case 'export': {
        if (args.includes('--flat')) {
          const target = args.find(item => item !== 'export' && item !== '--flat')
          const flat = exportFlat({ store, paths, host: resolvedHost, target })
          await flush()
          return { kind: 'success', text: '已导出单文件：' + flat.path + '（' + flat.entries + ' 条，' + flat.bytes + ' 字节）' }
        }
        const target = args[1] ?? join(paths.home, `memory-export-${resolvedHost}-${nowIso().replace(/[:.]/gu, '-')}.tar.gz`)
        const result = await exportMemory({ store, paths, config, host: resolvedHost, target, includeLocal: args.includes('--local') })
        await flush()
        return { kind: result.ok ? 'success' : 'error', text: result.text }
      }

      case 'import': {
        const source = args[1]
        if (source === undefined) return { kind: 'error', text: '需要一个包路径。' }
        if (args.includes('--dry-run')) {
          const planned = await planImport({ store, paths, source })
          if (!planned.ok) return { kind: 'error', text: planned.text }
          const lines = planned.plan.steps.map(step => `- ${step.action.padEnd(13)} ${step.id} ${step.summary ?? ''}`)
          const singles = planned.plan.singletons.map(item => `- ${item.action.padEnd(13)} ${item.name}`)
          return { kind: 'success', text: [planned.text, '', ...lines, ...singles].join('\n') }
        }
        const result = await importMemory({
          store,
          paths,
          config,
          host: resolvedHost,
          source,
          mode: args.includes('--replace') ? 'replace' : 'merge',
          includeLocal: args.includes('--local'),
        })
        await flush()
        return { kind: result.ok ? 'success' : 'error', text: result.text }
      }

      case 'backups': {
        const backups = listBackups(paths)
        if (backups.length === 0) return { kind: 'success', text: '还没有备份。' }
        return { kind: 'success', text: backups.map(item => `- ${item.name}  ${item.reason ?? ''}  ${item.at ?? ''}`).join('\n') }
      }

      case 'restore': {
        const result = await restoreBackup({ store, paths, name: args[1] })
        await flush()
        return { kind: result.ok ? 'success' : 'error', text: result.text }
      }

      case 'doctor': {
        const { problems } = diagnose(store)
        const audits = store.readAudit()
        const lastEvent = audits[audits.length - 1]
        return {
          kind: problems.length === 0 ? 'success' : 'error',
          text: [
            `记忆库：${paths.root}`,
            `条目 ${store.entries.size} · 审计 ${audits.length} 条${lastEvent === undefined ? '' : `（最后 ${lastEvent.at}）`}`,
            `今日：${dayOf(new Date())} · 导出记录：${readJson(paths.syncState, {})?.lastExportAt ?? '无'}`,
            ...(problems.length === 0 ? ['', '没有发现问题。'] : ['', ...problems.map(problem => `- ${problem}`)]),
          ].join('\n'),
        }
      }

      default:
        return { kind: 'error', text: `未知子命令：${name}\n\n${USAGE}` }
    }
  } catch (error) {
    return { kind: 'error', text: `失败：${error instanceof Error ? error.message : String(error)}` }
  } finally {
    try {
      await flush()
    } catch {
      /* a shutdown write must not mask the real error */
    }
  }
}

/** Entry point for `node lib/cli.js …` and the linked binary. */
async function main() {
  const args = process.argv.slice(2)
  const result = await runCli({ argv: args })
  if (result.kind === 'error') {
    process.stderr.write(`${result.text}\n`)
    process.exitCode = 1
    return
  }
  process.stdout.write(`${result.text}\n`)
}

if (process.argv[1] !== undefined && /cli\.js$/u.test(process.argv[1])) await main()

