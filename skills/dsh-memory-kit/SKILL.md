---
name: dsh-memory-kit
description: "Use when 用户要配置、使用或排障 dsh-memory-kit（DSH 长期记忆套件）：MariaDB 11.8.8 实例上的记忆系统、日常 memory_* 工作流、可选但推荐的 embedding 语义检索、左侧菜单「记忆系统管理」可视化工作台（看记忆系统、建库建账号授权）、3D 记忆图谱、导出导入与常见故障。安装实例见 dsh-memory-kit-mariadb-install；旧 SQLite 数据迁移见 dsh-memory-kit-migrate。"
version: 0.3.1
---

# dsh-memory-kit · Agent 使用手册（v0.2，MariaDB 11.8.8 优先）

你是 DeepSeek Harness（DSH）里的 agent。这个套件给你一套**可治理的长期记忆**、一个**「记忆系统管理」可视化工作台**和一张**只读 3D 记忆图谱**。本技能教你怎么用、怎么排障、以及哪些话不要对用户说错。

## 产品口径（先记住）

- **DSH-only**：只服务 DSH 插件；每个 DSH profile / 席位使用自己的记忆库，不跨席位共享。
- **MariaDB 11.8.8 是默认后端**：使用本套件的用户直接安装/连接 MariaDB 11.8.8 实例；数据目录 `~/.dsh/memory/`，配置 `~/.dsh/memory/config.json`（安装脚本自动写入 `adapter:"mariadb"`）。
- **SQLite 只作旧数据源/迁移兼容**：仍可显式 `adapter:"sqlite"` 读取与导出旧数据，并通过迁移技能 `dsh-memory-kit-migrate` 导入 MariaDB；新用户不再以 SQLite 起步。
- **三份技能组成完整交付**：`dsh-memory-kit-mariadb-install`（安装 MariaDB 11.8.8 实例）＋ `dsh-memory-kit-migrate`（旧 SQLite 数据导入 MariaDB）＋ 本技能 `dsh-memory-kit`（日常使用）。
- **技能要先放进 DSH 的技能目录，agent 才看得见**：安装插件后运行随包的 `skills/install-skills.ps1`（默认复制三份技能目录到 `%USERPROFILE%\.dsh\skills\`，已存在同名目录会先备份为 `<名字>.bak-<时间戳>`），然后新开一个会话，技能目录里才会出现 `dsh-memory-kit`、`dsh-memory-kit-mariadb-install`、`dsh-memory-kit-migrate`。**如果你现在看不到这些技能**：直接读插件包目录下的 `skills/<技能名>/SKILL.md` 照做，并提醒用户运行安装脚本。
- **可视化工作台**：DSH 左侧菜单「记忆系统管理」——看记忆系统状态、统计、最近条目、3D 图谱入口；也看 MariaDB 实例健康与数据库列表，可直接建库、建账号授权、切换记忆库。
- **向量/embedding 不是必需项，但官方推荐启用**：没有模型和 key 时所有记忆工具都能用，检索走关键词、子串、标签与中文 bigram；配置后增加同义改写与跨措辞的语义召回。
- 只有启用向量并写入/回填 MariaDB 时，才需要 **MariaDB 11.8 LTS 及以上**（原生 `VECTOR`）。纯文本模式不建向量列。中文检索不依赖 MySQL 的 ngram 解析器。
- 密钥永远不放在配置值里：MariaDB 用 `passwordEnv` / `passwordFile`（管理员凭据用 `adminPasswordEnv` / `adminPasswordFile`），embedding 用 `apiKeyEnv` / `apiKeyFile`。**不要把密码或 key 发在对话里，也不要回显。**

## 什么时候加载 / 做什么

- 用户要装/配/排障记忆系统，或工具报「MariaDB 尚未配置」→ 本文件「首次安装」并加载技能 `dsh-memory-kit-mariadb-install`。
- 用户说「把 SQLite 记忆迁到 MariaDB」「换后端」「备份记忆」→ 加载技能 `dsh-memory-kit-migrate` 按其流程执行，不要手改数据库。
- 日常会话中调用 `memory_*` 工具即可，不需要读源码。用户要肉眼确认或建库建账号 → 让他打开 DSH 左侧「记忆系统管理」。

## 工具速查（15 个）

| 工具 | 何时用 | 关键点 |
|---|---|---|
| `memory_status` | 开工、换后端后、排障第一步 | 显示后端、条数、embedding 是否启用、配置路径 |
| `memory_recent` | 刚接手一个项目，先看最新状态 | 默认按更新时间倒序，可按 project/kind 过滤，可含归档 |
| `memory_search` | 回忆相关结论 | 有向量时语义 + 字面合并；无向量纯文本；结果带 id / d / 年龄 / STALE；STALE 与 harmful 条目降权；`hideStale:true` 直接过滤 STALE |
| `memory_get` | 读某条全文 | 被取代、归档的条目也能查 |
| `memory_write` | 写一条新的或更新已有条目 | `title`+`body` 必填；`supersedes:"旧id"` 封存旧条目；新建设 `verified_at`，编辑不再刷新；可选 `source`/`scope`/`expires`/`dependsOn` 写进 tags；向量可用时结果可能带 `nearby` 相似条目冲突提示（只提示，不自动合并） |
| `memory_commit` | 写结论、自动去重 | 有向量时与同 project+kind 的相近 active 条目合并；无向量时普通写入并提示未去重 |
| `memory_seal` | 作废旧条目 | `mode:"archived"` 单纯退役，`mode:"superseded"` 表示被取代；可带 `reason` |
| `memory_verify` | 复核后确认仍有效 | 重置保鲜时钟并清除 `stale_by` 失效标记，不改内容；先看 `STALE` 或 `memory_stale` |
| `memory_feedback` | 某条记忆被用了之后 | `outcome:"useful"` 或 `"harmful"`；累计到 tags 的 `used_ok`/`used_fail`；harmful 会在检索中降权 |
| `memory_stale` | 定期巡检 | 返回超过保鲜期的 active 条目（易变 kind 默认 30 天，其余 365 天） |
| `memory_health` | 定期体检 / 排查「记忆变脏」 | 只读不改数据：stale / expired / invalidated / harmful、无 tags、无 verified_at、无来源标签、superseded 缺失或断链、项目键分布、语义近邻对（需向量） |
| `memory_migrate` | SQLite → MariaDB | 默认 `dryRun:true` 只预检；`dryRun:false` 才写；`switchAdapter:true` 才切配置 |
| `memory_backfill` | 给缺向量的条目补算 embedding | 需要已配置 embedding；MariaDB 会自动尝试加 `VECTOR(dim)` 列，需要 ≥11.8 LTS |
| `memory_export` | 备份 / 换机器 | 导出全部条目（含 superseded/archived）到 JSONL；不写凭据 |
| `memory_import` | 从 JSONL 恢复 | 保留 id；冲突默认 skip；可选 update / error |

种类 `kind`：`state`（当前状态）、`decision`（长期决策）、`lesson`（教训/机制）、`fact`（环境事实）、`goal`（目标）、`journal`（流水）、`note`（笔记）。状态 `status`：`active` / `superseded` / `archived`。检索只返回 active，`memory_get` 可查全部。

## 日常记忆工作流

1. **接班**：`memory_status` → `memory_recent` → 用任务关键词 `memory_search`（必要时 `allProjects:true`）→ 需要原文 `memory_get(id)`。先读结果上的年龄与 `STALE` 标记，过期先复核再用。同时读台账（见下一节「记忆台账」）：`ledger_read({target:"active"})` 看当前状态/下一步/硬约束。
2. **记录**：
   - 用户确认的长期决定：`memory_commit({ title, body, kind:"decision", tags, supersedes })` 或 `memory_write`。
   - 环境变化、踩坑与跑通的机制：`kind:"fact"` / `kind:"lesson"`。
   - 更新已有条目而非新增：`memory_write` 传 `id`；新结论取代旧结论：传 `supersedes:"旧id,旧id2"`（旧条目 status 变 `superseded`，停止出现在检索里，取代链进图谱）。
   - 内容没有变、只是重新确认：`memory_verify({ ids:"12,15" })`，不要重写正文。
   - 作废但不替代：`memory_seal({ ids, mode:"archived", reason:"..." })`。
3. **不要写入**：密码、令牌、key、私钥、真实 `.env`、个人隐私、未确认的猜测。正文保存结论、证据路径与下一步，不要把整篇原始日志灌进去。
4. **两套存储，一整套系统**：数据库长期记忆保存「结论」与项目主数据（`memory_projects`：项目键、名称、分类、标签、状态、工作区/台账目录绑定），记忆台账保存当前态工作记忆「当前状态/下一步/硬约束/决策/教训」。记忆台账运行时是随包携带的第三方 MIT 插件 `dsh-ledger-memory` 1.7.0 修补副本（作者陈黛华，已修改：DSH 0.4 鉴权兼容、文案改「记忆台账」、看板并入工作台；见 `THIRD_PARTY_NOTICES.md` 与 `vendor/dsh-ledger-memory/MODIFICATIONS.md`），无需另装。左侧唯一入口是「记忆系统管理」，内含 概览 / 项目 / 记忆台账 三个页签；工具是 `memory_*` 与 `ledger_*`。**两者不会自动同步**：结束会话前两处都要写（见下一节闭环）。
5. **给用户汇报**：写清工具返回的编号（如 `#12`）、校验结果与任何 `warning`；不要把预期说成已完成。

## 记忆台账（ledger_*）：怎么用，怎么让自己不忘记

**为什么要两套**：数据库记忆回答「我们以前定过什么 / 学到过什么」（长期、可检索、可被取代）；记忆台账是文件式的**当前态工作记忆**（`LEDGER.md` 当前状态、下一步、硬约束；`DECISIONS` 长期决策卡；`LESSONS` 教训/经验；目标树；逐回合日志 `L1`；交接单）。新会话醒来先靠台账知道「现在做到哪、下一步做什么、哪些红线不能碰」，再靠 `memory_search` 找回长期结论。**不要凭聊天记忆下结论——磁盘上的才是真相。**

### 常用工具速查

| 工具 | 何时用 | 关键点 |
|---|---|---|
| `ledger_status` | 接班第一步 | 台账是否存在、活跃文件路径、行数、修订号、是否超限 |
| `ledger_init` | 新项目第一次建台账 | 传 `active`（如 `LEDGER.md`）、`decisions`、`archiveDir`（如 `_ledger-archive`）；可加 `journal`/`lessons`/`goals`/`logDir`。不想要完整台账的临时排查别用它，用 `ledger_note` |
| `ledger_read` | 读当前状态/某条决策/日志/归档 | `{target:"active"}` 读台账；`{target:"active", entry:"D12"}` 只取一条决策（长文件别整篇读）；`target` 还可取 `decisions`/`lessons`/`goals`/`journal`/`manifest`/`archive` |
| `ledger_write` | 写台账进展（追加） | **必须显式 `mode:"append"`**，并用 `ifRevision:<刚读到的修订号>`；条目行首写 `- YYYY-MM-DD HH:mm [会话编号] …`。漏 `mode` 会被插件当作整份替换而拒绝。改「当前状态」才用 `mode:"replace"`（先读全文再写）。`target:"decisions"` append 一条 `## D<n> · 标题` 卡片 |
| `ledger_log_write` | 回合收尾的 L1 摘要 | `{title, did, goal, issues, next}`；只记「为什么、阻塞、下一步」这类机器记不下的意图 |
| `ledger_triage` | 回合收尾分流 | `{keep:[…], stash:[{what,where,why}], drop:[…]}`；`keep` 只放「下一轮不知道就会做错」的硬信息，最多 12 条；`stash` 落盘按需查；`drop` 丢过时内容 |
| `ledger_note` | 一次性问题/调研/故障记录 | `{title, kind, problem, cause, actions, conclusion}`；写进工作区的 `问题记录/`（或已有 notes 目录），不覆盖旧文件 |
| `ledger_handoff` | 长任务收尾 / 换方向 / 交给下一场 | `{title, did, state, next, files, blocked}`，生成交接单到 `_handoff/`；下一次会话先读它 |
| `ledger_log` | 回看历史（按需） | `{limit, since, view:"timeline"|"files"|"failures"}`；不注入上下文，不要每次全量读 |
| `ledger_recall` | 读回被压缩掉的原文 | 压缩后会给出 `seq` 区间：`{mode:"index", from, to}` 先看列表，再 `{mode:"events", seqs:[…]}` 取全文 |
| `ledger_goals` / `ledger_lessons` | 维护目标树 / 经验教训卡 | `op:"upsert"/"lesson"/"status"`、`op:"add"`（教训必填 `cause`，经验必填 `source`） |
| `ledger_checkpoint` | 自然停顿点问用户怎么处置 | 四选一：不记录 / 只记台账 / 记台账+压缩 / 记台账+写交接单；做到一半别打断 |
| `ledger_archive` | 活跃台账过长时归档 | `entries` 必须是活跃台账的**逐字连续片段**，`newActive` 是整理后的全文；日常不要用它 |

原则：`PRINCIPLES.md` 只有用户能改，agent 只能用 `ledger_propose_principle` 提议；`ledger_compact` 等压缩动作插件会在水位到线时自动做，不要手动抢着压。

### 「不忘记」的固定闭环（每个有产出的回合都照做）

1. **接班**：`ledger_status` → `ledger_read({target:"active"})`（看 当前状态 / 下一步 / 宪法与约束；项目绑定了台账目录时可直接读 `LEDGER.md`）→ 相关决策/教训用 `ledger_read({entry:"D<n>"})` → `memory_status` → `memory_recent` → `memory_search` 任务关键词。先看 `STALE`，过期先 `memory_verify`；需要原文再 `memory_get` / `ledger_recall`。
2. **做中**：用户确认了长期决定就立刻 `memory_commit({kind:"decision", …})`；重要节点在台账追加一条进展（`ledger_write` append）。不把整篇日志塞进记忆，只写结论 + 证据路径 + 下一步。
3. **收尾（硬门，顺序别换）**：① `ledger_write({target:"active", mode:"append", ifRevision:<最新>, content:"- … [会话号] 本回合完成/验证/未决/下一步"})`；② `ledger_log_write({title, did, goal, issues, next})`；③ `ledger_triage({keep, stash, drop})`；④ 同步长期记忆：本回合结论用 `memory_commit`（或 `memory_write`；替换旧结论带 `supersedes`）。漏了①②插件会在回合末实检催补，没落盘的进展在自动压缩后就只剩这一份——**先落盘再结束回合**。
4. **长任务/换方向**：用 `ledger_handoff` 写交接单，下一次会话先读它再开工。
5. **定期保鲜**：`memory_stale` 看待复核条目 → 仍正确就 `memory_verify`，过时用 `memory_write` 更新或 `memory_seal` 作废。

## 首次安装（给用户 / agent 照做）

1. 依赖：Node.js ≥22.13；DSH ≥0.4.0-rc.2（`package.json` 的 `engines`，当前验证版本）。在包目录运行 `npm install --ignore-scripts --no-audit --no-fund` 安装依赖：`mysql2` 与随包携带的修补版记忆台账运行时（`vendor/dsh-ledger-memory`，基于 `dsh-ledger-memory` 1.7.0）。
2. 安装插件：DSH 界面 **插件（Plugins）→ 添加插件（Add plugin）** 选择本包目录；或宿主插件管理工具以该目录作为本地 bundle 安装。安装本包即同时激活记忆库插件（`memory_*` 工具 + 「记忆系统管理」工作台三页签 概览/项目/记忆台账 + 3D 图谱）与台账插件（`ledger_*` 工具 + 内嵌在记忆系统管理里的「记忆台账」页签；第三方 MIT 修补副本，陈黛华，已修改并声明）。**先确认用户允许改动其 DSH profile，再安装；本套件交付时不会自行安装，也不要擅自重启 DSH。**
3. **把三份技能装进 DSH 的技能目录**（否则新会话的 agent 看不到它们）：在插件包根目录运行
   `powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"`
   它把 `dsh-memory-kit`、`dsh-memory-kit-mariadb-install`（含安装脚本）、`dsh-memory-kit-migrate` 复制到 `%USERPROFILE%\.dsh\skills\`（已存在的同名目录先备份为 `<名字>.bak-<时间戳>`；可选 `-TargetDir`）。安装完**新开一个会话**，技能目录里就会出现这三份技能。
4. **安装 MariaDB 11.8.8 实例**：加载技能 `dsh-memory-kit-mariadb-install`，按其中的对话流程运行脚本（Windows 脚本会下载官方 ZIP、校验 SHA-256、初始化、只监听 `127.0.0.1`、建 utf8mb4 库与专用账号、把密码写进受限文件，并把 `adapter:"mariadb"` 与连接参数写入 `~/.dsh/memory/config.json`）。用户已有 MariaDB 11.8.8 实例时不必再装：填好连接参数，或在左侧「记忆系统管理」工作台里建库、建账号并绑定记忆库（仅当尚未绑定可用记忆库时才会出现「设为记忆库」）。
5. 配置骨架（完整默认值见 README）：`config.json` 里 `adapter` 默认 `"mariadb"`，`mariadb.host/port/user/database`，密码用 `passwordEnv`（默认 `MEMORY_KIT_MARIADB_PASSWORD`）或 `passwordFile`（绝对路径；纯密码或 `KEY=value` 均可）；环境变量优先于文件，所以安装脚本/工作台写出的受管配置把 `passwordEnv` 置空、只留 `passwordFile`。管理员凭据 `adminUser`（默认 root，安装脚本设为 `dsh_mem_admin`）与 `adminPasswordEnv` / `adminPasswordFile`（只有工作台建库、建账号、看账号列表时需要）。数据库须存在且字符集为 `utf8mb4`。
   - 向量（推荐）：`embedding.endpoint` 填完整的 OpenAI 兼容 embeddings 地址（以 `/v1/embeddings` 结尾，例如托管服务或本机 Ollama `http://127.0.0.1:11434/v1/embeddings`），`embedding.model` 填模型名，`embedding.dimensions` 建议填写并保持与模型一致；密钥用 `embedding.apiKeyEnv`（默认 `MEMORY_KIT_EMBEDDING_KEY`）或 `apiKeyFile`。`localhost/127.0.0.1/::1` 端点不要求 key。`endpoint` 与 `model` 任一为空即自动回到纯文本模式，不报错、不阻塞。
6. 修改配置后：运行中的插件会在下一次调用时自动按配置签名重载 runtime，不需要卸载；如宿主未热更新，按用户意愿重载。`memory_status` 可确认当前后端与配置路径。
7. 若用户机器上已运行其它记忆插件（如旧的 `memory-db` / `memory-graph`），**不要直接在生产 profile 叠加启用**：两边工具名/入口可能冲突。建议在单独的 DSH profile 或独立 `DSH_MEMORY_KIT_HOME` 试用，并另行讨论替换方案。
8. **可视化工作台「记忆系统管理」**（DSH 左侧菜单；slot `sidebar.panellist` id `memory-kit-workbench` ＋ `main` key 同名）：
   - 记忆系统：在线状态、后端与版本、条目统计（在用/已取代/归档）、向量是否启用、当前记忆库、最近 10 条记忆、打开 3D 记忆图谱。
   - MariaDB 实例：版本与健康、业务数据库列表（字符集/大小/表数/记忆条目数、当前记忆库标记）。**安全设计：只要已有一个可用的绑定记忆库，所有「设为记忆库」按钮都会隐藏**（当前库行尾只显示「使用中」，表格下方说明如何人工换库），建账号表单里的「创建后让记忆系统使用这个账号与数据库」勾选也一并隐藏——防止误点把线上记忆库切到别的库。绑定缺失或当前库不可用（未就绪/恢复场景）时按钮才出现，用于首次绑定或修复。后端也有兜底：已绑定且在线时 `kit-use` / `user-create(switchKit:true)` 换到不同库会被拒绝（HTTP 400，「已绑定记忆库 …」），除非请求显式带 `confirm:true`；确需换库请先备份，再手工改 `config.json` 的 `mariadb.database`。
   - 建立新数据库（一步式，表单就在数据库列表下方）：数据库名 + **用户名（与数据库名相同，只读自动）** + **密码（自动生成：大小写字母+数字，默认 20 位，三类各至少一个，可改，10–128 位；旁边有「复制密码」「重新生成」）** + 字符集/排序规则（白名单）+ 同时建立记忆表。提交后一次完成：建库（可选建 `memory_entries`/`memory_kit_meta`）→ 建同名账号并只授予该库读写权限 → 密码写入 `{记忆 home}/secrets/mariadb-<账号>.pw` → 结果通知（吸顶显示，含一次性密码与「复制密码」）。**不会切换记忆库**；若账号创建失败，刚建的空库会被回滚删除并报错。本机实例账号建在 `localhost`；远程实例账号建在当前电脑的来源地址（如 `192.168.1.10`，绝不用 `%`）。
   - 账号：账号列表（同一账号一行、后面列出所有允许主机）；建立账号并授权（读写/只读/该库全部权限；密码留空自动生成 32 位字母+数字随机密码，只显示一次并写入 `~/.dsh/memory/secrets/mariadb-<账号>.pw`；已绑定可用记忆库时没有「创建后切换」勾选）。已存在的账号不会被覆盖（同名账号已存在时，一步式建库会回滚刚建的空库并提示换名）。
   - 技术面：状态 `GET /dsh-memory-kit/workbench`；动作 `POST` JSON `{ action: 'db-create' | 'user-create' | 'kit-use' | 'project-save', ... }`；路由 `auth:'required'`（需要 DSH 登录态）。工作台不删除数据库、不显示已有账号密码。未配置管理员凭据时只显示数据库只读视图并说明原因。

## 旧 SQLite 数据 → MariaDB（详见迁移技能 dsh-memory-kit-migrate）

用户说「把以前 SQLite 的记忆迁到 MariaDB」时，加载技能 `dsh-memory-kit-migrate` 并按其流程执行。核心是：先备份 → `memory_migrate({})` 默认 dry-run 预检（不建表不写数）→ 向用户展示冲突/向量报告 → `memory_migrate({ dryRun:false, switchAdapter:false })` 正式迁移 → 校验 `ok / fullyTransferred / vectorOk` → 通过后才 `switchAdapter:true` 切换 → `memory_status` 与检索抽查。源 SQLite 文件只读保留、不删除；不做双写；凭据只从环境变量或受限文件读取，绝不放进工具参数或聊天。

关键参数：`dryRun`（默认 `true`）、`conflictPolicy`（`skip`/`update`/`error`）、`batchSize`（1–500，默认 100）、`switchAdapter`（默认 false）、`includeEmbeddings`（默认 true）、`sourcePath`（可选，显式 SQLite 源路径）。

## 常见问题与正确说法

- **没有向量模型还能用吗？** 能。MariaDB（以及旧 SQLite 数据源）的所有工具和迁移都能在纯文本模式使用；搜索走关键词、完整子串、标签与中文 bigram。推荐启用向量，但不要把它说成必需。
- **工具报「MariaDB 尚未配置」？** 默认后端就是 MariaDB 11.8.8，不再自动回退 SQLite。加载 `dsh-memory-kit-mariadb-install` 安装并配置实例；或告诉用户在左侧「记忆系统管理」工作台里对已有实例建库建账号。若用户明确只有旧 SQLite 数据，走 `dsh-memory-kit-migrate`，不要建议新用户改用 SQLite。
- **向量服务挂了/没 key？** 写入仍成功（文本保存，`warning` 提示 embedding unavailable，`embeddingUsed:false`）；搜索自动降级为字面检索（`mode:"literal-fallback"` 带 warning）。恢复后跑 `memory_backfill` 补算缺失向量。非本机端点缺 key 时 embedding 会报未配置并在写入/搜索时降级；在 `memory_backfill` 中则返回/记录失败。
- **模型或维度换了？** 换模型后已有向量与新查询不可直接比较：同维度可 `memory_backfill({ force:true })` 重算全部；不同维度需新数据库（MariaDB 新库/新表，或旧 SQLite 新文件）后重迁。本套件不会自动改 `VECTOR(dim)` 列尺寸。
- **中文搜不到？** 先确认条目是 active 且 project/kind 过滤正确；纯文本检索对措辞敏感，可换关键词或启用 embedding；MariaDB 不支持 MySQL 的 `WITH PARSER ngram`，不要建议用户安装 ngram 解析器；MariaDB Vector 需要 11.8 LTS+。
- **SQLite 报锁？（仅旧数据源路径）** 本套件用 WAL、单连接串行写队列、`BEGIN IMMEDIATE`、`busy_timeout` 与应用层退避重试；确保库在本机磁盘而非 NAS/网盘，且不要手工开多个写入器长时间占锁。重试预算耗尽会报明确错误，可稍后重试；新用户请直接用 MariaDB 11.8.8 实例。
- **搜索模式**：`semantic+literal` 表示有语义命中；`literal-fallback` 表示已配置 embedding 但本次语义不可用；`text-only` 表示未配置 embedding 的纯文本模式。
- **图谱不刷新？** 图谱有缓存（默认 5 秒），配置变化会重建；写入后稍等或重新打开浮层。图谱是只读的，修改记忆请用 `memory_write` / `memory_seal` 等工具。
- **迁移报告 `ok:false` 但没抛错？** 常见于有跳过冲突（`fullyTransferred:false`）或校验未过；按报告处理冲突/不一致后重跑。不要声称迁移已完成或已切换。
- **JSONL 备份**：`memory_export({ outputPath })` 写绝对路径或相对记忆 home 的路径，文件含全部状态条目与可用向量、绝不含凭据；`memory_import({ inputPath, conflictPolicy })` 导入时保留 id，冲突默认保留现有条目。
- **为什么看不到「设为记忆库」按钮？** 因为已有一个在线可用的记忆库绑定，这是有意隐藏的防误操作设计（表格下方有说明）。不要绕过它去点接口；确实要换库：先备份，再手工改 `~/.dsh/memory/config.json` 的 `mariadb.database`（或调用 `kit-use` 时显式 `confirm:true`）。
- **新建数据库后账号叫什么、密码在哪？** 用户名就是数据库名；密码在创建时显示一次（通知条与表单里都能「复制密码」），同一份也写在 `~/.dsh/memory/secrets/mariadb-<账号>.pw`（仅当前用户可读）。工作台之后不会回显已有账号密码；忘记可在本机读该文件或让管理员重置。

## 本仓库测试（开发/验收时）

- `npm test` 默认运行 core/embedding/sqlite-concurrency（旧 SQLite 兼容路径）、ui-config；真实 MariaDB 测试在未设置 `MEMORY_KIT_TEST_MARIADB_HOST` 时自动跳过。最近实测（2026-12-30）：默认环境 **13 pass / 5 skip / 18 total**；在一次性真实 MariaDB 11.8.8 上 **18/18 pass**。
- 要跑真实 MariaDB 测试，必须提供**独立一次性测试实例与测试库**：`tests/mariadb-migration.test.mjs` 会 `DROP TABLE` 目标库里的 `memory_entries` 与 `memory_kit_meta`；`tests/workbench-mariadb.test.mjs` 会建立并删除 `mk_wb_test_db`、`mk_wb_route_db` 库与 `mk_wb_user`/`mk_wb_ro`/`mk_wb_route_user` 账号以及一步式建库建出的同名账号 `mk_wb_test_db`（管理员用临时实例里无密码的 root）。环境变量：`MEMORY_KIT_TEST_MARIADB_HOST`、`MEMORY_KIT_TEST_MARIADB_PORT`、`MEMORY_KIT_TEST_MARIADB_USER`、`MEMORY_KIT_TEST_MARIADB_DATABASE`、`MEMORY_KIT_MARIADB_PASSWORD`。绝不能把测试指向生产库。
