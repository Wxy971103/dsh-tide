# 验收对照（设计文档 §16.2，A1–A31）

这份表说明每个验收项**由什么证明**：自动化测试（文件名 + 用例名）、可复现的手工命令，或
"只做到实现、尚未有专门测试"。诚实标注比全部打勾重要——设计文档自己也这么要求。

复现全部自动化测试：

```bash
cd /data/dsh/home/temp/dsh-memory && npm test        # 65 项，全绿
```

| # | 验收项 | 证据 |
|---|---|---|
| A1 | 首轮注入块与 `runs/<session>/turn-001.json` 逐字节一致 | `test/harness.test.mjs`「the ledger records the block it actually injected, byte for byte」：对实际注入的 text 取 sha256，与台账 `blockSha` 相等，字符数与 `blockChars` 相等 |
| A2 | 超预算按 §5.4 截断，`skipped[]` 有记录 | `test/smoke.test.mjs`「the block truncates sections in the documented order」（1500 预算下 `skipped` 非空、块长 ≤ 预算） |
| A3 | 写 `rule` 不确认不注入；确认后下一轮注入 | `test/smoke.test.mjs`「rules are candidates until confirmed」；`test/api.test.mjs`「pending rules are listed, confirmed from the page, and then active」 |
| A4 | 删除 `.git` 后所有功能仍可用 | `test/smoke.test.mjs`「a memory base without git still works」（无 git 时仍可写、可重载、`status().git === false`）；CLI 全子命令在纯文件模式跑通（手工：`DSH_HOME=… node lib/cli.js status`） |
| A5 | `export` → 干净目录 `import` → 每文件 sha256 一致 | `test/transfer.test.mjs`「a package round-trips and verifies its checksums」 |
| A6 | `--flat` 单文件可被任意模型读懂 | `test/transfer.test.mjs`「a flat export is one readable file with every entry」；`test/api.test.mjs`「the page can ask for a single readable file instead of a package」。手工：`node lib/cli.js export --flat /tmp/memory.md` |
| A7 | 注入失败出现 ⚠️ 告警，不静默 | `test/harness.test.mjs`「an injection failure is reported instead of swallowed」（抛错 + 再注入 `⚠️ 记忆注入失败：…` + 写 `error-*.json`） |
| A8 | `AGENTS.md` 区块外零改动；手改区块内 → 告警不覆盖 | `test/harness.test.mjs`「AGENTS.md projection is idempotent and refuses hand edits」 |
| A9 | git 提交 author/message 含 host 与 session | `test/smoke.test.mjs`「git records who wrote what, with the session in the message」（断言 `DSH Memory|memory@…`、`mem(fact): …`、`session:…`） |
| A10 | 两库各写不同条目 → 合并后都保留，无冲突 | `test/transfer.test.mjs`「two libraries that each wrote something end up with both」 |
| A11 | 同 id 双方都改 → 落 `conflicts/`，注入跳过 | `test/transfer.test.mjs`「an entry changed on both sides lands in conflicts instead of overwriting」（本地条目不动、冲突文件生成；冲突不是条目，故不进注入块） |
| A12 | A 机 hard 删、B 机未改 → 合并后仍是删除 | `test/transfer.test.mjs`「a package cannot resurrect a hard-deleted entry, and flags a delete conflict」前半段 |
| A13 | A 机 hard 删、B 机改过 → 合并提示删除冲突 | 同一用例后半段（`action: 'conflict'`、`reason: 'delete-conflict'`） |
| A14 | 合并中途 kill → 重跑幂等、最终 sha 一致 | **无专门测试**。部分覆盖：导入是"先备份 + 逐条写 + 幂等"（A16 用例证明重跑无副作用）；中途 kill 的崩溃一致性只做了代码层推理，未实测 |
| A15 | 篡改 sha 的包 → 拒绝且库不变 | `test/transfer.test.mjs`「a tampered package is rejected before touching the base」 |
| A16 | 相同导入两次 → 第二次"无差异" | `test/transfer.test.mjs`「a second import of the same package is a no-op」 |
| A17 | `identity.md` 两边都改 → 不自动合并，产冲突文件 | `test/transfer.test.mjs`「identity is never merged automatically; the conflict is written down」 |
| A18 | 合并记录可查（时间/来源机器/统计），可回滚到合并前 | `test/api.test.mjs`「the merge timeline keeps the summary event and drops per-entry bookkeeping」、「merges lists backups and conflict files」；回滚：`test/transfer.test.mjs`「backups are pruned and restore brings the previous state back」 |
| A19 | 删除记录可查（含哪台机器删的），软删与硬删都能恢复 | `test/api.test.mjs`「a hard delete is listed with the title it had and the machine that did it」；软删恢复见 `test/smoke.test.mjs`「forget archives reversibly and hard-deletes with a tombstone」、「archiving remembers the status, so restore puts the rule back」；硬删恢复走备份回滚（`restoreBackup`） |
| A20 | UI 每个动作与 CLI 结果一致（同一 Host 方法） | 结构保证：页面路由 `lib/api.js`、CLI `lib/cli.js`、`/memory` 命令 `lib/command.js` 全部调用同一个 `MemoryStore`/`transfer` 函数，页面侧动作在 `test/api.test.mjs` 逐项覆盖。**没有**做"UI 与 CLI 输出逐字对比"的自动化 |
| A21 | 规则超 P1 预算按 `uses` 下沉为索引行：仍可检索、仍计入条数、注入块不超预算 | `test/smoke.test.mjs`「overflowing P1 rules drop to the index, and the block stops flapping」（`ledger.demoted` 非空、块含 `[P1]`、`budget.used ≤ 3200`）；"仍可检索"由 `memory_recall` 读库实现（索引行不影响条目本身） |
| A22 | 写 P0 预算不足 → 拒绝并给合并/降级建议，旧 P0 逐字不变 | `test/smoke.test.mjs`「a P0 that would overflow the P0 budget is refused, old P0 untouched」 |
| A23 | 规则 `candidate` 不注入；决策 `candidate` 注入且带"待确认" | 规则：`test/smoke.test.mjs`「rules are candidates until confirmed」；决策：`test/smoke.test.mjs`「a candidate decision rides along marked, and a project only matches its cwd」（`confidence: inferred` → candidate → 块内带"待确认"） |
| A24 | 连续 5 轮注入块 hash 完全相同 | `test/smoke.test.mjs`「the block is byte-identical across five rounds of counter churn」（5 轮 uses 递增，`blockSha` 唯一值 1 个） |
| A25 | 预算边缘不抖动：一次会话 P1↔P2 切换 ≤ 1 次 | `test/smoke.test.mjs`「overflowing P1 rules drop to the index…」末段（把 `demoted` 作为 `pinned` 传回，`blockSha` 不变）——降级按会话粘住，因此每会话最多一次切换 |
| A26 | `recall` 默认 ≤5 条、总输出 ≤1500 字，全文走 `memory_get` | `test/harness.test.mjs`「recall answers stay under 1500 characters and still name every hit」 |
| A27 | 压缩后（`compact`）注入块重新出现，台账 `reason: compact` | `test/harness.test.mjs`「the ledger records the block it actually injected, byte for byte」（`onSessionStart(agent, 'compact')` → `ledger.reason === 'compact'`） |
| A28 | 子 agent 无注入但能 `recall`，写入带 `agent: sub` | `test/harness.test.mjs`「lifecycle skips subagents unless configured」（无注入 + 写入条目 `provenance.agent === 'sub'`） |
| A29 | cwd 切到项目外不注入项目块，切回恢复 | `test/smoke.test.mjs`「a candidate decision rides along marked, and a project only matches its cwd」（`/tmp/work/memory/lib` 命中、`/tmp/other` 不命中） |
| A30 | `digest` 每会话一条：写两次覆盖同条 | `test/harness.test.mjs`「memory_digest upserts one entry per session」 |
| A31 | 手改正文 → 下次写入不覆盖，`doctor` 报"外部修改" | `test/smoke.test.mjs`「a hand edit stays usable but shows up as an external modification」（重载后以文件为准，`diagnose` 报 `外部修改：<id>`） |

## 现场修复：AGENTS.md 停在「身份：（未设置）」（2026-11-27）

- 现象：画像已写入（设置页 169/350），`$DSH_HOME/AGENTS.md` 仍为 271 字节的占位版，区块 sha `94f7fd57…` 未变，也没有 `.bak` 备份。
- 根因（两处叠加）：
  1. `project()` 用未裁剪的原文算 sha，却把裁剪后的文本写进文件；`findRegion()` 校验时又裁剪后重算 → 第一次投影成功后每次刷新都被判成"用户手改"，静默跳过。
  2. `onTurnEnd` 从未调用 `scheduleAgentsFile`，投影只在会话开始与卸载时发生。
- 修法：写入与校验对同一段文本运算；`findRegion` 兼容旧哈希（一次迁移）；`onTurnEnd` 补去抖投影；新增测试「AGENTS.md follows a portrait written mid-session」。
- 证据：修复后真实文件 → 300 字节、sha `a49708f9…`、「身份：我是 DeepSeek，网友管我叫「大肥鱼」「鲸鱼娘」…」；宿主 `system-reminder` 随即以新内容重载该文件；`npm test` 70/70。

## 画像（我是谁 / 用户）
signature：`test/smoke.test.mjs`「portraits are written, limited, and reach the injected block」（104/250 与 162/350 实写）、`test/harness.test.mjs`「memory_portrait rewrites the injected portrait and enforces its limit」；现场：`/memory/api/overview` 返回 `identity.chars 104`、`user.chars 162`，`inspect` 的块里「## 我是谁 / ## 用户」两段就位。

## 真实宿主上的现场证据（2026-11-27）

插件装进真实 web profile 后，用真实模型（workbuddy-cn / deepseek-v4.1-flash）在真实
`DSH_HOME=/data/dsh` 上跑会话，逐项核对到的产物：

| 产物 | 实测 |
|---|---|
| `/data/dsh/memory-runs/<session>/turn-001.json` | `reason: startup`、`channel: agent.inject`、`budget.used: 390/3200`、`blockSha` 64 位 |
| `turn-002.json` | `reason: turn-end`，说明回合结束的重注入真的发生了（这是上面第 1 个坑修好之后的证据） |
| `/data/dsh/memory/facts/*.md` | 两条 fact，由模型自己调 `memory_write` 写入 |
| `git -C /data/dsh/memory log` | `mem(fact): 首次注入排障完成` 等提交 |
| `/data/dsh/AGENTS.md` | 271 字节，含 `<!-- dsh-memory:begin v1 sha=… -->` 区块；下一次会话里它作为工作区指令被读到 |
| `http://127.0.0.1:3080/memory/api/overview` | 字段与本地 `overview()` 完全一致（`warnings`/`lastMerge`/`deletions`/`superseded` 都在） |
| `/memory/api/entries` `/ledger` | 能列出上面那两条 fact 与那次会话的两轮注入 |
| `POST {action:'export', flat:true}` | 返回 `{flat:true}`——用来确认 3080 里跑的就是当前代码 |

## 明确没有覆盖的部分

1. **浏览器层**：环境里没有浏览器控制，也不冒充（skill `verification.md` 禁止用假 React /
   自制渲染器代替）。页面侧做了三层：①静态契约（`test/client.test.mjs`）；②**真 React 18 + jsdom**
   的渲染冒烟（`/data/dsh/home/temp/rendercheck/check.mjs`，真 React、真 DOM 实现，只用来抓渲染期
   异常，不判断外观）；③真实 web 宿主上 `/memory/api/*` 的 HTTP 往返。像素级外观、hover、焦点环、
   滚动位置仍未验证。
2. **A14（中途 kill）**：未实测崩溃一致性。
3. **A20**：UI 与 CLI 的一致性靠"共用同一批 Host 方法与同一份测试"，没有做逐字对比。
4. **真实宿主内的"新会话"注入**：`dsh web` 里新建会话这一动作需要在 GUI 里由用户触发；本环境
   已在 headless 真实模型会话里验证了启动注入、回合结束重注入、台账、AGENTS.md 投影、
   `memory_write`/`memory_status`/`recall` 全链路（见 README「验证记录」）。

## 现场修复：设置页整块空白（2026-11-27）

**现象**：设置里点开「记忆」，左侧导航有这一项，右侧内容区全白；宿主 Slots 里
`settings.section` 的 `memory` 占用者是 `active: false`（其余九项都是 `true`）。

**根因**：`client.js` 里「冲突与待确认」那个 candidate 列表的 `h(Panel, props, 函数)` 少了一个
`)`。手写 `h(...)` 不写 JSX，少括号不会语法报错——它把后面的 `h(Notice, { notice })` 变成
Panel 的第四个参数，`children` 于是成了数组；`Panel` 里 `children(state.data)` 抛
`TypeError: children is not a function`，React 没有任何边界兜着，直接把整个 section 卸载 →
右半屏空白。

**怎么定位的**：`Slots` 显示 `active:false` 后，用真 React + jsdom 把 bundle 挂起来逐个点 tab，
一次就复现了 `children is not a function`，再用括号扫描（逐个 `h(Panel,` 数顶层实参）锁定
到那一行只有 4 个实参。

**修法**：
- 重写该面板为块体箭头 + 一个 `list(state, retry, emptyText, readRows, renderRow)` 小工具，
  每个 `h(Panel, …)` 都是三个实参。
- 每个标签页外面套 `PanelBoundary`（`getDerivedStateFromError`），整个 section 再套一层：
  单个面板崩掉只在自己格子里显示「这个面板渲染失败：…」+「重试」，整页不再空白。
- 回归：`test/client.test.mjs` 新增两条——每个 `h(Panel, …)` 恰好三个实参；边界组件与
  `panelFailed` 文案在位。测试总数 65 → 67。

**证据**：`node /data/dsh/home/temp/rendercheck/check.mjs` 依次点开六个 tab 全部渲染成功
（overview 1373 字 / entries 1579 / merges 1778 / conflicts 1963 / deletions 2034 / ledger 2158，样例数据里带冲突文件、备份、台账轮次），
无 `PANEL_BUG` 日志；线上 3080 的 `plugins/??dsh-memory/client.js&rev=51a6069c291d` 返回
55051 字节（gzip 后 53610 = 本地 53543 + 67 字节 sourceMappingURL），内容包含 `PanelBoundary`。
