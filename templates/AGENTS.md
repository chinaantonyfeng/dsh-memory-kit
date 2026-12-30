# AGENTS.md — 使用 dsh-memory-kit 的项目工作约定（模板）

> 把本文件放到你的项目根目录，按项目实际情况修改。它告诉每个新会话的 agent
> 如何读写长期记忆（`memory_*`）与记忆台账（`ledger_*`），从而让新会话能接上旧会话继续干活，
> 不忘记定过的决策，也不忘记「现在做到哪、下一步做什么」。
> 记忆台账由本套件随包携带的第三方 MIT 插件 `dsh-ledger-memory` 1.7.0 修补副本（作者陈黛华，基于 1.7.0 已修改，见 THIRD_PARTY_NOTICES.md 与 vendor/dsh-ledger-memory/MODIFICATIONS.md）提供：左侧「记忆系统管理」→「记忆台账」页签与 `ledger_*` 工具，无需另外安装。项目主数据在记忆库 `memory_projects`（名称/分类/标签/状态/工作区与台账目录绑定）。

## 一次性准备（装好后就不必重复）

- **技能要先装进 DSH 才能在技能目录里看到**：在插件包目录运行 `powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"`，它把 `dsh-memory-kit`（使用）、`dsh-memory-kit-mariadb-install`（安装 MariaDB 11.8.8 实例）、`dsh-memory-kit-migrate`（旧 SQLite → MariaDB）复制到 `%USERPROFILE%\.dsh\skills\`。**新开会话**后技能目录里才有这三份技能；看不到时直接读插件包 `skills/<技能名>/SKILL.md`。
- 没装数据库：读安装技能 `dsh-memory-kit-mariadb-install` 并按它运行安装脚本（Windows 官方 ZIP、校验、只监听 127.0.0.1、建 utf8mb4 库与专用账号、写受限密码文件与 `~/.dsh/memory/config.json`）。
- 旧 SQLite 数据：读迁移技能 `dsh-memory-kit-migrate`，先备份、`memory_migrate` 默认 dry-run 预检 → 正式迁移 → 校验通过才切后端。
- 新项目第一次用台账：调用 `ledger_init({ active: "LEDGER.md", decisions: "DECISIONS.md", archiveDir: "_ledger-archive" })`（可加 `journal`/`lessons`/`logDir`）；只是一次性排查问题用 `ledger_note`，不建完整台账。

## 会话开始时（接班，先读磁盘再动手）

1. **数据库记忆**：`memory_status`（确认后端与条数）→ `memory_recent`（最新状态）→ 用任务关键词 `memory_search`（跨项目才传 `allProjects:true`）→ 需要全文 `memory_get(id)`。被取代/归档的条目不在搜索里，但 `memory_get` 仍可查档。
2. **记忆台账**：`ledger_status`（是否存在、修订号）→ `ledger_read({ target: "active" })` 读当前状态 / 下一步 / 硬约束 → 相关决策卡 `ledger_read({ target: "decisions", entry: "D<n>" })`、教训 `ledger_read({ target: "lessons", entry: "L<n>" })` → 有交接单先读 `_handoff/` 里最新那份（`ledger_read({ target: "journal" })` 或 `ledger_log` 回看历史）。
3. **不信旧对话记忆**：数据库记忆保存结论，台账保存当前状态与下一步；两者**不会自动合并**，靠下面的工作流程同步。看到结果带 `STALE` 先 `memory_verify` 再采用；需要被压缩掉的逐字原文用 `ledger_recall({ from, to })` 回读。

## 做的时候（边做边记，别攒到最后）

- 用户确认了长期决策 / 架构选择 → `memory_commit({ title, body, kind: "decision", tags })`，写清「选了什么、为什么、边界、如何验证」。
- 可复查的环境事实、跑通的机制、踩过的坑 → `memory_commit({ kind: "fact" | "lesson" })`。
- 可变化的当前状态 → `kind: "state"`（保鲜期短，过时先 `memory_verify`）；流水/笔记/目标 → `kind: "note" | "journal" | "goal"`。
- 重要节点在台账里追加一条进展：`ledger_write({ target: "active", mode: "append", ifRevision: <刚读到的修订号>, content: "- YYYY-MM-DD HH:mm [会话号] 做了什么/验证了什么/下一步" })`。**append 必须显式写 `mode:"append"`**，否则会被当成整份替换而拒绝。
- 只写结论、证据路径与下一步；不要把整篇日志灌进记忆。

## 会话结束时（硬门，顺序别换，两套都要写）

1. `ledger_write`（`target:"active"`, `mode:"append"`, 带 `ifRevision`）：本回合完成的事、验证结果、未解决问题、下一步。
2. `ledger_log_write({ title, did, goal, issues, next })`：写一条 L1 摘要（意图与阻塞，机器记不下）。
3. `ledger_triage({ keep: [...], stash: [...], drop: [...] })`：`keep` 只放「下一轮不知道就会做错」的硬信息（最多 12 条）；`stash` 是以后可能要查的细节（`{what, where, why}`，落到 `_stash/`）；`drop` 是过时内容。
4. 同步长期记忆：本回合结论 `memory_commit`（或 `memory_write` 传 `id` 更新）。新结论取代旧结论时传 `supersedes: "旧id,另一个旧id"`（旧条目变 `superseded` 并停止出现在检索里，取代链保留在图谱）。
5. 长任务做到一半要换方向 / 交给下一场：`ledger_handoff({ title, did, state, next, files, blocked })` 写交接单。

> 插件在回合末会实检：缺了 `ledger_write`(append) 或 `ledger_triage` 会催补；没落盘的进展在自动压缩后就没有副本了——**先落盘再结束回合**。压缩后插件会重新注入台账与胶囊，需要原文用 `ledger_recall`，不要凭印象补写。

## 台账工具速查

| 工具 | 用途 | 要点 |
|---|---|---|
| `ledger_status` | 看台账是否存在/修订号/行数 | 接班第一步 |
| `ledger_init` | 新项目初始化台账 | `active`/`decisions`/`archiveDir` 必填 |
| `ledger_read` | 读 active / decisions / lessons / goals / journal / archive | 长文件用 `entry:"D<n>"` 只取一条 |
| `ledger_write` | 写台账（`mode:"append"` 追加；整份改当前状态才 `replace`） | 带 `ifRevision`；条目行首写会话号 |
| `ledger_log_write` | 写 L1 回合摘要 | title/did/goal/issues/next |
| `ledger_triage` | 回合收尾分流 | keep/stash/drop |
| `ledger_note` | 一次性问题/调研记录 | 写进 `问题记录/` 或已有 notes 目录，不覆盖旧文件 |
| `ledger_handoff` | 写交接单 | 新会话先读它 |
| `ledger_log` | 回看历史（按需） | 不注入上下文，别全量读 |
| `ledger_recall` | 读回被压缩的逐字原文 | 先 `mode:"index"` 再 `mode:"events", seqs` |
| `ledger_goals` / `ledger_lessons` | 目标树 / 教训经验卡 | 教训必填 `cause`，经验必填 `source` |
| `ledger_archive` | 活跃台账过长时归档 | `entries` 必须是逐字连续片段，`newActive` 为整理后全文 |
| `ledger_checkpoint` | 自然停顿点让用户选处置方式 | 不记录 / 只记台账 / 记台账+压缩 / 记台账+交接单 |

原则：`PRINCIPLES.md` 只有用户能改，agent 只能用 `ledger_propose_principle` 提议；`ledger_compact`/自动压缩由插件按水位触发，不要抢着压。

## 检索与保鲜

- 没有配置 embedding 时：检索使用关键词、完整子串、标签与中文 bigram；仍可正常读写与迁移（向量是可选项，但推荐启用）。
- 配置了 embedding 时：向量语义命中 + 文字命中合并；服务不可用自动降级为文本检索并给出提示。
- 检索只返回 `active` 条目；结果上的 `STALE` 表示超过保鲜期（`state/fact/note` 默认 30 天，其它默认 365 天），复核前先 `memory_verify`。
- 定期用 `memory_stale` 看待复核项：仍正确 → `memory_verify({ ids })`（不重写正文）；过时 → `memory_write` 更新或 `memory_seal({ ids, mode:"archived", reason })` 作废。

## 不要写入记忆 / 不要做

- 密码、API key、令牌、私钥、一次性验证码、真实 `.env` 内容、个人隐私。
- 未确认的猜测当成事实；长篇原始日志（保留结论与文件路径/行号即可）。
- 迁移到 MariaDB 后不要同时手写 SQLite，本套件不做双写；以 `memory_status` 显示的后端为准。
- 不要替用户切换记忆库：工作台在有可用绑定记忆库时已隐藏「设为记忆库」按钮，后端也会拒绝未显式确认的跨库切换；确需更换由用户先备份、再手工改 `config.json` 的 `mariadb.database`。
- 需要肉眼确认记忆系统或数据库状态时，让用户打开 DSH 左侧菜单「记忆系统管理」工作台（概览 / 项目 / 记忆台账三页签；可在概览里看数据库与账号，新建数据库会同时创建同名账号并生成可复制的随机密码）。

## 常用项目键

- 本项目默认 project：`<在这里填写你的项目键，例如 my-project>`
- 跨项目查找时才传 `allProjects: true`；不要把不同项目的记忆混到同一个键里。
