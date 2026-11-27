/**
 * Small shared helpers: time, ids, hashing, atomic file IO, text measuring.
 * Deliberately dependency-free so the plugin installs into any profile.
 * @module dsh-memory/util
 */

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Unicode character length (CJK counts as one), matching the design's budgets. */
export function charLength(text) {
  return Array.from(text).length
}

/** Truncate to at most `limit` characters, appending an ellipsis when cut. */
export function truncateChars(text, limit) {
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  if (limit <= 1) return '…'
  return chars.slice(0, limit - 1).join('') + '…'
}

/** ISO-8601 timestamp with the local offset, e.g. `2026-11-26T19:30:00+08:00`. */
export function nowIso(date = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return `${stamp}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
}

/** Calendar date (`YYYY-MM-DD`) for the given instant. */
export function dayOf(date = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Parse an ISO-8601 timestamp to epoch milliseconds; `undefined` when unusable. */
export function parseIso(value) {
  if (typeof value !== 'string' || value.length === 0) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : undefined
}

/** sha256 hex digest of a UTF-8 string. */
export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Short stable id for one entry: `<prefix>-<base36 time>-<4 random hex>`. */
export function shortId(prefix, title = '', now = new Date()) {
  // Documented shape: <kind prefix>-<date>-<slug>. Letters and digits survive, so a
  // Chinese title still yields an id a person can read and type back.
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const slug = String(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .split('-')
    .filter(Boolean)
    .slice(0, 4)
    .join('-')
    .slice(0, 32)
  const tail = slug.length > 0 ? slug : randomBytes(3).toString('hex')
  return `${prefix}-${date}-${tail}-${randomBytes(2).toString('hex')}`
}

/** Ensure a directory exists. */
export function ensureDir(path) {
  mkdirSync(path, { recursive: true })
}

/** Read a UTF-8 file, or `undefined` when it does not exist. */
export function readTextOrUndefined(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  }
}

/** Read one file, returning `fallback` when missing. */
export function readText(path, fallback = '') {
  return readTextOrUndefined(path) ?? fallback
}

/** Write a file atomically: write a sibling temp file, then rename over the target. */
export function writeTextAtomic(path, text) {
  ensureDir(dirname(path))
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(temp, text, 'utf8')
  try {
    renameSync(temp, path)
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      /* best effort */
    }
    throw error
  }
}

/** Read and parse JSON, returning `fallback` when the file is missing or invalid. */
export function readJson(path, fallback) {
  const text = readTextOrUndefined(path)
  if (text === undefined) return fallback
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

/** Serialize JSON with two-space indentation and a trailing newline. */
export function writeJson(path, value) {
  writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}

/** Append one line to a file, creating parents on demand. */
export function appendLine(path, line) {
  ensureDir(dirname(path))
  const existing = readTextOrUndefined(path)
  const content = `${existing ?? ''}${line}\n`
  writeTextAtomic(path, content)
}

/** Existing file predicate. */
export function isFile(path) {
  return existsSync(path)
}

/** `true` when the path exists at all. */
export function exists(path) {
  return existsSync(path)
}

/** Join path segments. */
export { join }

/**
 * Normalize arbitrary text for similarity comparisons: lowercase, strip
 * punctuation and collapse whitespace.
 */
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/gu, ' ')
    .replace(/[.,;:!?'"`~@#$%^&*(){}[\]<>/\\|+=_\-—…、。，；：！？（）【】《》“”‘’]/gu, '')
    .trim()
}

/** Split normalized text into coarse word/character tokens (CJK: bigrams). */
export function tokenize(text) {
  const normalized = normalizeText(text)
  const tokens = new Set()
  const latin = normalized.match(/[a-z0-9]+/gu) ?? []
  for (const word of latin) tokens.add(word)
  const cjk = normalized.replace(/[a-z0-9\s]+/gu, '')
  const chars = Array.from(cjk)
  for (let i = 0; i < chars.length; i++) {
    tokens.add(chars[i])
    if (i + 1 < chars.length) tokens.add(chars[i] + chars[i + 1])
  }
  return tokens
}

/** Jaccard similarity of two token sets, in `[0, 1]`. */
export function similarity(a, b) {
  const left = tokenize(a)
  const right = tokenize(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared++
  return shared / (left.size + right.size - shared)
}

/** Clamp a number into `[min, max]`. */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/** `true` for a non-array plain object. */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Error message text of an unknown thrown value. */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * Normalise a value into something JSON can round-trip unchanged.
 *
 * Tool results are validated as lossless JSON, so a single `undefined` deep in a
 * payload (for example `syncState` before the first import) fails the whole call
 * with "invalid output: value is not lossless JSON".
 */
export function lossless(value) {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object') return value
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (Array.isArray(value)) return value.map(item => (item === undefined ? null : lossless(item)))
  const copy = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue
    copy[key] = lossless(item)
  }
  return copy
}
