/**
 * Write admission gates: secret scanning, duplicate detection, contradiction
 * detection, and length limits. Pure functions over plain entry records.
 * @module dsh-memory/gates
 */

import { charLength, normalizeText, sha256, similarity } from './util.js'

/** Hard reject: a credential-looking string must never enter the memory base. */
const SECRET_PATTERNS = [
  { name: 'openai-style-key', re: /\bsk-[A-Za-z0-9_-]{16,}/u },
  { name: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/u },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{12,}/u },
  { name: 'private-key-block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u },
  { name: 'long-base64', re: /\b[A-Za-z0-9+/]{200,}={0,2}/u },
  { name: 'bearer-token', re: /\bBearer\s+[A-Za-z0-9._-]{24,}/u },
]

/** Negation markers used by the contradiction gate. */
const NEGATIONS = ['不要', '别', '禁止', '避免', '严禁', '绝不', '不', 'never', "don't", 'do not', 'avoid', 'no ']

/** Affirmation markers; a pair that differs only by negation is a contradiction. */
const AFFIRMATIONS = ['要', '必须', '需要', '总是', '务必', 'always', 'must', 'should', 'keep ']

/** Summary cap shared by every kind (design §5.1). */
export const SUMMARY_MAX = 50
/** Title cap. */
export const TITLE_MAX = 40
/** Per-rule injection caps by priority. */
export const RULE_TEXT_CAPS = Object.freeze({ P0: 120, P1: 80, P2: 60 })

/**
 * Scan text for credential patterns.
 * @param {string} text - candidate content.
 * @returns {{ name: string } | undefined} the first hit.
 */
export function scanSecrets(text) {
  const value = String(text ?? '')
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(value)) return { name: pattern.name }
  }
  return undefined
}

/** Stable fingerprint of an entry's identity text, used for exact-duplicate reuse. */
export function fingerprint(title, summary) {
  return sha256(`${normalizeText(title)}|${normalizeText(summary)}`)
}

/**
 * Compare a candidate against existing entries of the same kind.
 * @param {Array<Record<string, any>>} existing - active entries of that kind.
 * @param {{ kind: string, title: string, summary: string }} candidate - the write request.
 * @returns {{ level: 'reject' | 'warn', entry: Record<string, any>, score: number } | undefined}
 */
export function findDuplicate(existing, candidate) {
  const text = `${candidate.title}\n${candidate.summary}`
  const prints = fingerprint(candidate.title, candidate.summary)
  let best
  for (const entry of existing) {
    if (entry.status === 'archived' || entry.status === 'superseded') continue
    if (entry.fingerprint === prints) {
      return { level: 'reject', entry, score: 1 }
    }
    const score = similarity(text, `${entry.title}\n${entry.summary}`)
    if (score >= 0.8 && (best === undefined || score > best.score)) best = { entry, score }
  }
  if (best === undefined) return undefined
  return { level: best.score >= 0.95 ? 'reject' : 'warn', entry: best.entry, score: Number(best.score.toFixed(3)) }
}

/** Negation polarity of a text: -1 negative, +1 affirmative, 0 neutral. */
export function polarity(text) {
  const value = normalizeText(text)
  const negative = NEGATIONS.some(marker => value.includes(normalizeText(marker)))
  const affirmative = AFFIRMATIONS.some(marker => value.includes(normalizeText(marker)))
  if (negative && !affirmative) return -1
  if (affirmative && !negative) return 1
  return 0
}

/**
 * Detect a statement that looks like the same rule/preference with opposite
 * polarity. Returns the conflicting entry, if any.
 * @param {Array<Record<string, any>>} existing - active entries of that kind.
 * @param {{ kind: string, title: string, summary: string }} candidate - the write request.
 */
export function findContradiction(existing, candidate) {
  if (candidate.kind !== 'rule' && candidate.kind !== 'preference' && candidate.kind !== 'decision') return undefined
  const text = `${candidate.title}\n${candidate.summary}`
  const candidatePolarity = polarity(text)
  if (candidatePolarity === 0) return undefined
  for (const entry of existing) {
    if (entry.status !== 'active' && entry.status !== 'candidate') continue
    const score = similarity(text, `${entry.title}\n${entry.summary}`)
    if (score < 0.6) continue
    const entryPolarity = polarity(`${entry.title}\n${entry.summary}`)
    if (entryPolarity === 0 || entryPolarity === candidatePolarity) continue
    return entry
  }
  return undefined
}

/**
 * Enforce the length limits for one write.
 * @param {{ kind: string, priority?: string, title: string, summary: string, body: string }} entry
 * @returns {string[]} human-readable violations (empty when valid).
 */
export function lengthViolations(entry) {
  const problems = []
  if (charLength(entry.title) > TITLE_MAX) {
    problems.push(`title 超过 ${TITLE_MAX} 字（当前 ${charLength(entry.title)} 字）`)
  }
  // A rule's injected text *is* its summary, and P0 rules may run to 120
  // characters so they can state a whole constraint; every other kind keeps the
  // one-line 50-character limit from the design.
  const summaryCap = entry.kind === 'rule'
    ? (RULE_TEXT_CAPS[entry.priority ?? 'P1'] ?? SUMMARY_MAX)
    : SUMMARY_MAX
  if (charLength(entry.summary) > summaryCap) {
    problems.push(`summary 超过 ${summaryCap} 字（当前 ${charLength(entry.summary)} 字）`)
  }
  return problems
}
