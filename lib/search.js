/**
 * Retrieval scoring shared by the `memory_recall` tool and the CLI, so both rank
 * the same way and neither can drift from the other.
 * @module dsh-memory/search
 */

import { tokenize } from './util.js'

/** Score one entry against the query tokens. */
export function scoreEntry(tokens, haystack, entry) {
  if (tokens.size === 0) return 0
  const folded = haystack.toLowerCase()
  const seen = new Set()
  let hits = 0
  for (const token of tokens) {
    if (folded.includes(token)) {
      hits += 1
      seen.add(token)
    }
  }
  const coverage = hits / tokens.size
  if (coverage === 0) return 0
  const kindBoost = entry.status === 'active' ? 0.05 : 0
  const useBoost = Math.min(0.1, entry.uses * 0.01)
  return Number((coverage + kindBoost + useBoost).toFixed(3))
}

/**
 * Rank entries for a query.
 * @param {any} store - the memory store.
 * @param {{ query: string, kind?: string, tag?: string, limit?: number, includeArchived?: boolean }} options
 * @returns {{ entry: any, score: number }[]}
 */
export function searchEntries(store, { query, kind, tag, limit = 5, includeArchived = false } = {}) {
  const pool = store
    .list({ kind, includeArchived })
    .filter(entry => tag === undefined || entry.tags.includes(String(tag)))
  const tokens = tokenize(query ?? '')
  return pool
    .map((entry) => {
      const haystack = `${entry.title} ${entry.summary} ${entry.tags.join(' ')} ${entry.body}`
      return { entry, score: scoreEntry(tokens, haystack, entry) }
    })
    .filter(hit => hit.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
}
