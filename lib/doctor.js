/**
 * The memory-base health check shared by `memory doctor` and `/memory doctor`.
 *
 * Everything here is read-only: it reports what a human should fix, and never
 * "repairs" a file behind their back (the design tolerates hand edits).
 * @module dsh-memory/doctor
 */

import { charLength } from './util.js'
import { entryBodySha } from './store.js'

/** Audit event types that record the body hash of what they wrote. */
const EDITING_EVENTS = new Set(['write', 'supersede', 'conflict_resolve', 'import'])

/** Last body hash the audit remembers for one entry. */
function lastRecordedSha(audit, id) {
  for (let index = audit.length - 1; index >= 0; index--) {
    const event = audit[index]
    if (event.id !== id || !EDITING_EVENTS.has(event.type)) continue
    const sha = event.data?.bodySha
    if (typeof sha === 'string') return sha
  }
  return undefined
}

/**
 * Report everything wrong with a memory base.
 * @param {import('./store.js').MemoryStore} store
 * @returns {{ problems: string[], info: string[] }}
 */
export function diagnose(store) {
  const problems = []
  const info = []

  for (const warning of store.warnings) {
    problems.push(`坏文件：${warning.path}（${warning.message}）`)
  }

  const audit = store.readAudit()
  for (const entry of store.entries.values()) {
    if (entry.supersededBy !== undefined && store.get(entry.supersededBy) === undefined) {
      problems.push(`断链：${entry.id} → ${entry.supersededBy}`)
    }
    if (entry.supersedes !== undefined && store.get(entry.supersedes) === undefined) {
      problems.push(`断链：${entry.id} ← ${entry.supersedes}`)
    }
    if (entry.status === 'active' && entry.kind === 'rule' && entry.priority === undefined) {
      problems.push(`无优先级规则：${entry.id}`)
    }
    if (entry.kind === 'rule' && entry.status !== 'candidate' && entry.priority !== undefined
      && charLength(entry.summary) > 120) {
      problems.push(`规则超长：${entry.id}`)
    }
    const recorded = lastRecordedSha(audit, entry.id)
    if (recorded !== undefined && recorded !== entryBodySha(entry)) {
      // The body on disk no longer matches the write the audit witnessed. That is
      // allowed (hand edits are first-class) but it must be visible, not silent.
      problems.push(`外部修改：${entry.id}（正文与审计记录不一致，注入与检索照常使用当前文件）`)
    }
  }

  const identityChars = charLength(store.readSingleton('identity'))
  const userChars = charLength(store.readSingleton('user'))
  if (identityChars > 250) problems.push(`identity.md 超过 250 字（${identityChars}）`)
  if (userChars > 350) problems.push(`user.md 超过 350 字（${userChars}）`)

  const p0 = store.list({ kind: 'rule' }).filter(rule => rule.priority === 'P0' && rule.status === 'active')
  const p0Chars = p0.reduce((sum, rule) => sum + charLength(rule.summary), 0)
  if (p0Chars > 300) problems.push(`P0 规则合计 ${p0Chars} 字，超过 300 字预算`)

  info.push(`条目 ${store.list().length} 条 · 审计 ${audit.length} 条 · 冲突 ${store.status().conflicts} 个`)
  info.push(`identity ${identityChars}/250 字 · user ${userChars}/350 字 · P0 ${p0Chars}/300 字`)
  return { problems, info }
}
