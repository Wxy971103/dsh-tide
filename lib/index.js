/**
 * dsh-memory — a long-term memory layer for DeepSeek Harness.
 *
 * One git-tracked directory of markdown entries, injected as a single
 * `<memory-context>` block at session start, plus tools the model calls to
 * write back. Everything stays inspectable as plain files, and the audit log
 * is the only source of truth for who changed what, when, and on which machine.
 * @module dsh-memory
 */

import { existsSync } from 'node:fs'

import { registerApi } from './api.js'
import { registerCommand } from './command.js'
import { MemoryLifecycle } from './lifecycle.js'
import { DEFAULT_CONFIG, resolvePaths } from './paths.js'
import { MemoryStore } from './store.js'
import { registerTools } from './tools.js'

/** Plugin name shown by the host. */
export const name = 'dsh-memory'

/** No hard service dependency: tools and commands register when they appear. */
export const inject = []

/** Numeric config keys and their bounds. */
const BOUNDS = Object.freeze({
  budget: [1500, 6000],
  ledgerRetentionDays: [1, 3650],
  backupCount: [1, 100],
  agentsMdDebounceMs: [0, 60_000],
  recallLimit: [1, 20],
  portraitIdentity: [60, 2000],
  portraitUser: [60, 2000],
})

/** Boolean config keys and their defaults. */
const FLAGS = Object.freeze({
  git: true,
  reinjectOnResume: true,
  reinjectOnCompact: true,
  reinjectOnChange: true,
  injectSubagents: false,
})

/**
 * Validate and normalize the plugin config.
 * @param {Record<string, unknown>} raw - user config.
 * @returns {Record<string, unknown>} resolved config.
 */
export function resolveConfig(raw) {
  const config = { ...DEFAULT_CONFIG, ...(raw ?? {}) }
  for (const [key, [min, max]] of Object.entries(BOUNDS)) {
    const value = Number(config[key])
    config[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : DEFAULT_CONFIG[key]
  }
  if (!['off', 'global', 'project'].includes(config.agentsFile)) config.agentsFile = DEFAULT_CONFIG.agentsFile
  if (typeof config.root !== 'string' || config.root.trim() === '') config.root = undefined
  for (const [key, fallback] of Object.entries(FLAGS)) {
    if (typeof config[key] !== 'boolean') config[key] = fallback
  }
  return config
}

/**
 * Plugin entry point.
 * @param {any} ctx - host context.
 * @param {Record<string, unknown>} [rawConfig] - plugin config from the patch.
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const paths = resolvePaths(config)
  const logger = {
    warn: message => ctx.logger?.('warn', message),
    info: message => ctx.logger?.('info', message),
  }

  const host = hostName()
  const store = new MemoryStore({ paths, config, host, logger })
  const lifecycle = new MemoryLifecycle({
    store,
    paths,
    config,
    logger,
    turnOf: (agent) => {
      try {
        const boundary = ctx.get('agents')?.turnBoundaryOf?.(agent?.session)
        return Number(boundary?.lastTurn ?? 0)
      } catch {
        return 0
      }
    },
  })

  /** Initialization is idempotent and awaited by every entry point. */
  let ready
  const ensureReady = () => {
    if (ready === undefined) {
      ready = store.init().then(async (value) => {
        if (store.indexDirty || !existsSync(paths.index)) store.rebuildIndex()
        return value
      }).catch((error) => {
        ready = undefined
        logger.warn(`记忆库初始化失败：${error?.message ?? error}`)
        throw error
      })
    }
    // Another process (the CLI, a second window) may have written since this
    // one loaded: pick that up before serving the call.
    return ready.then((value) => {
      store.refresh()
      return value
    })
  }

  // Hooks attach immediately: `agent/created` may fire before any tool runs.
  ctx.effect(() => {
    ensureReady().catch(() => {})
    lifecycle.attach(ctx)
    return () => {
      lifecycle.dispose()
      void store.shutdown().catch(() => {})
    }
  })

  const deps = { store, paths, config, lifecycle, logger, ensureReady, host }

  // Tools and the command need services that may appear after apply.
  ctx.inject(['tools', 'commands'], (scope) => {
    registerTools(scope, deps)
    registerCommand(scope, deps)
    return () => {}
  })

  // The settings page talks to the Host over its own prefix route.
  registerApi(ctx, deps)
}

/** Host name recorded in audit events, so machines stay distinguishable. */
export function hostName() {
  let raw
  try {
    raw = process.env.DSH_MEMORY_HOST ?? process.env.HOSTNAME ?? process.env.COMPUTERNAME
  } catch {
    raw = undefined
  }
  const value = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9.-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return value === '' ? 'local' : value.slice(0, 40)
}
