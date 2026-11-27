/**
 * Flat single-file export: one markdown file any model can read (design §9.2
 * `--flat`). No manifest, no tar, no checksums — meant for handing memories to
 * another assistant by hand.
 * @module dsh-memory/flat
 */

import { statSync } from 'node:fs'
import { join } from 'node:path'

import { KINDS } from './paths.js'
import { listConflictFiles } from './conflicts.js'
import { nowIso, writeTextAtomic } from './util.js'

const TITLES = Object.freeze({
  rule: '硬规则',
  preference: '偏好',
  decision: '决策',
  lesson: '教训',
  fact: '事实',
  project: '项目',
  digest: '会话摘要',
})

/** `20261127-101500` in local time, for filenames. */
function stamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/**
 * Write every memory into one markdown file.
 * @param {{store: any, paths: any, host: string, target?: string}} options
 * @returns {{ok: boolean, path: string, entries: number, bytes: number}}
 */
export function exportFlat({ store, paths, host, target }) {
  const at = nowIso()
  const file = target ?? join(paths.home, `memory-flat-${host}-${stamp()}.md`)
  const entries = store.list().filter(entry => entry.scope !== 'local')
  const lines = [
    `<!-- dsh-memory flat export host=${host} at=${at} entries=${entries.length} -->`,
    '# 长期记忆（扁平导出）',
    '',
    '这是 dsh-memory 的单文件导出：每一条都能被任何模型直接读懂，没有清单文件、没有压缩包。',
    '',
    '## 我是谁',
    '',
    store.readSingleton('identity').trim() || '（未设置）',
    '',
    '## 用户',
    '',
    store.readSingleton('user').trim() || '（未设置）',
  ]

  for (const kind of KINDS) {
    const mine = entries.filter(entry => entry.kind === kind)
    if (mine.length === 0) continue
    lines.push('', `## ${TITLES[kind]}（${mine.length} 条）`)
    for (const entry of mine) {
      const tag = [entry.priority, entry.status !== 'active' ? entry.status : undefined]
        .filter(Boolean)
        .join(' ')
      lines.push('', `### ${entry.title}${tag === '' ? '' : ` [${tag}]`}（${entry.id}）`, '', entry.summary)
      if (entry.body !== undefined && entry.body.trim() !== '') lines.push('', entry.body.trim())
    }
  }

  const conflicts = listConflictFiles(paths)
  if (conflicts.length > 0) {
    lines.push('', `## 待裁决冲突（${conflicts.length} 个，解决前不会注入）`)
    for (const conflict of conflicts) lines.push(`- ${conflict.id} @ ${conflict.host}`)
  }

  writeTextAtomic(file, `${lines.join('\n')}\n`)
  return { ok: true, path: file, entries: entries.length, bytes: statSync(file).size }
}
