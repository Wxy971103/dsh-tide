/**
 * Layout of the memory base: one directory tree under `$DSH_HOME/memory`, the
 * run ledger under `$DSH_HOME/memory-runs`, and backups under
 * `$DSH_HOME/memory-backups`.
 * @module dsh-memory/paths
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** Kind → entry subdirectory. */
export const KIND_DIRS = Object.freeze({
  rule: 'rules',
  preference: 'preferences',
  decision: 'decisions',
  lesson: 'lessons',
  fact: 'facts',
  project: 'projects',
  digest: 'sessions',
})

/** Kind → short id prefix. */
export const KIND_PREFIXES = Object.freeze({
  rule: 'r',
  preference: 'p',
  decision: 'd',
  lesson: 'l',
  fact: 'f',
  project: 'j',
  digest: 'g',
})

/** Every supported kind, in injection order. */
export const KINDS = Object.freeze(Object.keys(KIND_DIRS))

/** Default settings; every field is overridable through the plugin config. */
export const DEFAULT_CONFIG = Object.freeze({
  /** Memory base root; defaults to `$DSH_HOME/memory`. */
  root: undefined,
  /** AGENTS.md projection: `off`, `global`, or `project`. */
  agentsFile: 'global',
  /** Total injection budget in characters. */
  budget: 4000,
  /** 我是谁 portrait: hard cap in characters (paid on every turn). */
  portraitIdentity: 350,
  /** 用户 portrait: hard cap in characters (paid on every turn). */
  portraitUser: 900,
  /** Reinject on resume/compact sources as well as startup. */
  reinjectOnResume: true,
  /** Debounce before projecting AGENTS.md. */
  agentsMdDebounceMs: 5000,
  /** Keep the memory base under git. */
  git: true,
  /** Ledger retention in days. */
  ledgerRetentionDays: 30,
  /** Backups kept. */
  backupCount: 10,
  /** Recall result cap. */
  recallLimit: 5,
})

/** The resolved DSH home directory. */
export function dshHome(env = process.env) {
  const fromEnv = env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return resolve(fromEnv.trim())
  return join(homedir(), '.dsh')
}

/**
 * Resolve the directory layout for one configuration.
 * @param {Record<string, unknown>} config - plugin config (already defaulted).
 * @param {Record<string, string | undefined>} [env] - environment.
 * @returns {Record<string, string>} absolute paths.
 */
export function resolvePaths(config, env = process.env) {
  const home = dshHome(env)
  const root = typeof config.root === 'string' && config.root !== ''
    ? resolve(config.root)
    : join(home, 'memory')
  return {
    home,
    root,
    audit: join(root, '.audit', 'events.jsonl'),
    auditDir: join(root, '.audit'),
    index: join(root, 'index.md'),
    log: join(root, 'log.md'),
    identity: join(root, 'identity.md'),
    user: join(root, 'user.md'),
    syncState: join(root, 'sync-state.json'),
    lock: join(root, '.lock'),
    conflicts: join(root, 'conflicts'),
    archive: join(root, 'archive'),
    assets: join(root, 'assets'),
    runs: join(home, 'memory-runs'),
    backups: join(home, 'memory-backups'),
  }
}

/** Absolute path of one entry file. */
export function entryPath(paths, kind, id) {
  const dir = KIND_DIRS[kind]
  if (!dir) throw new Error(`unknown memory kind: ${kind}`)
  return join(paths.root, dir, `${id}.md`)
}

/** Absolute path of one archived entry file. */
export function archivedPath(paths, kind, id) {
  return join(paths.archive, `${kind}-${id}.md`)
}
