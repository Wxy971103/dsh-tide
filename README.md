# dsh-tide

[![test](https://github.com/Wxy971103/dsh-tide/actions/workflows/test.yml/badge.svg)](https://github.com/Wxy971103/dsh-tide/actions/workflows/test.yml) [![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness 的长期记忆插件：一个可读、可改、可带走的记忆库，加上有预算上限的注入、九个记忆工具、`/memory` 命令和 `dsh-tide` CLI。

记忆不是黑盒向量库——每条记忆都是一个带 frontmatter 的 Markdown 文件，放在 `$DSH_HOME/memory/` 这个独立 git 仓库里，你可以直接看、直接改、直接 `git log`。

## 名字

- 包 / 仓库：`dsh-tide`（潮汐：记忆像潮水，涨落有序——注入有预算，退潮时退回文件里，要用再捞）。
- 命令与工具名保持 `memory_*` / `/memory` / `dsh-tide`，与插件版本解耦，换名字不影响已有会话里的调用。
- AGENTS.md 区块的标记行仍是 `<!-- dsh-memory:begin … -->`：这是已经落在用户文件里的格式，改名会认不出旧区块，所以按兼容保留。
- 设置页路由仍是 `/memory/api`。

## 安装

```bash
# 从本地目录安装（推荐先看一眼 cordis.patch.yml）
dsh plugin --profile web add /path/to/dsh-tide
dsh --profile web "你好"        # 首次运行会初始化记忆库
```

图形界面里也可以走「设置 → 插件」，用「安装本地插件」指向这个目录（等价的 bundle 安装流程：读 `cordis.patch.yml`，往 profile 的 `cordis.yml` 里插一行 `memory`）。

插件只依赖 Node 内置模块（`node:fs`、`node:crypto`、`node:path`、`node:child_process` 等），装进 profile 后不需要构建，也不需要给 profile 加任何依赖。

要求：Node ≥ 20、DSH ≥ 0.2（在 0.2.2-rc.5 上开发与验证）。git 可选——没有 git 也能用，只是少一层提交历史。

## 它在什么时候说话

| 时机 | 行为 |
| --- | --- |
| 会话开始（startup / resume / compact） | 把一个有预算上限的 `<memory-context>` 块注入到本轮提示里，排在用户输入之前 |
| 每轮结束 | 记忆有变化时重新注入一次（带"（记忆更新；仍不得覆盖用户当前指令）"前缀）；块 hash 没变则什么都不做 |
| 子 agent | 默认不注入（`injectSubagents: false`）——子 agent 的上下文只该来自父 agent 的交代 |
| 注入失败 | 再注入一条 `⚠️ 记忆注入失败：<原因>` 并把错误写到台账目录，**绝不静默降级为"没有记忆"** |

注入块不含 `uses`、`updated` 这类会随访问变化的时间戳字段，因此同一份记忆两次渲染逐字节相同——否则注入块每轮都"变"，等于每轮都在提醒模型"记忆刚更新"。

## 记忆库长什么样

```
$DSH_HOME/memory/
├── identity.md                 我是谁（默认 ≤350 字，可配）
├── user.md                     用户是谁（默认 ≤900 字，可配）
├── rules/                      硬规则（P0/P1/P2 三级）
├── preferences/  decisions/  lessons/  facts/  projects/  sessions/
├── archive/                    归档（软删）
├── conflicts/                  待人工裁决的冲突
├── .audit/events.jsonl         append-only 审计日志
├── sync-state.json             导入导出记账（含每台机器的合并基线）
├── index.md                    派生索引
└── log.md
```

一个条目就是一个文件：

```markdown
---
id: f-20261126-项目部署在-k8s-集群上-8b6c
kind: fact
title: 项目部署在 k8s 集群上
summary: 项目部署在 k8s 集群上
status: active
confidence: stated
scope: global
tags:
  - stub
created: 2026-11-26T11:35:27+00:00
updated: 2026-11-26T11:35:27+00:00
uses: 0
provenance:
  session: session-31ff7600-908b-4cc8-9695-c1a89b919e50
  turn: 1
  quote: 请记住：项目部署在 k8s 集群上
---

用户原话：项目部署在 k8s 集群上
```

七类记忆：`rule`（硬规则，**必须你确认后才注入**）、`preference`、`decision`、`lesson`（踩坑）、`fact`、`project`（按 cwd 匹配）、`digest`（每会话一条，只注入最近一条）。

## 写入时会发生什么

每次写都过四道门：

1. **密钥扫描** —— `sk-…`、`ghp_…`、`AKIA…`、私钥块、超长 base64 一律拒绝；
2. **查重分级** —— 指纹相同直接拒绝并提示复用；相似度 ≥0.95 拒绝，0.80–0.95 写入但告警；
3. **矛盾检测** —— 同类型、结论词相反（"要…"/"不要…"）的条目会开一个 `conflicts/<id>@<host>-<ts>.md` 等人工裁决；
4. **长度** —— summary ≤50 字、body ≤4000 字、规则按 P0/P1/P2 分级限长。

`rule` 落盘时是 `status: candidate`，**不注入**，直到你 `/memory confirm <id>`。P0 规则满 300 字会拒绝新写入，而不是悄悄挤掉旧规则。

## 九个工具

| 工具 | 用途 |
| --- | --- |
| `memory_write` | 写一条记忆（kind/title/summary/body/tags/confidence/priority/scope/supersedes） |
| `memory_recall` | 按关键词召回，默认 5 条、每条约 300 字 |
| `memory_get` | 按 id 或记忆库内路径取全文 |
| `memory_digest` | 本会话摘要（同会话重复写会 upsert） |
| `memory_supersede` | 用新版本取代旧条目（双向链接） |
| `memory_forget` | 归档（可恢复）或硬删（留墓碑） |
| `memory_status` | 库状态：各类条目数、预算用量、待确认、冲突 |
| `memory_confirm` | 确认一条 candidate（规则可同时定优先级） |
| `memory_portrait` | 重写「我是谁 / 用户」画像（整段替换，默认上限 identity 350 / user 900 字） |

## 「我是谁 / 用户」怎么填

注入块最上面两段不是条目，是两个单例文件：`identity.md`（默认 ≤350 字）与 `user.md`（默认 ≤900 字），两个数都能用 `portraitIdentity` / `portraitUser` 改。它们**不会自己从条目里长出来**——条目是素材，画像是摘要，得有人写。

三条写入路径，效果一样（都走 `store.writePortrait`）：

| 入口 | 用法 |
| --- | --- |
| 设置页 | 「记忆」→「我是谁 / 用户」右侧「编辑」，改完点保存 |
| 聊天命令 | `/memory portrait` 查看；`/memory portrait user 王总，全栈工程师…` 重写 |
| CLI | `dsh-tide portrait identity "…"` |
| agent 工具 | `memory_portrait(target, text)`，注入块末尾的写入契约会提醒模型做这件事 |

**为什么画像不是越长越好**：这两段每轮都注入，字数直接变成每轮的固定成本；而且画像一旦长成档案，就会和条目重复、各自变旧。规则是：**画像只放长期不变的身份与口味**（谁、什么水平、怎么合作），具体项目状态、技术细节、踩过的坑都写条目，需要时 `memory_recall` 捞。

真想放更长的档案：把 `portraitUser` 调到 1200–2000，同时把 `budget` 相应调大，否则注入块会按截断顺序（digest → project → P2 索引 → 决策 → P1 → 偏好）挤掉别的段。

### 谁维护它

**画像是我（agent）自己维护的，不需要每次征求同意。** 写入契约里写着：察觉到长期稳定的好恶、语气习惯、合作方式，就用 `memory_portrait` 重写整段。你把话说一遍，它就该出现在画像或条目里，而不是每次问你「要不要我记住」。

你也可以随时改（设置页 / `/memory portrait` / CLI），改完以你写的为准——画像冲突时不自动合并，后者覆盖前者，审计里留着两份。

### 观察与「记仇」的约定

| 场景 | 写法 |
| --- | --- |
| 发现稳定的口味/习惯/合作方式 | `memory_portrait` 更新画像（整段） |
| 被批评、被纠正、踩了雷 | `memory_write` 写 `lesson` 或 `fact`，`tags` 含「摩擦」，正文带当时原话 |
| 日常观察但还没到画像级别 | `memory_write` 写 `preference`/`fact`，`tags` 含「观察」 |

「记仇」不是攒情绪，是攒依据：记下哪句话让人不舒服、哪类回答被骂过，下次别再犯。

规则与门禁和条目一致：整段替换（不是追加）、超长直接拒绝并告诉你差多少字、含密钥拒绝、每次写入进审计与 git。写完后**下一轮注入**生效。

## `/memory` 命令

```
/memory status                          库状态与预算
/memory rules                           规则列表（按优先级）
/memory recall <词>                     召回
/memory get <id>                        看全文
/memory why <id>                        这条从哪来的（来历 + 审计事件）
/memory audit [n]                       最近 n 条审计
/memory note <原话>                     把你的原话直接记成事实
/memory portrait [identity|user] [文本]   查看或重写「我是谁 / 用户」画像
/memory confirm <id> [P0|P1|P2]         确认待确认条目
/memory forget <id> [hard]              归档 / 硬删
/memory index                           重建 index.md
/memory doctor                          体检：重复 id、断链、超长、坏时间戳
/memory export [目标路径] [--local]     打导出包
/memory import <包路径> [--dry-run] [--replace] [--local]
/memory backups | /memory restore <名>  备份与回滚
```

## 设置页

装上插件后，Web 界面的 **设置 → 记忆** 里会多一个页面。设计文档的五个标签之外多了一个"条目"标签：只看候选条目不够用，删错了要能恢复，硬删前要能看见自己在删什么。

| 标签 | 看什么 | 能做什么 |
|---|---|---|
| 概览 | 各类条目数、生效/待确认/已取代/已归档、冲突与硬删数量、identity/user 字数对上限（并提示注入时只用前 250/300 字）、上次注入用量、最近一次合并、上次同步、git 是否可用、被跳过的坏文件 | 导出记忆包、备份、重建索引、直接改 identity / user（二次确认） |
| 条目 | 全部条目，可按类型、状态、关键词筛选 | 看正文/来历/审计，确认、归档、恢复、硬删（二次确认，删前自动备份） |
| 合并记录 | 导入导出时间线（来源机器、条数、冲突数）、备份列表 | 填包路径先看导入计划再导入（merge / 覆盖）、导出、立即备份、用某个备份覆盖当前记忆库（二次确认） |
| 冲突与待确认 | 冲突文件（哪条条目、来自哪台机器）、等确认的条目；规则可当场定 P0/P1/P2 | 对冲突逐条裁决：保留本地，或采用导入进来的正文（二次确认，决定记审计、文件移到 `conflicts/resolved/`）；确认、归档，展开看正文与来历 |
| 删除记录 | 从审计派生的墓碑：条目、类型、删除它的机器、时间 | —（硬删只从工具、命令或"条目"页发起） |
| 注入台账 | 每次会话、每个回合注入了什么：字数/预算、条目、被省略的条目及原因、整块 sha；注入失败单独标红 | — |

硬删、导入、回滚、改单例、裁决冲突都要第二次确认；硬删和回滚前会自动备份。页面和 `/memory`、CLI 走同一套 Host 方法，所以三者看到的状态永远一致。

页面在每次请求前比对审计日志与条目目录的指纹，所以别处（CLI、另一个窗口、直接改文件）的改动下次刷新就能看见；解析不了的文件不会静默消失，会在概览页列出来。

### 页面背后的接口

页面通过插件自己注册的 Host 路由取数（`webServer.register`，同源 fetch）：

```
GET  /memory/api/overview
GET  /memory/api/entries?kind&status&q&includeArchived=1
GET  /memory/api/entry?id=…
GET  /memory/api/merges
GET  /memory/api/deletions
GET  /memory/api/ledger[?session=…]
POST /memory/api/action     { action, id?, …, confirm? }
```

它不碰宿主数据，也不经过 DSH 的 `/api` 面：读的是记忆库，写的是记忆库。每次请求先比对审计日志的指纹，所以别的进程（命令行、另一个窗口）改过的内容，下一次读取就可见。

## CLI

```bash
dsh-tide status
dsh-tide recall 部署
dsh-tide export ~/memory-export.tar.gz
dsh-tide import ~/other-host.tar.gz --dry-run   # 先看计划再落地
```

`dsh-tide import` 默认是三方合并：以"上次与该主机同步时的一致状态"为基线，只有一方改动的自动前进，双方都改的落到 `conflicts/`，`identity`/`user` 永不自动合并。导入前自动备份，任何一步校验失败就整体不动。

## 配置

在 `cordis.patch.yml` 里改：

```yaml
- insert:
    - id: memory
      name: dsh-tide
      config:
        budget: 4000              # 注入总预算（1500–6000 字）
        portraitIdentity: 350     # 「我是谁」上限（60–2000 字）
        portraitUser: 900         # 「用户」上限（60–2000 字）
        agentsFile: global        # off | global | project —— 把记忆投影到 AGENTS.md
        injectSubagents: false    # 子 agent 是否注入
        reinjectOnResume: true
        reinjectOnCompact: true
        reinjectOnChange: true
        git: true                 # 每次写入提交一次，git 不可用时自动退化为纯文件模式
        ledgerRetentionDays: 30
        backupCount: 10
        recallLimit: 5
        root: /custom/path        # 默认 $DSH_HOME/memory
```

## AGENTS.md 投影

开启 `agentsFile` 后，插件会在 `AGENTS.md` 里维护一个带 sha 校验的区块：

```markdown
<!-- dsh-memory:begin v1 sha=… -->
## 长期记忆（由 dsh-tide 生成，勿手改）
身份：…
硬规则：
1. …
完整记忆：`$DSH_HOME/memory/`，需要时用 memory_recall。
<!-- dsh-memory:end -->
```

区块内容 = 「我是谁」压成一行取前 200 字（为空写「（未设置）」）+ 全部 P0 硬规则 + 一行指针，整个区块不得超过 2048 字节。

**什么时候刷新**：会话开始（startup / resume / compact）、每轮结束（去抖 5 秒）、插件卸载时补写一次。也就是说画像或 P0 规则一改，下一轮结束（或下个会话开始）就会同步到文件里，不需要重启。

只碰区块内部；你在区块里手改过（sha 不符）就只告警、不覆盖；首次写前会留 `AGENTS.md.bak.<ts>`。区块头里的 sha 是**写入内容**的哈希，用来判断"这行还是不是我写的"，不是安全校验。

## 四个已知的坑（都已修）

1. **回合结束时 agent 仍报 `running`**：`agent/turn-stopping` 触发时 status 还是 `running`，早期版本把它当成"用户还在等回答"，于是每轮结束的重注入静默跳过——启动注入正常，记忆更新却永远注入不进去。现在只在 `waiting`（确实在等人类）时跳过。
2. **注入消息没有 id**：宿主把消息队列按 `message.id` 去重，缺 id 就等于所有注入共用同一个 `undefined`。一旦上一条注入还没被消费（同一步里连着注入两次），第二次会抛 `message "undefined" is already pending`，启动注入就这么在我自己的真实宿主里失败过。现在每条注入都带 `memory-<session>-<turn>-<uuid>` 的 id，并有回归测试守着。
3. **少一个括号，整页空白**：页面是不写 JSX 的手写 `h(...)` 代码，`h(Panel, props, 函数)` 里少一个 `)` 不会报语法错——它只是把后面的 `h(Notice, …)` 变成第四个参数，于是 `Panel` 拿到的 `children` 成了数组，`children(data)` 抛 TypeError，React 把整个 section 卸载，用户看到的就是设置面板右侧全白。现在每个 panel 外面都套了错误边界（单个面板出错只在自己格子里报错并给「重试」按钮），并有一条静态测试检查每个 `h(Panel, …)` 恰好三个参数。

4. **自己写的区块被自己判成"手改"**：区块头的 sha 原本按未裁剪的原文算，而读回来校验时按去掉尾部空白的内容算，两者不等——于是第一次投影成功后，**之后每一次刷新都被当成"用户手改过"而跳过**，只留一条 warning。表现就是画像改了、AGENTS.md 一直停在「身份：（未设置）」。现在写入和校验用同一段文本，并且兼容旧版本写下的哈希（一次迁移机会），另加了一条"会话中途改画像、回合结束文件必须变"的回归测试。

改动宿主侧代码（`lib/`）要重启 `dsh web`，或在插件管理里把 dsh-tide 关掉再打开；只改 `client.js` 的话，页面下次请求就拿到新内容。

## 台账

每次注入都在 `$DSH_HOME/memory-runs/<session>/turn-NNN.json` 留一份记录：预算用了多少、注入了哪些条目（路径 + sha + 字数）、哪些被截断以及原因、整块的 sha。注入失败时同目录会有 `error-<ts>.json`。

## 许可证

MIT，见 [LICENSE](LICENSE)。

## 状态

写完并在一台真实的 DSH 桌面上跑了三个多星期：注入、九个工具、设置页六个标签、导入导出与三方合并、AGENTS.md 投影、真实模型会话里都验证过。剩下的已知边界写在 [VERIFICATION.md](VERIFICATION.md)，包括"没有浏览器就做不了像素级验证""合并中途被 kill 的幂等性只靠设计保证"。

## 测试

```bash
npm test     # 69 项：单测、假 ctx 生命周期、导出导入、设置页接口、浏览器端契约
```

分组如下，任何一组失败都说明对应的一层坏了：

| 文件 | 覆盖什么 |
|---|---|
| `test/smoke.test.mjs` | 存储、四道门禁、渲染预算与截断、P0 预算拒绝、P1 溢出下沉与块 sha 稳定（5 轮）、归档/硬删/恢复与墓碑、取代链、git 提交身份、无 git 可用、手改外部修改检测、配置夹取 |
| `test/harness.test.mjs` | 假 ctx 装载：九个工具与 `/memory` 命令注册、recall 往返与 1500 字上限、注入形状与唯一 id（连续两次未消费的注入不冲突）、台账逐字节一致、compact 重注入、子 agent 跳过与 `agent: sub` 标记、注入失败可见、AGENTS.md 幂等与手改拒绝、lossless JSON |
| `test/transfer.test.mjs` | 导出包往返与校验、重复导入幂等、双侧改动进冲突、篡改包被拒、单例冲突、备份裁剪与镜像回滚、单文件导出、墓碑（硬删不复活 / 删除冲突）、两库合并 |
| `test/api.test.mjs` | 设置页接口：概览计数与 git 诚实、确认/归档/恢复/硬删（含二次确认与墓碑）、冲突裁决（采用/保留）、坏包被拒、坏文件告警、台账（含注入失败行）、合并时间线、导出包与单文件、单例改写、跨进程可见性 |
| `test/client.test.mjs` | 浏览器端静态契约：语法、只 `require('react')`、只注册 `settings.section`、无字面颜色、主题 token 白名单、中英字典键齐全且无孤儿键、只打自己的接口前缀、每个 `h(Panel, …)` 恰好三个参数、错误边界在位（单个面板崩掉不会整页空白） |

想在真实宿主里看一眼页面：

```bash
DSH_HOME=/tmp/dsh-tide-try dsh plugin add /path/to/dsh-tide
DSH_HOME=/tmp/dsh-tide-try dsh web --port 3457 --host 127.0.0.1 --no-open
# 日志第一行给出带 token 的地址，打开后进 设置 → 记忆
```

## 单文件导出（给别的模型看）

```bash
node lib/cli.js export --flat ~/memory.md
```

一个 markdown 文件：身份、用户、按类型分节的每条记忆（标题 + 摘要 + 正文）、待裁决冲突列表。没有清单、没有压缩包、没有校验和——目的就是"贴给另一个助手就能读懂"。设置页的「合并记录」里也有同样一个按钮。

## 体检（`doctor`）

`memory doctor` / `/memory doctor` 检查：坏文件、取代链断链、缺优先级的规则、超长规则、identity/user 超字数、P0 超 300 字，以及**外部修改**——有人手改了条目正文，文件就不再匹配审计里记下的写入 hash，这里会报出来（但正文照旧以文件为准，插件绝不覆盖你的手改）。

## 两个内部约定

- **工具返回值必须是 lossless JSON**：`execute` 的返回值会在 `lib/tools.js` 里过一遍 `lossless()`（丢 `undefined`、日期转 ISO、`NaN`/`Infinity` 转 `null`）。少一次就会在真实会话里得到 `invalid output: value is not lossless JSON`，整次工具调用失败。
- **台账里的 turn 是"这条注入落在哪一轮"**：会话开始时是 `currentTurn + 1`（即将运行的那轮），回合结束时同样是 `currentTurn + 1`（下一轮），所以同一轮不会被覆盖。

## 验证记录（真实模型会话）

在 headless 真实会话里（workbuddy-cn / deepseek-v4.1-flash）跑过三轮：

- 会话开始：模型收到的第一条 user 消息就是注入块（`<memory-context version="1" budget="390/4000" …>`），台账 `turn-001.json` 同步生成，`channel: agent.inject`。
- 回合内：`memory_status` + `memory_write` 调用成功（修掉了 `invalid output: value is not lossless JSON`），条目落盘、审计写入、`git log` 出现 `mem(fact): …`。
- 回合结束：块内容变了 → 第二次注入出现在同一会话里（"记忆快照已更新…"），台账 `turn-002.json`；AGENTS.md 投影同步落盘（271 字节，含 begin/end 标记）。
- 模型自己学会了把教训升为规则：「可以把这条教训升为规则（P1/P2，需你确认后才会注入）」。

页面侧在真实 `dsh web` 宿主上验证过：模块清单与 `plugins/??dsh-tide/client.js&rev=…` 投递、`/memory/api/overview`、`/entries`、`/ledger`、`/merges`、导出与导入计划、冲突裁决、硬删墓碑，以及"另一个进程写入后页面立刻看到"。

逐项验收对照（A1–A31）见 `VERIFICATION.md`。

## 已知边界

- 没有浏览器控制的环境里，页面只在语法、清单、主题与契约层面验证过（无字面颜色、不 import 任何 Harness Client 包、文案全部走 locale、六个标签的文案与接口字段对得上）；真实渲染效果仍需打开页面看一眼。UI/UX 复核做了两轮，两轮的问题全部落地：第一轮 15 项（remount 丢反馈、git 恒错、缺导入与删除入口、墓碑列不可达、台账失败行被当普通回合等），第二轮 4 项（6 个文案键缺失、导入计划吞错、面板之间不互刷、user 上限与注入预算不一致）。第二轮的文案键问题现在是测试守着的：页面要的每个键都必须在两种语言里存在，且没有孤儿键。
- 页面不导出 Config schema（profile 安装的插件只有自身依赖，拿不到 schemastery），配置值在代码里校验并夹取到合法区间。
- 注入块里不放 `uses`/`updated`：这两个字段随注入变化，放进去会让块 sha 每轮都变、触发无意义的重注入。
- 设置页比设计文档多一个"条目"标签：只列候选条目不足以下手，归档后要能恢复、硬删前要能看清删的是什么。

## 设计

最初的构想与验收清单见 `dsh-tide-design.zh.md`（v0.9）。
