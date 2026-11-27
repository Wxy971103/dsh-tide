/**
 * The `conflicts/` directory: files that record a disagreement the plugin refuses
 * to resolve on its own. Listing lives here so the page, the CLI, and the flat
 * export all describe conflicts the same way.
 * @module dsh-memory/conflicts
 */

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Directory listing that tolerates a missing directory. */
function safeReadDir(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/**
 * Every pending conflict file, newest first.
 * @param {{conflicts: string}} paths
 * @returns {Array<{name: string, id: string, host: string|null, at: string|null}>}
 */
export function listConflictFiles(paths) {
  return safeReadDir(paths.conflicts)
    .filter(name => name.endsWith('.md'))
    .map((name) => {
      let at = null
      try {
        at = statSync(join(paths.conflicts, name)).mtime.toISOString()
      } catch {
        /* a vanished file just loses its timestamp */
      }
      const tail = name.split('@')[1]?.replace(/\.md$/u, '') ?? null
      // <id>@<host>-<timestamp>.md — strip the timestamp so the host reads clean.
      const host = tail === null ? null : tail.replace(/-\d{4}-\d{2}-\d{2}T[0-9-]+Z$/u, '')
      return { name, id: name.split('@')[0].replace(/\.md$/u, ''), host, at }
    })
    .sort((left, right) => String(right.at).localeCompare(String(left.at)))
}
