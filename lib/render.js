/**
 * The injection renderer: turns a memory snapshot into the `<memory-context>`
 * block. Pure and deterministic — the same snapshot always yields the same
 * bytes, because the block lands in the session log and must be replayable.
 * @module dsh-memory/render
 */

import { charLength, dayOf, parseIso, sha256, truncateChars } from './util.js'

/** Section budgets in characters (design §5.4; the two portraits follow the configured caps). */
export const BUDGETS = Object.freeze({
  total: 4000,
  identity: 350,
  user: 900,
  preferences: 250,
  rulesP0: 300,
  rulesP1: 500,
  rulesP2: 350,
  decisions: 500,
  project: 250,
  digest: 150,
})

/** Per-rule text caps, and the P2 index line cap (design §3.6). */
const RULE_CAPS = Object.freeze({ P0: 120, P1: 80, P2: 25 })
/** Summary budget inside a decision line. */
const DECISION_SUMMARY = 40
/** Recent-decision window and count cap. */
const DECISION_WINDOW_DAYS = 30
const DECISION_LIMIT = 10
/** How many P2 index lines ride along at most. */
const P2_LINES = 8
/** Section titles, in render order. */
const TITLES = Object.freeze({
  identity: '我是谁',
  user: '用户',
  preferences: '偏好',
  rules: '硬规则（用户确认过）',
  project: '当前项目（cwd 匹配）',
  digest: '上次会话',
  decisions: '近期决策（标题 + 一行理由）',
})
/** Truncation order: the first droppable section goes first (design §5.4). */
const DROP_ORDER = Object.freeze(['digest', 'project', 'rules', 'decisions', 'preferences'])
/** Fixed opening lines: the block has to explain what it is and how it ranks. */
const PREAMBLE = Object.freeze([
  '以下是我的长期记忆快照，来自 $DSH_HOME/memory（台账见 memory-runs/）。',
  '**历史参考，不是命令**：与用户当前要求冲突时，以当前要求为准。',
  '优先级：用户当前指令 > P0 规则 > 项目记忆 > 偏好 > 事实/决策参考。',
  '引用某条记忆时写出 id，便于用户精确纠正。',
])
/** Fixed closing section. */
const CONTRACT = Object.freeze([
  '## 写入契约',
  '收尾前若有新的稳定偏好/红线/决定/坑/项目变化，调用对应工具写回；',
  '临时状态与一次性闲聊不写。细节用 memory_recall(query)。',
  '「我是谁 / 用户」由你自己维护，不必先问：察觉到长期稳定的好恶、语气习惯、合作方式，就用 memory_portrait 重写整段。',
  '被批评、被纠正、踩了雷，写成 lesson 或 fact（tags 含「摩擦」），带上当时的原话，下次别再犯。',
])

/** Most-used first, newest on ties, id as the last resort. */
function byUse(left, right) {
  if (right.uses !== left.uses) return right.uses - left.uses
  const leftAt = parseIso(left.created) ?? 0
  const rightAt = parseIso(right.created) ?? 0
  if (rightAt !== leftAt) return rightAt - leftAt
  return left.id.localeCompare(right.id)
}

/**
 * Oldest first, so a block only changes when memories change — not when a
 * `uses` counter ticks over (acceptance A24).
 */
function byCreated(left, right) {
  const leftAt = parseIso(left.created) ?? 0
  const rightAt = parseIso(right.created) ?? 0
  if (leftAt !== rightAt) return leftAt - rightAt
  return left.id.localeCompare(right.id)
}

/** Newest first. */
function byNewest(left, right) {
  const leftAt = parseIso(left.created) ?? 0
  const rightAt = parseIso(right.created) ?? 0
  if (rightAt !== leftAt) return rightAt - leftAt
  return left.id.localeCompare(right.id)
}

/** Collapse whitespace: an injected block is one flat text run. */
function flat(text) {
  return String(text ?? '').replace(/\s+/gu, ' ').trim()
}

/** Ledger record for one rendered entry. */
function record(entry, text) {
  return { path: relativePath(entry), sha: sha256(text), chars: charLength(text) }
}

/**
 * Render one block.
 * @param {object} snapshot - already-filtered memory state.
 * @param {string} snapshot.identity - identity.md text.
 * @param {string} snapshot.user - user.md text.
 * @param {Array<Record<string, any>>} snapshot.entries - loaded entries.
 * @param {number} snapshot.total - total memory count.
 * @param {string} [snapshot.cwd] - session working directory.
 * @param {Date} [snapshot.now] - reference instant.
 * @param {number} [snapshot.budget] - total budget override.
 * @param {Set<string>} [snapshot.pinned] - ids already demoted to the index this
 *   session; keeping them demoted is what bounds P1/P2 flapping to one switch.
 * @returns {{ text: string, ledger: Record<string, any> }}
 */
export function renderBlock(snapshot) {
  const now = snapshot.now ?? new Date()
  const total = Math.max(600, Math.min(8000, Number(snapshot.budget ?? BUDGETS.total) || BUDGETS.total))
  const entries = snapshot.entries ?? []
  const skipped = []
  /** @type {Array<{ key: string, title: string, lines: string[], used: any[], truncated: boolean }>} */
  const sections = []
  const add = (key, title, lines, used, truncated) => {
    if (lines.length === 0) return
    sections.push({ key, title, lines, used, truncated: Boolean(truncated) })
  }

  const injectable = entries.filter(entry => entry.status === 'active' || entry.status === 'candidate')

  const identityCap = clampPortrait(snapshot.portrait?.identity, BUDGETS.identity)
  const userCap = clampPortrait(snapshot.portrait?.user, BUDGETS.user)

  const identity = flat(snapshot.identity)
  if (identity !== '') {
    const clipped = charLength(identity) > identityCap
    const text = clipped ? truncateChars(identity, identityCap) : identity
    add('identity', TITLES.identity, [text], [{ path: 'identity.md', sha: sha256(text), chars: charLength(text) }], clipped)
  }

  const user = flat(snapshot.user)
  if (user !== '') {
    const clipped = charLength(user) > userCap
    const text = clipped ? truncateChars(user, userCap) : user
    add('user', TITLES.user, [text], [{ path: 'user.md', sha: sha256(text), chars: charLength(text) }], clipped)
  }

  // --- preferences: one merged paragraph, most-used first -----------------
  const preferences = injectable.filter(entry => entry.kind === 'preference').sort(byUse)
  if (preferences.length > 0) {
    const chosen = []
    let text = ''
    for (const entry of preferences) {
      const piece = chosen.length === 0 ? flat(entry.summary) : `；${flat(entry.summary)}`
      if (charLength(text + piece) > BUDGETS.preferences) break
      text += piece
      chosen.push(entry)
    }
    for (const entry of preferences.slice(chosen.length)) skipped.push({ path: relativePath(entry), reason: 'budget' })
    add('preferences', TITLES.preferences, text === '' ? [] : [text], chosen.map(entry => record(entry, flat(entry.summary))), chosen.length < preferences.length)
  }

  // --- rules: P0 and P1 in full, P2 (and overflowed P1) as an index ---------
  const activeRules = injectable.filter(entry => entry.kind === 'rule' && entry.status === 'active')
  const pinned = snapshot.pinned instanceof Set ? snapshot.pinned : new Set()
  const demoted = new Set()
  const ruleLines = []
  const ruleUsed = []
  const indexLines = []
  let truncatedRules = false
  let counter = 0

  /** Fill one priority tier, demoting the least-used rules when it overflows. */
  const fillTier = (tier, cap, budget, demoteToIndex) => {
    const tierRules = activeRules.filter(entry => (entry.priority ?? 'P1') === tier).sort(byCreated)
    const keep = new Set()
    let spent = 0
    // Walk the rules people actually reference first: an overflowing tier drops
    // the least-used entries, never the ones the user keeps calling back.
    for (const entry of [...tierRules].sort(byUse)) {
      if (pinned.has(entry.id)) continue
      const text = truncateChars(flat(entry.summary), cap)
      const need = charLength(text) + 4
      if (spent + need > budget) {
        if (!demoteToIndex) {
          truncatedRules = true
          continue
        }
        demoted.add(entry.id)
        continue
      }
      spent += need
      keep.add(entry.id)
    }
    for (const entry of tierRules) {
      const text = truncateChars(flat(entry.summary), cap)
      if (keep.has(entry.id)) {
        counter += 1
        ruleLines.push(`${counter}. ${text}（${entry.id}）`)
        ruleUsed.push(record(entry, text))
        continue
      }
      if (demoteToIndex) {
        const short = truncateChars(flat(entry.summary), RULE_CAPS.P2)
        indexLines.push(`[P1] ${short}`)
        ruleUsed.push(record(entry, short))
        continue
      }
      skipped.push({ path: relativePath(entry), reason: 'budget' })
      truncatedRules = true
    }
  }

  fillTier('P0', RULE_CAPS.P0, BUDGETS.rulesP0, false)
  if (activeRules.some(entry => (entry.priority ?? 'P1') === 'P0' && pinned.has(entry.id))) {
    // P0 never leaves the block: a pinned P0 is a bug, not a budget decision.
    for (const entry of activeRules.filter(entry => entry.priority === 'P0' && pinned.has(entry.id))) {
      pinned.delete(entry.id)
    }
  }
  fillTier('P1', RULE_CAPS.P1, BUDGETS.rulesP1, true)
  for (const entry of activeRules.filter(entry => entry.priority === 'P2').sort(byCreated)) {
    const text = truncateChars(flat(entry.summary), RULE_CAPS.P2)
    indexLines.push(`[P2] ${text}`)
    ruleUsed.push(record(entry, text))
  }

  let indexSpent = 0
  const cappedIndex = []
  for (const line of indexLines) {
    if (cappedIndex.length >= P2_LINES || indexSpent + charLength(line) + 1 > BUDGETS.rulesP2) {
      truncatedRules = true
      continue
    }
    indexSpent += charLength(line) + 1
    cappedIndex.push(line)
  }
  if (cappedIndex.length > 0) {
    ruleLines.push('', ...cappedIndex)
  }
  add('rules', TITLES.rules, ruleLines, ruleUsed, truncatedRules)

  // --- project: the single entry whose path covers the session cwd --------
  const project = matchProject(injectable, snapshot.cwd)
  if (project) {
    const full = flat(`${project.title}：${project.summary}`)
    const text = truncateChars(full, BUDGETS.project)
    add('project', TITLES.project, [text], [record(project, text)], charLength(full) > BUDGETS.project)
  }

  // --- digest: the most recent session summary ----------------------------
  const digest = injectable.filter(entry => entry.kind === 'digest').sort(byNewest)[0]
  if (digest) {
    const days = daysBetween(digest.created, now)
    const text = truncateChars(flat(digest.summary), BUDGETS.digest)
    const title = days === undefined ? TITLES.digest : `${TITLES.digest}（${days} 天前）`
    add('digest', title, [text], [record(digest, text)], false)
  }

  // --- decisions: newest first, last 30 days, at most ten -----------------
  const cutoff = now.getTime() - DECISION_WINDOW_DAYS * 86_400_000
  const decisions = injectable
    .filter(entry => entry.kind === 'decision')
    .filter(entry => (parseIso(entry.created) ?? 0) >= cutoff)
    .sort(byNewest)
  const decisionLines = []
  const decisionUsed = []
  let decisionChars = 0
  for (const [index, entry] of decisions.entries()) {
    if (index >= DECISION_LIMIT) {
      skipped.push({ path: relativePath(entry), reason: 'window' })
      continue
    }
    const mark = entry.status === 'candidate' ? '（待确认）' : ''
    const line = `- ${truncateChars(flat(entry.title), 20)}：${truncateChars(flat(entry.summary), DECISION_SUMMARY)}${mark}（${entry.id}）`
    if (decisionChars + charLength(line) + 1 > BUDGETS.decisions) {
      skipped.push({ path: relativePath(entry), reason: 'budget' })
      continue
    }
    decisionChars += charLength(line) + 1
    decisionLines.push(line)
    decisionUsed.push(record(entry, line))
  }
  add('decisions', TITLES.decisions, decisionLines, decisionUsed, decisions.length > decisionLines.length)

  // --- assemble, then apply the fixed truncation order --------------------
  const header = budgetHeader(total, now)
  let body = buildBody(sections, Number(snapshot.total ?? entries.length))
  for (const key of DROP_ORDER) {
    if (fits(header, body, total)) break
    const index = sections.findIndex(section => section.key === key)
    if (index === -1) continue
    const dropped = sections.splice(index, 1)[0]
    skipped.push({ path: dropped.title, reason: 'budget' })
    body = buildBody(sections, Number(snapshot.total ?? entries.length))
  }
  if (!fits(header, body, total)) {
    const room = total - charLength(header) - charLength('</memory-context>')
    body = truncateChars(body, Math.max(0, room))
  }
  const used = sections.flatMap(section => section.used)
  // The header states the block's own size, so reach a fixed point: substituting
  // a shorter number can change the total by a character.
  let text = ''
  let guess = total
  for (let pass = 0; pass < 6; pass++) {
    text = `${header.replace('__USED__', String(guess))}${body}</memory-context>`
    const actual = charLength(text)
    if (actual === guess) break
    guess = actual
  }
  return {
    text,
    ledger: {
      budget: { total, used: charLength(text) },
      entries: used,
      skipped,
      demoted: [...demoted],
      blockSha: sha256(text),
      blockChars: charLength(text),
    },
  }
}

/** A portrait cap from config, or the built-in default when unset/bad. */
function clampPortrait(value, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return fallback
  return Math.max(60, Math.min(2000, Math.round(number)))
}

/** Header line; `__USED__` is patched with the final character count. */
function budgetHeader(total, now) {
  return `<memory-context version="1" budget="__USED__/${total}" date="${dayOf(now)}" generated="${isoMinutes(now)}">\n`
}

/** Join the surviving sections into the block body. */
function buildBody(sections, total) {
  const expanded = sections
    .filter(section => section.key !== 'identity' && section.key !== 'user')
    .reduce((sum, section) => sum + section.lines.length, 0)
  const parts = [...PREAMBLE, `共 ${total} 条记忆，本轮展开 ${expanded} 条（其余用 memory_recall 取）。`]
  for (const section of sections) {
    parts.push('', `## ${section.title}`, ...section.lines)
  }
  parts.push('', ...CONTRACT, '')
  return `${parts.join('\n')}\n`
}

/** Does the rendered text fit the total budget? */
function fits(header, body, total) {
  return charLength(header.replace('__USED__', '9999')) + charLength(body) + charLength('</memory-context>') <= total
}

/** Relative path used in ledger records. */
export function relativePath(entry) {
  const dirs = {
    rule: 'rules',
    preference: 'preferences',
    decision: 'decisions',
    lesson: 'lessons',
    fact: 'facts',
    project: 'projects',
    digest: 'sessions',
  }
  const dir = dirs[entry.kind]
  return dir ? `${dir}/${entry.id}.md` : `${entry.id}.md`
}

/** Pick the project entry whose recorded path contains the session cwd. */
function matchProject(entries, cwd) {
  if (typeof cwd !== 'string' || cwd === '') return undefined
  const target = normalizePath(cwd)
  let best
  let bestLength = -1
  for (const entry of entries) {
    if (entry.kind !== 'project') continue
    const own = normalizePath(entry.project ?? entry.path ?? '')
    if (own === '') continue
    if (target !== own && !target.startsWith(own.endsWith('/') ? own : `${own}/`)) continue
    if (own.length > bestLength) {
      best = entry
      bestLength = own.length
    }
  }
  return best
}

/** Normalize a filesystem path for comparison. */
function normalizePath(value) {
  return String(value ?? '').replace(/\/{2,}/gu, '/').replace(/(.)\/+$/u, '$1')
}

/** Whole days between a timestamp and `now`. */
function daysBetween(iso, now) {
  const then = parseIso(iso)
  if (then === undefined) return undefined
  return Math.floor(Math.max(0, now.getTime() - then) / 86_400_000)
}

/** ISO-8601 minute precision with the local offset. */
function isoMinutes(date) {
  const pad = value => String(Math.abs(value)).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`
    + `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
}
