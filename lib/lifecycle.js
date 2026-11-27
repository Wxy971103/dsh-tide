/**
 * Session lifecycle: inject the memory block when a session starts, keep one
 * ledger file per turn, re-inject when the block changed, and project the small
 * AGENTS.md region. Failures stay visible — a broken injection must never look
 * like an empty memory.
 * @module dsh-memory/lifecycle
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { renderBlock } from './render.js'
import { charLength, errorMessage, nowIso, readTextOrUndefined, sha256, writeJson, writeTextAtomic } from './util.js'

/** Marker lines of the AGENTS.md region. */
/** Kept as `dsh-memory` on purpose: existing AGENTS.md files already carry this
 * marker, and findRegion() must keep recognising them. */
const BEGIN = '<!-- dsh-memory:begin v1 sha='
const END = '<!-- dsh-memory:end -->'

/** `true` when the agent is a delegated sub-session (probe-verified shape). */
/**
 * Every injected message needs its own id: the durable inbox rejects a second
 * message with an id that is still pending, and an undefined id counts as one
 * shared id ("message \"undefined\" is already pending").
 * @param {string} session - session id the injection belongs to.
 * @param {number} turn - turn this injection is meant for.
 * @returns {string} a fresh, unique message id.
 */
function injectedId(session, turn) {
  return `memory-${session}-${turn}-${randomUUID()}`
}

export function isSubagent(agent) {
  const header = agent?.session?.meta
  if (!header || typeof header !== 'object') return false
  if (header.parentSession !== undefined && header.parentSession !== null && header.parentSession !== '') return true
  if (header.origin === 'subagent') return true
  if (Number.isFinite(header.delegationDepth) && Number(header.delegationDepth) > 0) return true
  return false
}

/** Session id of an agent, or `unknown`. */
export function sessionIdOf(agent) {
  const id = agent?.session?.id ?? agent?.session?.meta?.id
  return typeof id === 'string' && id !== '' ? id : 'unknown'
}

/** Drives injection, the ledger, and the AGENTS.md projection. */
export class MemoryLifecycle {
  /**
   * @param {object} options - dependencies.
   * @param {import('./store.js').MemoryStore} options.store - the memory base.
   * @param {Record<string, string>} options.paths - resolved layout.
   * @param {Record<string, unknown>} options.config - resolved config.
   * @param {(agent: any) => number} [options.turnOf] - current turn number.
   * @param {{ warn?: Function, info?: Function }} [options.logger] - logger.
   */
  constructor({ store, paths, config, turnOf, logger }) {
    this.store = store
    this.paths = paths
    this.config = config
    this.turnOf = turnOf
    this.logger = logger
    this.lastSha = new Map()
    /** Session → rule ids the budget has already demoted to the index. */
    this.pinned = new Map()
    this.agentsTimer = undefined
    this.disposers = []
  }

  /** Wire the host hooks. */
  attach(ctx) {
    this.disposers.push(ctx.on('agent/created', (payload) => {
      const agent = payload?.agent
      if (!agent) return
      // A serial event must not block on the agent becoming idle.
      void this.onSessionStart(agent, payload?.source).catch((error) => {
        this.logger?.warn?.(`记忆注入失败：${errorMessage(error)}`)
      })
    }))
    this.disposers.push(ctx.on('agent/turn-stopping', (payload) => {
      const agent = payload?.agent
      if (!agent) return
      void this.onTurnEnd(agent).catch((error) => {
        this.logger?.warn?.(`记忆更新检查失败：${errorMessage(error)}`)
      })
    }))
    this.cleanupLedger()
  }

  /** Release timers and listeners. */
  dispose() {
    for (const dispose of this.disposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* already gone */
      }
    }
    if (this.agentsTimer !== undefined) {
      clearTimeout(this.agentsTimer)
      this.agentsTimer = undefined
      // A shutdown should not lose a projection that was still inside its debounce
      // window; the file is idempotent, so writing it now is always safe.
      if (this.agentsTarget !== undefined) {
        try {
          this.project(this.agentsTarget)
        } catch {
          /* the process is leaving; a failed projection must not block shutdown */
        }
      }
    }
    this.agentsTarget = undefined
    this.lastSha.clear()
  }

  /** Decide whether a session start should inject, and do it. */
  async onSessionStart(agent, source) {
    if (isSubagent(agent) && this.config.injectSubagents !== true) return
    if (source === 'compact' && this.config.reinjectOnCompact === false) return
    // A session start precedes the first turn, so the block belongs to the turn
    // that is about to run, not to the one that just ended.
    await this.inject(agent, { source, turn: this.currentTurn(agent) + 1, prefix: '' })
    this.scheduleAgentsFile(this.cwdOf(agent))
  }

  /** Re-inject at the end of a turn when the block changed. */
  async onTurnEnd(agent) {
    if (isSubagent(agent) && this.config.injectSubagents !== true) return
    if (this.awaitingUser(agent)) return
    // AGENTS.md mirrors the memory base for other tools, so it has to follow the
    // same changes the block follows — not just session starts and shutdowns.
    this.scheduleAgentsFile(this.cwdOf(agent))
    if (this.config.reinjectOnChange === false) return
    const rendered = this.renderFor(agent)
    const session = sessionIdOf(agent)
    if (this.lastSha.get(session) === rendered.ledger.blockSha) return
    await this.inject(agent, {
      source: 'turn-end',
      // The block lands at the start of the next turn, so the ledger records the
      // turn it will actually appear in (and never overwrites this turn's record).
      turn: this.currentTurn(agent) + 1,
      prefix: '（记忆更新；仍不得覆盖用户当前指令）\n',
      rendered,
    })
  }

  /** Render the block for one agent. */
  renderFor(agent) {
    this.store.refresh()
    const cwd = this.cwdOf(agent)
    const entries = [...this.store.entries.values()]
    const session = sessionIdOf(agent)
    const rendered = renderBlock({
      identity: this.store.readSingleton('identity'),
      user: this.store.readSingleton('user'),
      entries,
      total: entries.filter(entry => !entry.archived).length,
      cwd,
      portrait: { identity: this.store.portraitLimit('identity'), user: this.store.portraitLimit('user') },
      budget: this.config.budget,
      pinned: this.pinned.get(session),
    })
    // Remember what the budget pushed into the index: an entry demoted once stays
    // demoted for this session, so the block cannot flap between P1 and P2.
    const demoted = rendered.ledger.demoted ?? []
    if (demoted.length > 0) {
      const pinned = this.pinned.get(session) ?? new Set()
      for (const id of demoted) pinned.add(id)
      this.pinned.set(session, pinned)
    }
    return rendered
  }

  /**
   * Inject one block and record it in the ledger.
   * @param {any} agent - the target agent.
   * @param {{ source: string, turn: number, prefix?: string, rendered?: { text: string, ledger: any } }} options
   */
  async inject(agent, { source, turn, prefix = '', rendered = undefined }) {
    const session = sessionIdOf(agent)
    try {
      const block = rendered ?? this.renderFor(agent)
      const text = `${prefix}${block.text}`
      agent.inject({
        id: injectedId(session, turn),
        content: [{ type: 'text', text }],
        source: { kind: 'memory', version: 1 },
      })
      this.lastSha.set(session, block.ledger.blockSha)
      this.writeLedger(session, turn, {
        v: 1,
        session,
        turn,
        at: nowIso(),
        channel: 'agent.inject',
        source,
        reason: source,
        budget: block.ledger.budget,
        entries: block.ledger.entries,
        skipped: block.ledger.skipped,
        blockSha: prefix === '' ? block.ledger.blockSha : sha256(text),
        blockChars: charLength(text),
      })
      this.store.flush()
    } catch (error) {
      const reason = errorMessage(error)
      this.writeLedger(session, turn, {
        v: 1,
        session,
        turn,
        at: nowIso(),
        channel: 'agent.inject',
        error: reason,
      }, `error-${Date.now()}`)
      // Never swallow: the model must see that memory is missing this turn.
      try {
        agent.inject({
          id: injectedId(session, turn),
          content: [{ type: 'text', text: `⚠️ 记忆注入失败：${reason}。本轮按无记忆状态工作。` }],
          source: { kind: 'memory', version: 1, error: true },
        })
      } catch (nested) {
        this.logger?.warn?.(`记忆告警注入也失败：${errorMessage(nested)}`)
      }
      throw error
    }
  }

  /** Write one ledger file, best effort. */
  writeLedger(session, turn, record, name) {
    try {
      const dir = join(this.paths.runs, session)
      const file = join(dir, `${name ?? `turn-${String(Math.max(0, turn)).padStart(3, '0')}`}.json`)
      writeJson(file, record)
    } catch (error) {
      this.logger?.warn?.(`台账写入失败：${errorMessage(error)}`)
    }
  }

  /** Turn number of the agent's current turn, or 0 when unknown. */
  currentTurn(agent) {
    try {
      const turn = this.turnOf?.(agent)
      if (Number.isFinite(turn)) return Number(turn)
    } catch {
      /* fall through */
    }
    return 0
  }

  /** Does the session still owe an answer to the last user message? */
  /**
   * Whether the session is parked on the human. `turn-stopping` fires while the
   * agent still reports `running`, so treating that as "the user is waiting for
   * an answer" made every turn-end injection a silent no-op.
   */
  awaitingUser(agent) {
    try {
      return agent.status === 'waiting'
    } catch {
      return false
    }
  }

  /** The session working directory, when the header carries one. */
  cwdOf(agent) {
    const header = agent?.session?.meta
    const cwd = header?.cwd
    return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
  }

  /** Debounced AGENTS.md projection. */
  scheduleAgentsFile(cwd) {
    if (this.config.agentsFile === 'off' || this.config.agentsFile === undefined) return
    const target = this.agentsPath(cwd)
    if (target === undefined) return
    this.agentsTarget = target
    if (this.agentsTimer !== undefined) clearTimeout(this.agentsTimer)
    this.agentsTimer = setTimeout(() => {
      this.agentsTimer = undefined
      try {
        this.project(target)
      } catch (error) {
        this.logger?.warn?.(`AGENTS.md 投影失败：${errorMessage(error)}`)
      }
    }, Math.max(0, Number(this.config.agentsMdDebounceMs ?? 5000)))
    this.agentsTimer.unref?.()
  }

  /** AGENTS.md location for the configured mode. */
  agentsPath(cwd) {
    if (this.config.agentsFile === 'project') {
      return typeof cwd === 'string' && cwd !== '' ? join(cwd, 'AGENTS.md') : undefined
    }
    return join(this.paths.home, 'AGENTS.md')
  }

  /**
   * Rewrite the generated region, refusing to touch a hand-edited one.
   * @param {string} path - the AGENTS.md file.
   */
  project(path) {
    const existing = readTextOrUndefined(path) ?? ''
    // Hash exactly what gets written: findRegion() verifies the trimmed region,
    // so hashing untrimmed text would invalidate our own block on the next pass.
    const inner = this.agentsContent().replace(/\s+$/u, '')
    const block = [`${BEGIN}${sha256(inner)} -->`, inner, END].join('\n')
    const region = findRegion(existing)
    if (region && region.ok === false) {
      this.logger?.warn?.(`${path} 的 dsh-memory 区块已被手改（sha 不符），跳过覆盖`)
      return
    }
    let next
    if (region) {
      next = `${existing.slice(0, region.start)}${block}${existing.slice(region.end)}`
    } else if (existing.trim() === '') {
      next = `${block}\n`
    } else {
      next = `${existing.replace(/\s+$/u, '')}\n\n${block}\n`
    }
    if (next === existing) return
    if (existsSync(path) && existing.trim() !== '') {
      const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
      writeTextAtomic(`${path}.bak.${stamp}`, existing)
    }
    if (charLength(block) > 2048 || Buffer.byteLength(block, 'utf8') > 2048) {
      this.logger?.warn?.('AGENTS.md 区块超过 2048 字节，已跳过投影')
      return
    }
    writeTextAtomic(path, next)
  }

  /** The small projection: identity head, P0 rules, and a pointer. */
  agentsContent() {
    const identity = this.store.readSingleton('identity').replace(/\s+/gu, ' ').trim()
    const p0 = this.store
      .list({ kind: 'rule', status: 'active' })
      .filter(entry => entry.priority === 'P0')
      .sort((left, right) => left.created.localeCompare(right.created))
    const lines = [
      '## 长期记忆（由 dsh-tide 生成，勿手改）',
      '',
      `身份：${truncate(identity, 200) === '' ? '（未设置）' : truncate(identity, 200)}`,
    ]
    if (p0.length > 0) {
      lines.push('硬规则：')
      for (const [index, entry] of p0.entries()) {
        lines.push(`${index + 1}. ${truncate(entry.summary, 60)}`)
      }
    }
    lines.push('', '完整记忆：`$DSH_HOME/memory/`，需要时用 memory_recall。')
    return `${lines.join('\n')}\n`
  }

  /** Drop ledger files older than the retention window. */
  cleanupLedger() {
    const days = Number(this.config.ledgerRetentionDays ?? 30)
    if (!Number.isFinite(days) || days <= 0) return
    const cutoff = Date.now() - days * 86_400_000
    let dirs = []
    try {
      dirs = readdirSync(this.paths.runs)
    } catch {
      return
    }
    for (const name of dirs) {
      const dir = join(this.paths.runs, name)
      try {
        if (statSync(dir).mtimeMs >= cutoff) continue
        rmSync(dir, { recursive: true, force: true })
      } catch {
        /* best effort */
      }
    }
  }
}

/** Locate the generated region in an AGENTS.md text. */
function findRegion(text) {
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  if (start === -1 || end === -1 || end < start) return undefined
  const headerEnd = text.indexOf('\n', start)
  if (headerEnd === -1) return undefined
  const header = text.slice(start, headerEnd)
  const recorded = /sha=([0-9a-f]{8,})/u.exec(header)?.[1]
  const inner = text.slice(headerEnd + 1, end)
  const trimmed = inner.replace(/\s+$/u, '')
  return {
    start,
    end: end + END.length,
    // Older builds hashed the untrimmed region, which made every later refresh
    // look hand-edited. Accept that hash once so those files can migrate.
    ok:
      recorded === undefined ||
      sha256(trimmed) === recorded ||
      sha256(`${trimmed}\n`) === recorded,
  }
}

/** Truncate without an ellipsis, for the AGENTS.md projection. */
function truncate(text, limit) {
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  const lastSpace = chars.slice(0, limit).lastIndexOf(' ')
  const cut = lastSpace > limit * 0.6 ? lastSpace : limit
  return `${chars.slice(0, cut).join('')}…`
}
