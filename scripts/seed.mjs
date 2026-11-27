import { MemoryStore } from '../lib/store.js'
import { resolveConfig } from '../lib/index.js'
import { resolvePaths } from '../lib/paths.js'

const env = { DSH_HOME: process.env.DSH_HOME }
const config = resolveConfig({ git: false, agentsFile: 'off' })
const paths = resolvePaths(config, env)
const store = await new MemoryStore({ paths, config, host: 'seed' }).init()
store.writeSingleton('identity', '我是 YG 的长期协作者，中文为主，先给结论再给理由。')
store.writeSingleton('user', 'YG：后端出身，偏好 Go 与 TypeScript，讨厌猜测式的空话。')
const rule = store.write({ kind: 'rule', priority: 'P0', title: '不加免责声明', summary: '不加免责声明，不写"作为 AI"', body: '直接给结论。', confidence: 'stated' }).entry
store.confirm(rule.id)
store.write({ kind: 'preference', title: '中文回复', summary: '始终用中文，代码注释也用中文', confidence: 'stated' })
store.write({ kind: 'project', title: 'dsh-memory 插件', summary: '按设计稿实现 V1a 核心', body: '目标：注入、八工具、台账。', confidence: 'observed' })
store.write({ kind: 'fact', title: '部署机规格', summary: '生产机 4C8G Debian 12', confidence: 'stated' })
await store.shutdown()
console.log('seeded at', paths.root)
