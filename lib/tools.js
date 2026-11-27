/**
 * The model-facing tool surface: write, recall, get, digest, supersede, forget,
 * status, and confirm. Every tool goes through the store so the gates, the
 * audit trail, and the derived index stay authoritative.
 * @module dsh-memory/tools
 */

import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import { isSubagent, sessionIdOf } from './lifecycle.js'
import { KINDS } from './paths.js'
import { relativePath } from './render.js'
import { searchEntries } from './search.js'
import { charLength, clamp, errorMessage, truncateChars, lossless } from './util.js'

/** Recall result budget: five entries of at most 300 characters each. */
const RECALL_LIMIT = 5
const RECALL_BODY = 300
/** Hard ceiling for one recall answer (design §7: full text goes through memory_get). */
const RECALL_OUTPUT = 1500
/** Status counts render as one compact line per kind. */
const KIND_LABELS = Object.freeze({
  rule: '规则',
  preference: '偏好',
  decision: '决策',
  lesson: '教训',
  fact: '事实',
  project: '项目',
  digest: '会话摘要',
})

/** Output schema shared by every tool: a plain JSON object. */
const OUTPUT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: true })

/** Render a value as one text block. */
function renderText(text) {
  return [{ type: 'text', text }]
}

/** Describe the write target for the audit trail. */
function provenanceOf(agent, extra) {
  const session = sessionIdOf(agent)
  return {
    session,
    turn: extra?.turn,
    quote: extra?.quote,
    agent: isSubagent(agent) ? 'sub' : 'main',
  }
}

/** Resolve a memory-relative path safely. */
function resolveInside(root, candidate) {
  const absolute = resolve(root, candidate)
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  if (absolute !== root && !absolute.startsWith(prefix)) return undefined
  return absolute
}

/**
 * Register the memory tools.
 * @param {any} ctx - host context (tool service available).
 * @param {object} deps - dependencies.
 * @param {import('./store.js').MemoryStore} deps.store - the memory base.
 * @param {Record<string, string>} deps.paths - resolved layout.
 * @param {Record<string, unknown>} deps.config - resolved config.
 * @param {{ turnOf?: Function }} [deps.lifecycle] - lifecycle hooks.
 */
export function registerTools(ctx, { store, paths, config, lifecycle, ensureReady }) {
  /** Register one definition, making sure the memory base is loaded first. */
  const register = (definition) => {
    const run = definition.execute
    ctx.tools.register({
      ...definition,
      execute: async (args, exec) => {
        await ensureReady?.()
        // Tool results must survive a JSON round trip byte for byte; a stray
        // `undefined` (an unread sync-state file, say) rejects the whole call.
        return lossless(await run(args, exec))
      },
    })
  }

  const defaultLimit = clamp(Number(config.recallLimit ?? RECALL_LIMIT) || RECALL_LIMIT, 1, 20)

  register({
    name: 'memory_write',
    description: 'Write one long-term memory entry (rule / preference / decision / lesson / fact / project / digest). '
      + 'Rules are saved as candidates and only join the injected block after the user confirms them. '
      + 'project entries are keyed by the session working directory and digest entries by the session, so writing '
      + 'again updates that one entry instead of creating another. Returns the new id — quote it when you tell the user.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...KINDS], description: 'Which memory class this belongs to.' },
        title: { type: 'string', description: 'Short title (≤ 40 characters).' },
        summary: { type: 'string', description: 'One-line statement (≤ 50 characters); this is what gets injected.' },
        body: { type: 'string', description: 'Optional detail (≤ 4000 characters), fetched with memory_get only.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags for recall.' },
        confidence: { type: 'string', enum: ['stated', 'observed', 'inferred'], description: 'How sure the source is; default stated.' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'], description: 'Rules only: P0 red lines, P1 normal, P2 index-only.' },
        scope: { type: 'string', enum: ['global', 'local'], description: 'local entries never inject and never export.' },
        supersedes: { type: 'string', description: 'Optional id of the entry this one replaces.' },
      },
      required: ['kind', 'title', 'summary'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args, exec) => {
      const agent = exec?.agent
      const projectPath = cwdOf(agent)
      const session = sessionIdOf(agent)
      const provenance = provenanceOf(agent, { turn: lifecycle?.turnOf?.(agent) })

      if (args.kind === 'project') {
        const updated = upsertProject(store, args, projectPath, provenance)
        if (updated) return updated
      }
      if (args.kind === 'digest') {
        const updated = upsertDigest(store, args, session, provenance)
        if (updated) return updated
      }

      const result = store.write({
        kind: args.kind,
        title: args.title,
        summary: args.summary,
        body: args.body ?? '',
        tags: args.tags ?? [],
        confidence: args.confidence,
        priority: args.priority,
        scope: args.scope,
        project: args.kind === 'project' ? projectPath : undefined,
        provenance,
        supersedes: args.supersedes,
      })
      if (!result.ok) {
        return {
          ok: false,
          code: result.code,
          text: `未写入（${result.code}）：${result.reason}`,
        }
      }
      if (result.entry.status === 'candidate') {
        lifecycle?.notifyCandidates?.()
      }
      const entry = result.entry
      const note = entry.status === 'candidate' ? '，待用户确认后才注入' : ''
      const warn = result.warnings?.length ? `\n注意：${result.warnings.join('；')}` : ''
      return {
        ok: true,
        id: entry.id,
        kind: entry.kind,
        status: entry.status,
        path: relativePath(entry),
        text: `已写入 ${entry.id}（${KIND_LABELS[entry.kind]}·${entry.status}${note}）：${entry.summary}${warn}`,
      }
    },
  })

  register({
    name: 'memory_recall',
    description: 'Search long-term memory and return short summaries with ids. Use it before asking the user to '
      + 'repeat something, or when a task touches past decisions, lessons, or project state. Full text needs memory_get.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or a question; Chinese and English both work.' },
        kind: { type: 'string', enum: [...KINDS], description: 'Optional kind filter.' },
        tag: { type: 'string', description: 'Optional tag filter.' },
        limit: { type: 'number', description: 'Max entries (default 5, max 20).' },
        include_archived: { type: 'boolean', description: 'Also search archived and superseded entries.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      const limit = clamp(Number(args.limit ?? defaultLimit) || defaultLimit, 1, 20)
      const scored = searchEntries(store, {
        query: String(args.query),
        kind: args.kind,
        tag: args.tag,
        limit,
        includeArchived: args.include_archived === true,
      })

      if (scored.length === 0) {
        return { ok: true, count: 0, text: `没有命中「${truncateChars(String(args.query), 40)}」的记忆。可换关键词，或先写一条。` }
      }
      store.touch(scored.map(hit => hit.entry.id))
      const header = `命中 ${scored.length} 条（用 memory_get 取全文）：`
      const lines = []
      let spent = charLength(header)
      let shortened = false
      for (const [index, { entry, score }] of scored.entries()) {
        const mark = entry.status === 'candidate' ? '（待确认）' : ''
        const body = truncateChars(entry.body.replace(/\s+/gu, ' ').trim(), RECALL_BODY)
        const head = `${index + 1}. ${entry.id} [${KIND_LABELS[entry.kind]}]${mark} ${entry.summary}\n   路径 ${relativePath(entry)} · 相关度 ${score.toFixed(2)}`
        // Summaries are the point of recall; bodies are a bonus that may not push
        // the answer past the ceiling.
        const withBody = body === '' ? head : `${head}\n   ${body}`
        if (spent + charLength(withBody) + 1 <= RECALL_OUTPUT) {
          spent += charLength(withBody) + 1
          lines.push(withBody)
          continue
        }
        if (spent + charLength(head) + 1 <= RECALL_OUTPUT) {
          spent += charLength(head) + 1
          lines.push(head)
          shortened = true
          continue
        }
        shortened = true
        break
      }
      if (shortened) lines.push('（其余内容已省略，用 memory_get <id> 取全文）')
      return {
        ok: true,
        count: scored.length,
        ids: scored.map(hit => hit.entry.id),
        text: `${header}\n${lines.join('\n')}`,
      }
    },
  })

  register({
    name: 'memory_get',
    description: 'Read one memory entry in full, by id or by path relative to the memory root (e.g. identity.md or rules/r-xxx.md).',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Entry id, e.g. r-2026-11-26-a1b2.' },
        path: { type: 'string', description: 'Path relative to the memory root.' },
      },
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      if (typeof args.id === 'string' && args.id !== '') {
        const entry = store.get(args.id)
        if (!entry) return { ok: false, text: `没有条目 ${args.id}。用 memory_recall 先找 id。` }
        store.touch([entry.id])
        store.flush()
        const lines = [
          `# ${entry.title}`,
          `id: ${entry.id}`,
          `kind: ${entry.kind} · status: ${entry.status} · confidence: ${entry.confidence}`,
        ]
        if (entry.priority) lines.push(`priority: ${entry.priority}`)
        if (entry.scope) lines.push(`scope: ${entry.scope}`)
        lines.push(`created: ${entry.created} · updated: ${entry.updated}`)
        if (entry.tags.length > 0) lines.push(`tags: ${entry.tags.join(', ')}`)
        if (entry.supersedes) lines.push(`supersedes: ${entry.supersedes}`)
        if (entry.supersededBy) lines.push(`superseded_by: ${entry.supersededBy}`)
        lines.push('', `**${entry.summary}**`, '', entry.body === '' ? '_（无正文）_' : entry.body)
        return { ok: true, id: entry.id, kind: entry.kind, status: entry.status, text: lines.join('\n') }
      }
      if (typeof args.path === 'string' && args.path !== '') {
        const absolute = resolveInside(paths.root, args.path)
        if (absolute === undefined) return { ok: false, text: `路径必须位于记忆库内（${paths.root}）。` }
        try {
          const text = readFileSync(absolute, 'utf8')
          return { ok: true, path: args.path, chars: charLength(text), text }
        } catch (error) {
          return { ok: false, text: `读取失败：${errorMessage(error)}` }
        }
      }
      return { ok: false, text: '需要 id 或 path 之一。' }
    },
  })

  register({
    name: 'memory_digest',
    description: 'Write or update this session\'s digest (what we did, the conclusion, and where to continue). '
      + 'One digest per session: calling again updates the same entry. Write it before the session ends.',
    parameters: {
      type: 'object',
      properties: {
        what: { type: 'string', description: 'What was done, one or two sentences.' },
        conclusion: { type: 'string', description: 'The conclusion or decision reached.' },
        next: { type: 'string', description: 'Where the next session should start.' },
      },
      required: ['what'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args, exec) => {
      const agent = exec?.agent
      const session = sessionIdOf(agent)
      const summary = `${String(args.what).trim()}`
      const body = [
        args.conclusion ? `结论：${String(args.conclusion).trim()}` : '',
        args.next ? `下次继续：${String(args.next).trim()}` : '',
      ].filter(Boolean).join('\n')
      const existing = store.list({ kind: 'digest' }).find(entry => entry.provenance?.session === session)
      if (existing) {
        const patch = {
          title: existing.title,
          summary: truncateChars(summary, 50),
          body,
        }
        const result = store.supersede(existing.id, { ...patch, reason: 'digest update' })
        if (!result.ok) return { ok: false, text: `未更新会话摘要：${result.reason}` }
        return {
          ok: true,
          id: result.entry.id,
          supersedes: existing.id,
          text: `已更新本会话摘要（${result.entry.id}）：${result.entry.summary}`,
        }
      }
      const result = store.write({
        kind: 'digest',
        title: `会话 ${session.slice(-8)}`,
        summary: truncateChars(summary, 50),
        body,
        tags: [],
        confidence: 'observed',
        provenance: provenanceOf(agent, { turn: lifecycle?.turnOf?.(agent) }),
      })
      if (!result.ok) return { ok: false, text: `未写入会话摘要（${result.code}）：${result.reason}` }
      return { ok: true, id: result.entry.id, text: `已写入会话摘要（${result.entry.id}）：${result.entry.summary}` }
    },
  })

  register({
    name: 'memory_portrait',
    description: 'Rewrite one of the two portrait documents that are injected at the top of every turn: '
      + '"identity"（我是谁：我是怎样的助手、用什么口吻）or "user"（用户是谁：称呼、职业、技术栈、重要偏好）。'
      + 'Pass the whole text, not a fragment: it replaces the document. Keep it to stable, long-lived facts — '
      + `details belong in memory_write as fact/preference entries. Limits: identity ${store.portraitLimit('identity')} chars, user ${store.portraitLimit('user')} chars.`,
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['identity', 'user'], description: 'Which portrait to replace.' },
        text: {
          type: 'string',
          description: 'The complete new text. Plain prose or short lines; no headings, no frontmatter. '
            + 'An empty string clears the document.',
        },
      },
      required: ['target', 'text'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      const result = store.writePortrait(args.target, args.text)
      if (!result.ok) return { ok: false, text: `未更新画像（${result.code}）：${result.reason}` }
      const title = result.name === 'user' ? '用户' : '我是谁'
      return {
        ok: true,
        name: result.name,
        chars: result.chars,
        limit: result.limit,
        text: `已更新「${title}」（${result.chars}/${result.limit} 字），下一轮注入生效。`,
      }
    },
  })

  register({
    name: 'memory_supersede',
    description: 'Replace an existing entry with an updated version: the old one becomes superseded, the new one links '
      + 'back to it. Use this instead of writing a near-duplicate.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Entry id to replace.' },
        summary: { type: 'string', description: 'New one-line statement (≤ 50 characters).' },
        body: { type: 'string', description: 'New body; omitted keeps the old body.' },
        title: { type: 'string', description: 'New title; omitted keeps the old title.' },
        reason: { type: 'string', description: 'Why the old entry no longer holds.' },
      },
      required: ['id', 'reason'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      const result = store.supersede(args.id, {
        summary: args.summary,
        body: args.body,
        title: args.title,
        reason: args.reason,
      })
      if (!result.ok) return { ok: false, text: `未替换（${result.code}）：${result.reason}` }
      return {
        ok: true,
        id: result.entry.id,
        supersedes: result.previous.id,
        text: `已用 ${result.entry.id} 取代 ${result.previous.id}：${result.entry.summary}`,
      }
    },
  })

  register({
    name: 'memory_forget',
    description: 'Remove one entry. mode=archive keeps it reversible and searchable; mode=hard deletes the file and '
      + 'leaves a tombstone so an import cannot resurrect it.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Entry id.' },
        mode: { type: 'string', enum: ['archive', 'hard'], description: 'archive (default) or hard.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      const result = store.forget(args.id, args.mode === 'hard' ? 'hard' : 'archive')
      if (!result.ok) return { ok: false, text: `未删除（${result.code}）：${result.reason}` }
      return {
        ok: true,
        id: result.entry.id,
        mode: result.mode,
        text: result.mode === 'hard'
          ? `已硬删 ${result.entry.id}（留墓碑，导入不会复活）。`
          : `已归档 ${result.entry.id}（可 restore，不注入）。`,
      }
    },
  })

  register({
    name: 'memory_status',
    description: 'Report memory health: counts per kind, candidates waiting for confirmation, conflicts, budget usage, '
      + 'git availability, and the last import.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async () => {
      const status = store.status()
      const total = Number(config.budget ?? 3200)
      const pendingByKind = new Map()
      for (const candidate of status.candidates ?? []) {
        pendingByKind.set(candidate.kind, (pendingByKind.get(candidate.kind) ?? 0) + 1)
      }
      const counts = KINDS.map((kind) => {
        const pending = pendingByKind.get(kind) ?? 0
        const total = status.counts[kind] ?? 0
        // Counts include candidates; say so rather than letting a pending rule
        // read as an active one.
        return `${KIND_LABELS[kind]} ${total}` + (pending > 0 ? `（其中 ${pending} 条待确认）` : '')
      }).join(' · ')
      const lines = [
        `记忆库：${status.root}`,
        `版本历史：${status.git ? 'git 可用' : '无（纯文件模式）'}`,
        `条目：${counts}`,
        `画像：我是谁 ${charLength(store.readSingleton('identity'))}/${store.portraitLimit('identity')} 字 · 用户 ${charLength(store.readSingleton('user'))}/${store.portraitLimit('user')} 字`,
        `预算：${total} 字（注入块与用量见台账）`,
        `已取代：${status.superseded ?? 0} 条`,
        `待确认规则：${status.candidates.filter(entry => entry.kind === 'rule').length} 条`,
        `冲突文件：${status.conflicts}`,
      ]
      if (status.candidates.length > 0) {
        lines.push('', '待确认：')
        for (const candidate of status.candidates.slice(0, 10)) {
          lines.push(`- ${candidate.id} [${KIND_LABELS[candidate.kind]}] ${candidate.summary}`)
        }
      }
      if (status.syncState?.lastExportAt) lines.push('', `上次导出：${status.syncState.lastExportAt}`)
      if (status.syncState?.lastImportAt) lines.push(`上次导入：${status.syncState.lastImportAt}`)
      return { ok: true, ...status, text: lines.join('\n') }
    },
  })

  register({
    name: 'memory_confirm',
    description: 'Confirm a candidate entry so it takes effect: rules start being injected, decisions lose the '
      + 'pending mark. Only call this after the user explicitly agrees to the rule.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Candidate entry id.' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'], description: 'Rules only: set the priority while confirming.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: (args, value) => renderText(value.text) },
    execute: async (args) => {
      const result = store.confirm(args.id, { priority: args.priority })
      if (!result.ok) return { ok: false, text: `未确认（${result.code}）：${result.reason}` }
      const entry = result.entry
      return {
        ok: true,
        id: entry.id,
        status: entry.status,
        text: `已确认 ${entry.id}（${KIND_LABELS[entry.kind]}${entry.priority ? ` ${entry.priority}` : ''}）：${entry.summary}`,
      }
    },
  })
}


/** Session working directory, when the header carries one. */
function cwdOf(agent) {
  const cwd = agent?.session?.meta?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/** Update the project entry that belongs to this cwd, if it exists. */
function upsertProject(store, args, projectPath, provenance) {
  const candidates = store.list({ kind: 'project' })
  const target = candidates.find(entry => projectPath !== undefined && (entry.project ?? entry.path) === projectPath)
  if (!target) return undefined
  const patch = {
    summary: truncateChars(String(args.summary).trim(), 50),
    body: args.body,
    reason: 'project upsert',
  }
  const result = store.supersede(target.id, patch)
  if (!result.ok) return { ok: false, text: `项目记忆未更新（${result.code}）：${result.reason}` }
  return {
    ok: true,
    id: result.entry.id,
    supersedes: target.id,
    path: relativePath(result.entry),
    text: `已更新项目记忆 ${result.entry.id}（取代 ${target.id}）：${result.entry.summary}`,
  }
}

/** Update this session's digest entry, if one already exists. */
function upsertDigest(store, args, session, provenance) {
  const existing = store.list({ kind: 'digest' }).find(entry => entry.provenance?.session === session)
  if (!existing) return undefined
  const result = store.supersede(existing.id, {
    summary: truncateChars(String(args.summary).trim(), 50),
    body: args.body,
    reason: 'digest upsert',
  })
  if (!result.ok) return { ok: false, text: `会话摘要未更新（${result.code}）：${result.reason}` }
  return {
    ok: true,
    id: result.entry.id,
    supersedes: existing.id,
    text: `已更新会话摘要 ${result.entry.id}（取代 ${existing.id}）：${result.entry.summary}`,
  }
}

