# dsh-memory-kit

给 **DeepSeek Harness（DSH）** 的完整长期记忆系统：**长期记忆库（DSH 插件 + MariaDB 11.8.8 实例 + 可选向量 + 3D 记忆图谱 + 「记忆系统管理」工作台）＋ 跨会话文件台账（第三方 MIT 插件 `dsh-ledger-memory` 1.7.0，随包自动安装）＋ 三份 agent 技能（安装实例 / 旧数据迁移 / 日常使用）**。数据库记忆存长期结论，台账存当前状态、下一步、决策与教训；两者合起来解决跨会话接续、长期不遗忘、不漂移。

- **DSH-only**：只做 DSH 插件，不做跨 CLI / MCP 网关。
- **每个 DSH profile（席位）使用自己独立的记忆库**，不跨席位共享。
- **MariaDB 11.8.8 是默认后端**：使用本记忆系统的用户直接安装或接入 MariaDB 11.8.8 实例；未配置时 `memory_*` 工具会报错并提示加载安装技能，**不会自动回退 SQLite**。
- **SQLite 只作旧数据源 / 迁移兼容**：显式 `adapter: "sqlite"` 仍可用于读取旧数据、作为迁移源与离线演示，不再面向新用户。
- **向量不是必需项，但推荐启用**：没有 embedding 模型/key 时所有工具和迁移在纯文本模式下完整可用；启用后获得同义改写、跨措辞的语义检索。
- **Agent 可以自己完成迁移**：`memory_migrate` 默认预检（dry-run），校验通过后才允许切换后端，源 SQLite 只读保留；不做双写。
- 开源许可：**MIT**。当前版本 **v0.3.1**。插件详情见 [`docs/DETAIL.md`](docs/DETAIL.md)，三份技能见 [`skills/`](skills/) 目录，Agent 日常使用手册见 [`skills/dsh-memory-kit/SKILL.md`](skills/dsh-memory-kit/SKILL.md)。
- **v0.3.1（2027-01-01）环境声明更新**：DSH 最低要求与验证版本统一为 **≥ 0.4.0-rc.2**（`engines.dsh`、README、技能说明同步）；代码与数据格式不变。
- **v0.3.0（2027-01-01）记忆卫生与防降智**：新增只读体检 `memory_health` 与用后反馈 `memory_feedback`（共 15 个工具）；写入支持 `source` / `scope` / `expires` / `dependsOn` 元数据；写入前给出相似条目冲突提示（不自动合并）；`memory_search` 支持 `hideStale`，过期 / 失效 / 负面反馈条目自动降权；依赖被取代时自动级联失效；编辑不再刷新 `verified_at`，`memory_recent` 默认只返回 active。
- **v0.2.1（2026-12-31）主题适配**：「记忆系统管理」工作台、内嵌记忆台账与 3D 记忆图谱现在跟随 DSH 的明亮 / 暗色主题自动切换（明亮主题下文字、卡片、输入框、下拉框与状态色清晰可读；暗色保留原配色）；插件默认描述同步改为中文。

> **独立性说明**：本仓库是一个独立的 DSH bundle，不包含、也不修改其它 `memory-db` / `memory-graph` 插件或任何数据库里的数据。安装前请阅读下文「安装与共存」，不要直接叠加到正在承载生产记忆的 DSH profile 上。

## 目录

- [完整交付物](#完整交付物)
- [三步上手](#三步上手)
- [功能一览](#功能一览)
- [安装与共存](#安装与共存)
- [记忆系统管理（可视化工作台）](#记忆系统管理可视化工作台)
- [安装 MariaDB 11.8.8 实例（Windows）](#安装-mariadb-1188-实例windows)
- [配置](#配置)
- [向量的定位：可选但推荐](#向量的定位可选但推荐)
- [记忆治理](#记忆治理)
- [15 个记忆工具](#15-个记忆工具)
- [MariaDB 适配器与中文检索](#mariadb-适配器与中文检索)
- [旧 SQLite 数据源（仅迁移兼容）](#旧-sqlite-数据源仅迁移兼容)
- [旧 SQLite 数据 → MariaDB 迁移](#旧-sqlite-数据--mariadb-迁移)
- [JSONL 导出与导入](#jsonl-导出与导入)
- [3D 记忆图谱](#3d-记忆图谱)
- [技能、模板与演示数据](#技能模板与演示数据)
- [测试](#测试)
- [已知限制](#已知限制)
- [目录结构](#目录结构)
- [许可与致谢](#许可与致谢)

## 完整交付物

| 组成 | 说明 | 位置 |
|---|---|---|
| DSH 插件 | 15 个 `memory_*` 工具 + 3 条宿主路由（图谱、条目、工作台），后端默认 MariaDB | `index.js`、`client.js`、`lib/` |
| 记忆台账运行时（第三方，基于 1.7.0 的修补版） | 跨会话的「当前状态 / 下一步」：活跃台账自动注入、`ledger_*` 工具、决策/目标/教训卡、追加日志、压缩胶囊、交接单；看板已并入「记忆系统管理」的「记忆台账」页签。MIT 插件 `dsh-ledger-memory` **1.7.0**，作者陈黛华（GitHub `18477514055`），以修补副本随包携带：回移 1.10.0 的 `connection.admit` 鉴权修复（适配 DSH 0.4）、用户可见文案改为「记忆台账」、界面并入本套件工作台并按派塔台风格精简统一。修改点见 `vendor/dsh-ledger-memory/MODIFICATIONS.md` | `package.json`、`vendor/dsh-ledger-memory/`、`cordis.patch.yml`、`THIRD_PARTY_NOTICES.md`、`licenses/` |
| 三份技能 | 安装 MariaDB 11.8.8 实例 / 旧 SQLite 数据迁移 / 日常使用（使用技能内含 `ledger_*` 台账工具表与防遗忘工作流）；附 `skills/install-skills.ps1` 一键装进 DSH 技能目录 | [`skills/`](skills/) |
| 基础项目代码 | 配置、适配器（MariaDB / 旧 SQLite）、检索与治理、迁移、导入导出 | `lib/` |
| 3D 记忆图谱 | 会话顶栏「记忆图谱」入口 + 全屏 3D 浮层，只读 | `client.js` |
| 「记忆系统管理」工作台 | 左侧菜单唯一条目 + 主区域三页签：**概览**（状态/最近记忆/MariaDB 库与账号）、**项目**（项目主数据、记忆统计、记忆台账摘要、绑定工作区/台账目录）、**记忆台账**（内嵌看板，与工作台同一套配色与布局） | `client.js`、`lib/mariadb-admin.js`、`lib/projects.js` |
| 安装脚本 | Windows 上下载并校验官方 MariaDB 11.8.8 winx64 ZIP、初始化、启动、写配置 | [`skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1`](skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1) |

> **一整套记忆系统 = 记忆库（长期结论 + 项目主数据） + 记忆台账（当前态工作记忆、防漂移） + 技能 + 工作台。** 一次安装 `dsh-memory-kit` 即同时带来 `memory_*` 与 `ledger_*` 两套工具、左侧只有一个入口「**记忆系统管理**」（内含「概览 / 项目 / 记忆台账」三个页签）。两套存储**不会自动合并/同步**，靠 [`templates/AGENTS.md`](templates/AGENTS.md) 与使用技能里的工作流约定同时维护（DB 存结论与项目主数据，记忆台账存当前状态与下一步）。台账运行时是第三方 MIT 组件（不是本项目原创代码）；随包的是**基于 `dsh-ledger-memory` 1.7.0 的修补副本**，保留原作者版权与许可全文并注明已修改，详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与 `vendor/dsh-ledger-memory/MODIFICATIONS.md`。

> 技能文件随包分发在 `skills/` 目录，但**不会自动复制到 `~/.dsh/skills`**：需要你（或宿主）把对应技能目录复制到 DSH 技能目录，或由宿主加载后才会生效。包内脚本 `skills/install-skills.ps1` 可一键完成复制：`powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"`（可选 `-TargetDir` / `-SourceDir`；已存在的同名技能目录会先备份为 `<名字>.bak-<时间戳>` 再覆盖）。装完请新开会话，技能才会出现在 agent 的技能目录里；一时找不到技能时，agent 也可直接读插件包里的 `skills/<技能名>/SKILL.md` 照做。

包内结构速览（完整说明见文末「[目录结构](#目录结构)」）：

```text
dsh-memory-kit/
  index.js / client.js          插件宿主端（工具 + 路由）与 Web 前端（图谱 + 工作台）
  lib/                          配置、MariaDB/旧 SQLite 适配器、工作台管理面、服务、迁移、导入导出
  skills/                       三份技能：mariadb-install（含安装脚本）/ migrate / dsh-memory-kit + install-skills.ps1（复制到 DSH 技能目录）
  templates/ demo/ docs/ tests/ 模板、离线演示、插件详情、测试
  README.md README.en.md        中文主文档 / 英文文档
```

## 三步上手

1. **安装插件**：在包目录运行 `npm install` 安装依赖（`mysql2` 与随包携带的修补版记忆台账运行时 `dsh-ledger-memory` 1.7.0 副本 `vendor/dsh-ledger-memory`），然后在 DSH 中通过 **插件（Plugins）→ 添加插件（Add plugin）** 把本目录作为本地 bundle 安装；同时把 `skills/` 下的三份技能放到 DSH 技能目录（可运行 `skills/install-skills.ps1`，或让宿主加载）。详细步骤见「[安装与共存](#安装与共存)」。
2. **加载安装技能，装 MariaDB 11.8.8 实例**：在 DSH 中加载技能 `dsh-memory-kit-mariadb-install`，由 Agent 运行脚本安装并配置实例（Windows x64）；本机已有 MariaDB 11.8.8 实例时可跳过安装，直接接入。脚本会写入 `~/.dsh/memory/config.json`（`adapter: "mariadb"`）与受限密码文件。
3. **打开左侧「记忆系统管理」**：在 DSH 左侧菜单进入工作台，确认 `● 记忆系统在线`、`● MariaDB 11.8.8…`；需要时在这里一步建库并建同名账号（自动生成密码，可「复制密码」），再点「设为记忆库」。已绑定可用记忆库后，切换入口会自动隐藏，避免误操作。之后即可在对话里使用 `memory_*` 工具；已有旧 SQLite 数据的用户加载迁移技能 `dsh-memory-kit-migrate` 完成导入。

## 功能一览

| 能力 | 说明 |
|---|---|
| 长期记忆 | 15 个 `memory_*` 工具：写入、语义/文本检索、读全文、最近条目、取代/归档、复核、用后反馈、过期巡检、只读体检、去重提交、状态、向量回填、迁移、导出、导入 |
| MariaDB 11.8.8 实例 | 默认后端。安装技能在 Windows 上下载并校验官方 MariaDB 11.8.8 winx64 ZIP，初始化私有数据目录、仅监听 `127.0.0.1`、建库建账号、写受限密码文件与配置 |
| 零配置文本模式 | 不配置 embedding 也能完成全部读写、检索与迁移（仍需已配置的 MariaDB 实例） |
| 可选向量 | 兼容 OpenAI `/v1/embeddings` 的托管服务或本机 Ollama；本机 loopback 端点不需要 key；`VECTOR(dim)` 需要 MariaDB ≥11.8 LTS |
| 可视化工作台 | DSH 左侧「记忆系统管理」三页签：**概览**（记忆系统状态、最近 10 条记忆、3D 图谱入口、MariaDB 实例与数据库列表、一步建库并建同名账号、建账号授权；已在线绑定记忆库后隐藏切换入口以防误操作）；**项目**（项目主数据 `memory_projects`：名称、分类、标签、状态、工作区/台账目录绑定、按项目记忆统计、记忆台账摘要——当前状态/下一步/行数/修订号/决策与教训计数）；**记忆台账**（内嵌原上游看板，已统一派塔台配色并去掉多余元素） |
| Agent 迁移 | `memory_migrate`（技能 `dsh-memory-kit-migrate`）：默认 dry-run、字段/取代链/时间戳完整保留、无向量可迁、同维复制向量、分批幂等续跑、哈希校验、校验后切 adapter |
| 备份/搬迁 | `memory_export` / `memory_import` 的 JSONL 全量导出（含 superseded/archived 与可选向量），不含凭据 |
| 3D 图谱 | 会话顶栏「记忆图谱」→ 全屏 3D 透视 Canvas：旋转/平移/缩放、聚焦降噪、过滤、详情、状态灯；只读，共用同一后端 |
| 输出与审计 | 条目含年龄与 `STALE` 标记、`verified_at`、状态、取代链；删除不物理抹除，而是封存为 superseded / archived |
| 许可与署名 | 本项目 MIT；第三方 `mysql2` 与基于 `dsh-ledger-memory` 1.7.0 的修补副本（MIT，陈黛华，已修改并注明修改点）在 `THIRD_PARTY_NOTICES.md`、`vendor/dsh-ledger-memory/MODIFICATIONS.md` 与 `licenses/` 中署名并附许可全文 |

## 安装与共存

**环境要求**：Node.js ≥22.13、DeepSeek Harness ≥0.4.0-rc.2（当前验证版本）。安装 MariaDB 11.8.8 实例的脚本只支持 **Windows x64**；已有现成 MariaDB 11.8.8 实例的用户无需运行脚本。

1. 在包目录安装依赖（`mysql2` 与随包携带的修补版记忆台账运行时 `dsh-ledger-memory` 1.7.0 副本）：

   ```powershell
   cd <你的目录>\dsh-memory-kit
   npm install --ignore-scripts --no-audit --no-fund
   ```

2. 在 DSH 中本地安装：打开 **插件（Plugins）→ 添加插件（Add plugin）**，选择 `dsh-memory-kit` 目录；或通过宿主提供的插件管理工具把该目录作为本地 bundle 安装（例如 `plugin_manager({ action: "install_bundle", target: "<绝对路径>" })`，需要当前会话有相应权限）。
3. **安装三份技能**：把 `skills/dsh-memory-kit-mariadb-install`、`skills/dsh-memory-kit-migrate`、`skills/dsh-memory-kit` 三个目录复制到 DSH 技能目录（默认 `%USERPROFILE%\.dsh\skills\`，例如 `~/.dsh/skills/`），或由宿主加载。可运行 `powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"` 一步完成（可选 `-TargetDir`、`-SourceDir`；已存在的同名目录先备份为 `<名字>.bak-<时间戳>` 再覆盖）。本套件在插件安装时**不会自动写入**技能目录。装完新开会话，之后按「三步上手」加载 `dsh-memory-kit-mariadb-install` 安装实例。
4. 首次使用会在 `~/.dsh/memory/` 创建配置（`adapter: "mariadb"`）；未安装/配置 MariaDB 前，`memory_*` 工具会报错并提示加载安装技能 `dsh-memory-kit-mariadb-install`。顶栏出现「记忆图谱」按钮，左侧菜单出现「记忆系统管理」；宿主若未自动刷新前端，请按用户意愿刷新页面或重载插件。
5. **升级/卸载由 DSH 插件管理完成**。本套件不会自动安装自己，也不会改动其它插件。

**与现有记忆插件共存（重要）**：

- 不要在同一 DSH profile 里同时启用两套提供同名/相似 `memory_*` 工具与「记忆图谱」入口的旧插件；如果之前使用过 `memory-db` / `memory-graph` 或其它记忆套件，先在单独的 DSH profile 或独立 `DSH_MEMORY_KIT_HOME` 下试用本套件，再决定是否迁移/替换。
- 本套件默认存储位于 `~/.dsh/memory/`，与旧插件使用的 MariaDB 表/配置互不相干；除非你把 `mariadb.database` 指向已有的库，否则不会接触既有数据。工作台建库/建账号只创建新对象，且拒绝覆盖已存在账号与系统库。
- 本套件不会自行安装自己，也不会自动改写任何 DSH profile 或已有数据库：它只在**你配置指向**的那个记忆库里读写记忆，工作台的建库/建账号动作只创建新对象。

## 记忆系统管理（可视化工作台）

安装并启用插件后，DSH 左侧菜单（slot `sidebar.panellist`，id `memory-kit-workbench`，order 70，图标为数据库 + 对勾）出现 **「记忆系统管理」**——这是本套件**唯一**的左侧入口（上游台账插件原本单独的侧栏项已移除）。点击后在主区域（slot `main`，key `memory-kit-workbench`）打开工作台面板，顶部有三个页签：**概览**（下文的四张概览卡、记忆系统、MariaDB 实例与数据库、数据库账号）、**项目**（项目主数据 + 绑定 + 台账摘要）、**记忆台账**（内嵌上游 LedgerBoard 看板，同一套配色与布局；尚未选择/登记项目时显示提示）。界面沿用派塔台配色：暖橙 `#d99a6c`、薄荷 `#7ee0c6`（仅状态灯）、表面 `#151b23`、底色 `#0d1219`、文字 `#e2e8f0`，原生下拉框显式深色。

**项目页签（项目主数据）**：

- 项目主数据存放在记忆库的 `memory_projects` 表（`project_key` 主键、名称、描述、分类、标签、状态 active/paused/archived、`workspace_path`、`ledger_dir`、时间戳）。首次读写记忆时自动登记项目；启动/初始化时也会把 `memory_entries` 里已有但未登记的 distinct `project` 用 `INSERT IGNORE` 回填。`memory_entries.project` 仍是自由字符串字段，向后兼容。
- 工作台读取：`GET /dsh-memory-kit/workbench` 的 `projects` 字段（`{ ok, supported, items: [...] }`），每个项目带 `counts`（按 active/superseded/archived 统计）与 `lastUpdated`，以及 `ledger` 摘要：只读查找项目绑定目录（`ledgerDir`，或 `workspacePath` 下匹配 `*-ledger-memory` 且含 `LEDGER.md` 的目录，取最新）并摘录「## 当前状态」「## 下一步」、行数、修订号、mtime、decisions/lessons 计数；文件不存在或未绑定只显示提示，不报错。
- 保存项目：`POST /dsh-memory-kit/workbench`，`{ "action": "project-save", "project": { "key", "name", "description", "category", "tags", "status", "workspacePath", "ledgerDir" } }`。`key` 须以字母/数字开头，只含字母、数字、`_`、`-`、`.`，最长 64；`workspacePath` / `ledgerDir` 若非空必须是已存在的绝对目录（`ledgerDir` 还需含 `LEDGER.md`）；`tags` 可为数组或逗号分隔字符串。该功能仅 MariaDB 后端支持（旧 SQLite 模式 `projects.supported=false`）。
- 工作台不会因此自动改写台账文件；它只读取台账摘要并把项目与台账目录绑定起来。

### 能看到什么

- **顶部**：标题「记忆系统管理」、状态 chips（`● 记忆系统在线` / `● 记忆系统未就绪`、`● MariaDB <版本>` / `● MariaDB 未连接`）与「刷新状态」按钮；错误/成功通知条为 sticky 吸顶（滚动时始终可见；创建账号或建库成功时在此一次性显示密码，带「复制密码」按钮）。
- **四张概览卡**：后端实例（MariaDB 版本或「SQLite（旧数据源）」）、记忆条目（总/在用/已取代/归档）、向量记忆（已启用/纯文本模式、模型与带向量条数）、当前记忆库（库名、账号 @ 主机、项目）。
- **「记忆系统」卡**：状态说明、最近 10 条记忆表（#、标题、类型、状态、更新时间）、「打开 3D 记忆图谱」按钮；后端不是 `mariadb` 时显示黄色提示「旧 SQLite 仅迁移兼容」并指向迁移技能；未就绪时改为安装引导卡（三步：加载安装技能 `dsh-memory-kit-mariadb-install`；已有实例在工作台建库、建账号并授权后「设为记忆库」；旧 SQLite 用 `dsh-memory-kit-migrate` 迁移）。
- **「MariaDB 实例与数据库」卡**：连接信息；管理员连接不可用时的只读提示；数据库表（名称、字符集/排序规则、规模、记忆条目、操作列：未在线绑定时为「设为记忆库」按钮，当前库行尾显示「使用中」，已在线绑定记忆库后其它库该列为空）；管理员可用时显示建库表单（数据库名、用户名（与数据库名相同，只读自动填写）、密码（自动生成，默认 20 位大小写字母+数字，可改 10–128 位；输入框旁有「复制密码」「重新生成」）、字符集/排序规则、同时建立记忆表、「建立数据库」）。已绑定可用记忆库时，表格下方显示说明：「当前已绑定记忆库 X：「设为记忆库」切换入口已隐藏，避免误操作改动记忆库。如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database。」
- **「数据库账号」卡**（仅管理员可用时显示）：账号表（同一账号一行、列出其允许的主机）；创建账号授权表单（账号名、授权数据库、权限、密码（留空自动生成 32 位字母+数字随机密码）、勾选「创建后让记忆系统使用这个账号与数据库」、「创建账号并授权」）；已绑定可用记忆库时该勾选框隐藏（提交时 `switchKit` 固定为 `false`）。

### 能做什么

- **建立数据库（一步到位）**（`db-create`）：建库表单提交 `{ action:'db-create', name, username, password, collation, initSchema }`（`username` 等于库名，权限默认 `readwrite`）。后端先建库（`initSchema` 默认 true 时同时建好 `memory_entries` 与 `memory_kit_meta` 两张记忆表）→ 建同名账号并**只授予该库**读写权限 → 密码写入 `{记忆 home}/secrets/mariadb-<账号>.pw` → 返回 `message`、`password`（仅这一次显示）、`passwordFile`、`account:{ user, accounts, mode, passwordFile }`、`switched:false`。**不会切换记忆库**。若账号创建失败（例如同名账号已存在、密码不合规），刚创建的空数据库会被 DROP 回滚并报错说明。同名数据库已存在时只报告存在，不建账号、不改动。**兼容**：不带 `username` 且不带 `password` 的 `db-create` 仍是旧行为——只建库并把读写权限授予当前记忆账号（`mariadb.user` 在 `mysql.user` 里已存在的各主机记录；管理员本人不改动），结果在 `grantedTo` 里。库名仅字母、数字、下划线（≤64），拒绝 `mysql` / `information_schema` / `performance_schema` / `sys`；排序规则白名单 `utf8mb4_general_ci`（默认）/ `utf8mb4_unicode_ci` / `utf8mb4_bin`。
- **建立账号并授权**（`user-create`）：账号名仅字母、数字、下划线（≤48）；主机缺省自动探测：**本机实例**（服务器地址是 `localhost` / `127.0.0.1` / `::1`）→ `localhost`（仍做 `skip_name_resolve` 检查，启用了则拒绝并提示显式改用 `127.0.0.1`）；**远程实例** → 用管理连接 `SELECT USER()` 中本机的来源地址（例如 `192.168.1.10`，绝不用 `%`）；也可在请求里显式传 `host`。**每个账号只建一条 `'账号'@'<host>'` 记录**；授权数据库必须已存在；权限模式 `readwrite`（读写/建表/改表/索引，默认）、`readonly`（只读）、`all`（该库全部权限）；密码留空自动生成 32 位字母+数字随机密码，也可自定义 10–128 字符；已存在账号会被拒绝，**绝不覆盖已有密码**；可选「创建后让记忆系统使用这个账号与数据库」（`switchKit`），但当前绑定库在线可用时跨库切换会被拒绝（见下）。
- **切换记忆库**（`kit-use`）：把 `config.json` 的 `adapter` 设为 `mariadb`、`mariadb.database` 改为所选 utf8mb4 数据库（沿用当前账号，除非显式提供 `user` / `passwordFile`）。**保存前会先用切换后的记忆账号实际连接目标库验证权限**：库不存在、或当前账号无权访问该库都会报错，且**不改动现有配置**（无权时提示在「数据库账号」用该库创建一个账号并勾选「创建后让记忆系统使用这个账号与数据库」，或先让管理员授权）；验证通过才写配置。该库还没有记忆表时，下一次读写会自动建表。**防误切换**：已绑定记忆库且其在线可用时，若目标库与当前库不同且请求未显式带 `confirm:true`，接口返回 HTTP 400 并说明「已绑定记忆库 <当前库>：为避免误操作，工作台不会把记忆库切换到 <目标库>。现有配置与数据未改动；如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database（或明确传 confirm:true）。」，配置不变。界面已隐藏切换按钮；确需更换时先备份数据，再手工修改 `config.json` 的 `mariadb.database`（或对有意的程序化更换显式传 `confirm:true`）。绑定缺失或当前库不可用时不受此限，保留首次绑定与故障恢复能力。
- 打开 3D 记忆图谱、刷新状态、查看记忆条目统计与最近 10 条。

### 权限与安全边界

- 路由 `GET/POST /dsh-memory-kit/workbench` 注册为 **`auth: 'required'`**，需要 DSH 登录态；`POST` 仅接受 JSON 请求体（上限 64 KiB），动作限定为 `db-create` / `user-create` / `kit-use` / `project-save`（项目主数据，校验 key 与路径），不提供任何删除数据库或改密码的动作。其中 `kit-use` 与带 `switchKit:true` 的 `user-create` 在当前绑定库在线可用且目标库不同时，未显式带 `confirm:true` 会被 400 拒绝（同库的账号变更不受影响）；`confirm:true` 只是给有意的程序化更换留的口子。记忆台账页签的看板走 `dsh-ledger-memory` 自己的 `/dsh-ledger-memory-board/*` 路由，共用以 `connection.admit` 做的宿主鉴权（1.7.0 修补版），同样要求登录态。
- **工作台不删除数据库、不改已有账号密码、不显示已有账号的密码**；新建账号或一步式建库所建账号的密码只在创建响应的 `password` 字段中**显示一次**（界面吸顶通知条可「复制密码」），同时写入 `~/.dsh/memory/secrets/mariadb-<账号>.pw`（尽量限制为仅当前用户可读）。`config.json` 只保存该文件的路径，不写密码本身。
- **防误切换**：当配置里 `mariadb.database` 非空且记忆系统在线（已绑定可用记忆库）时，数据库列表不显示任何「设为记忆库」按钮（当前库行只显示「使用中」），建账号表单也不显示「创建后让记忆系统使用这个账号与数据库」（`switchKit` 强制 `false`），表格下方说明如何手工更换；后端对 `kit-use` 与 `switchKit:true` 的 `user-create` 做同样兜底（跨库返回 400，除非显式 `confirm:true`，同库换账号不受影响）。绑定缺失或不可用（记忆系统未就绪 / 当前库连不上）时按钮照常显示，保留首次绑定与故障恢复能力。
- 查看记忆系统状态与数据库列表使用记忆系统自身账号；**建库、建账号、授权、看账号列表**使用配置里的管理员凭据：`mariadb.adminUser` + `mariadb.adminPasswordEnv` / `mariadb.adminPasswordFile`。安装脚本写入的受管配置把 `adminUser` 设为 `dsh_mem_admin`，并清空 `adminPasswordEnv`、只保留 `adminPasswordFile`。
- 管理员凭据缺失或登录失败时，服务端降级为 **app 只读视图**（`mode: "app"`）：只能列出该账号有权限看到的数据库，账号列表为空，不提供建库/建账号表单与按钮；记忆系统自身功能不受影响。
- 系统库（`mysql` / `information_schema` / `performance_schema` / `sys`）在列表中被标记并隐藏，不能设为记忆库；系统账号（`root`、`mariadb.sys` 等）在账号表中隐藏。
- 接口字段与校验规则详见 [`docs/DETAIL.md`](docs/DETAIL.md#宿主工具与路由)。

## 安装 MariaDB 11.8.8 实例（Windows）

脚本位置（相对插件包根目录）：

```text
skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1
```

Agent 会按 [`skills/dsh-memory-kit-mariadb-install/SKILL.md`](skills/dsh-memory-kit-mariadb-install/SKILL.md) 的流程先确认三件事（是否已有可复用实例、端口是否可用、是否需要登录自启），再运行脚本。脚本支持 Windows PowerShell 5.1 与 PowerShell 7，输出为 **ASCII 英文**（避免中文乱码），只打印路径与摘要、不打印任何密码。

### 一键安装

```powershell
powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\dsh-memory-kit-mariadb-install\scripts\install-mariadb-11.8.8.ps1"
```

常用参数（以脚本 `param` 块为准）：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `-InstallDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb` | 程序解压目录 |
| `-DataDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb-data` | 数据目录（必须在本地磁盘，不要放 NAS/网盘） |
| `-Port` | `3307` | 只监听 `127.0.0.1:<Port>`；默认避开既有 3306 实例，被占用时报错，请换端口而非结束别人的进程 |
| `-Database` | `dsh_memory` | utf8mb4 记忆库名（字母、数字、下划线） |
| `-DbUser` | `dsh_memory` | 记忆系统专用账号，仅授权该库的读写/建表/改表/索引；只建 `'dsh_memory'@'localhost'` 一条（自装实例 `skip_name_resolve=0`，TCP 连 `127.0.0.1` 也匹配它） |
| `-AdminUser` | `dsh_mem_admin` | 工作台用管理员账号（`ALL PRIVILEGES ON *.* WITH GRANT OPTION`，仅本机） |
| `-KitHome` | `%USERPROFILE%\.dsh\memory` | 套件配置目录，写 `config.json` 与 `secrets\*.pw` |
| `-NoAutostart` | 关 | 不注册当前用户登录计划任务 |
| `-Status` | — | 只做健康检查：`RUNNING, version 11.8.8-MariaDB` 或 `NOT RUNNING` |
| `-Stop` | — | 按数据目录里的 pid 文件停止本实例（数据保留） |
| `-ArchivePath` | 空 | 离线安装：使用本地已有的官方 ZIP（仍会校验大小与 SHA-256） |

### 下载与校验

- 从镜像列表下载官方 MariaDB 11.8.8 **winx64 ZIP**：优先 `https://mirrors.huaweicloud.com/mariadb/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`，失败时回退 `https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`。
- 固定校验：文件大小 **96,738,552 字节**，SHA-256 **`20871a79964e1819ddaad9247b676b9d08c958c345e5e3d4748242b2b2965ff1`**（取自官方 `sha256sums.txt`）。大小或哈希不符即删除并报错。
- 下载缓存位于 `%LOCALAPPDATA%\dsh-memory-kit\download-cache\`，不进仓库；`-ArchivePath` 指定的离线 ZIP 同样校验。

### 脚本做了什么

1. 下载并校验 ZIP（或使用 `-ArchivePath`）。
2. 解压到 `-InstallDir`（已解压则跳过）。
3. 初始化数据目录：`mariadb-install-db.exe --datadir=<DataDir>`；Windows 上**不传** `--auth-root-authentication-method=normal`；已有 `mysql\` 目录保留不动。
4. 启动 `mariadbd.exe`：`--datadir`、`--port=<Port>`、`--bind-address=127.0.0.1`、`--character-set-server=utf8mb4`、`--collation-server=utf8mb4_general_ci`，pid 文件与错误日志（`mariadbd.err`）放在 `DataDir`；隐藏窗口后台运行并等待端口就绪（最长 60 秒）；生成 `<InstallDir>\start-mariadb.ps1` 启动器。
5. 建库建账号：以 root 登录（首次无密码，之后读 `secrets\mariadb-root.pw`），通过 **stdin 喂 SQL**（密码不出现在命令行与输出）：创建 `utf8mb4 / utf8mb4_general_ci` 数据库；创建 `DbUser`@`localhost` 并只授权该库；创建 `AdminUser`@`localhost` 并授予 `ALL PRIVILEGES ON *.* WITH GRANT OPTION`（每个账号只建 `localhost` 一条，实例默认 `skip_name_resolve=0`，`127.0.0.1` 的 TCP 连接也会匹配它）；首次安装给 root 设随机密码；全部用 `CREATE USER IF NOT EXISTS`，重跑不重置已有密码。
6. 写配置 `%USERPROFILE%\.dsh\memory\config.json`：`adapter: "mariadb"`、`mariadb.host: "127.0.0.1"`、`port`、`user`、`database`、`passwordEnv: ""`、`passwordFile: <KitHome>\secrets\mariadb-app.pw`、`adminUser`、`adminPasswordEnv: ""`、`adminPasswordFile: <KitHome>\secrets\mariadb-admin.pw`（环境变量优先于文件，所以受管配置把 env 名称置空、只留 `passwordFile`）。覆盖前自动备份为 `config.json.bak-<时间>`；如检测到旧 SQLite 配置与 `memory.sqlite`，**只提示不自动迁移**。
7. 登录自启：默认用 `Register-ScheduledTask` 注册当前用户的 ONLOGON 计划任务 `DSH-MemoryKit-MariaDB-<Port>`（动作是隐藏运行 `start-mariadb.ps1`）；失败时打印 `NOT registered (...)` 并给出手动启动命令，安装本身仍成功。加 `-NoAutostart` 可跳过。
8. 健康检查：用管理账号与记忆账号分别登录核对版本与库，打印摘要（版本、监听地址、目录、库、账号、配置文件、密码文件路径、自启状态，**不含任何密码**）。

密码文件：`secrets\mariadb-root.pw`、`mariadb-admin.pw`、`mariadb-app.pw`；内容为 32 位 base64url 随机串，脚本用 `icacls` 去掉继承、只授予当前用户（尽力而为）。**不要把任何密码文件内容贴到聊天、台账或仓库。**

### 安装后确认

1. `memory_status` 显示 `backend: mariadb · MariaDB 11.8.8-MariaDB utf8mb4/utf8mb4_general_ci (VECTOR available)`（插件加载后首次读写会自动建表）。
2. 左侧「记忆系统管理」显示 `● 记忆系统在线`、`● MariaDB 11.8.8-MariaDB`、当前记忆库 `dsh_memory` 及数据库/账号列表。
3. 带 `-Status` 运行脚本输出 `RUNNING, version 11.8.8-MariaDB`。

### 已有实例接入（不重装）

先确认实例版本 ≥11.8（纯文本模式更低版本亦可，但启用 `VECTOR` 需要 11.8 LTS+）与 `utf8mb4`。两种方式：

- **工作台（推荐）**：先把已有实例的 `host/port/adminUser/管理员密码文件` 写进 `config.json`（`adminPasswordFile` 指向只含密码的受限文件，或设环境变量 `MEMORY_KIT_MARIADB_ADMIN_PASSWORD`）→ 打开「记忆系统管理」→ 建立新数据库（utf8mb4 + 同时建记忆表）→ 建立账号并授权（选读写、勾选创建后切换）→ 完成。只新建独立库与专属账号，不触碰实例里其它库。
- **直接写配置**：设置 `adapter: "mariadb"` 与 `mariadb.host/port/user/database`、`passwordEnv` 或 `passwordFile`；保证库存在、字符集 utf8mb4、账号在该库上有建表/读写权限。密钥只引用变量名或文件路径，绝不写明文密码进 `config.json`。

**红线**：不要把 `database` 指向既有业务库或其它插件的生产记忆库；只建/用独立的记忆库与独立账号。

### 停止 / 重启 / 卸载 / 备份 / 排障

- 停止：`powershell -ExecutionPolicy Bypass -File "<脚本路径>" -Stop`（或按其 pid 文件停止本实例的 `mariadbd`，仅当确认是本实例进程）。
- 重启：运行 `<InstallDir>\start-mariadb.ps1`；已有实例在运行时先 `-Stop`。
- 卸载：先 `-Stop` → 注销计划任务 `DSH-MemoryKit-MariaDB-<Port>` → 删除 `-InstallDir`、`-DataDir`（**先备份数据**）；`secrets\*.pw` 是否删除由用户决定。绝不删除别的 MariaDB 服务或目录。
- 备份：可用 `memory_export({ outputPath })` 导出 JSONL（不含凭据），或按 MariaDB 官方工具（`mariadb-dump`，用临时选项文件承载凭据）导出 SQL。
- 排障：`<DataDir>\mariadbd.err` 是服务日志；`-Status` 看是否在跑；端口被占用时换 `-Port`，不要结束别人的进程；若 root 密码被改导致脚本无法登录，按技能说明恢复密码文件中的值或手动建账号后再运行脚本。

### 已验证与未验证边界

- **已验证**：MariaDB 11.8.8 官方 winx64 ZIP 在 Windows x64 上的下载、大小与 SHA-256 校验、解压、`mariadb-install-db.exe` 初始化、`mariadbd.exe` 启动（`127.0.0.1`、utf8mb4）、建库建账号、`VECTOR` 读写、套件迁移与工作台管理面接口测试。
- **未验证**：登录自启分支（`Register-ScheduledTask`）与真实用户整机安装流程未在本机实测（交付验证使用 `-NoAutostart`）；首次运行请查看输出末尾 `autostart:` 一行，失败按提示手动运行 `start-mariadb.ps1`。
- 安装脚本仅支持 **Windows x64**；Linux / NAS 不在本次范围。

## 配置

配置默认位于 **`~/.dsh/memory/config.json`**（首次使用时自动创建）。可用环境变量覆盖：

| 环境变量 | 作用 |
|---|---|
| `DSH_MEMORY_KIT_HOME` | 记忆 home 目录（默认 `~/.dsh/memory`）；测试或试用时可指向独立目录 |
| `DSH_MEMORY_KIT_ADAPTER` | 覆盖 `adapter`：显式 `sqlite` 保留为旧数据兼容，其余值归一到 `mariadb` |
| `DSH_MEMORY_KIT_SQLITE_PATH` | 覆盖 `sqlite.path`（旧 SQLite 数据源） |
| `DSH_MEMORY_KIT_PROJECT` | 覆盖默认项目键（`project`） |
| `MEMORY_KIT_MARIADB_PASSWORD` | MariaDB 应用账号默认密码环境变量（可通过 `mariadb.passwordEnv` 改名） |
| `MEMORY_KIT_MARIADB_ADMIN_USER` | 覆盖工作台管理员用户名（优先于 `mariadb.adminUser`） |
| `MEMORY_KIT_MARIADB_ADMIN_PASSWORD` | MariaDB 管理员默认密码环境变量（可通过 `mariadb.adminPasswordEnv` 改名） |
| `MEMORY_KIT_EMBEDDING_KEY` | embedding 默认密钥环境变量（可通过 `embedding.apiKeyEnv` 改名） |

**完整默认配置**（自动创建的内容；可按需修改）：

```json
{
  "adapter": "mariadb",
  "project": "default",
  "sqlite": {
    "path": "memory.sqlite",
    "busyTimeoutMs": 5000,
    "retryBudgetMs": 15000
  },
  "mariadb": {
    "host": "",
    "port": 3306,
    "user": "",
    "database": "",
    "passwordEnv": "MEMORY_KIT_MARIADB_PASSWORD",
    "passwordFile": "",
    "adminUser": "root",
    "adminPasswordEnv": "MEMORY_KIT_MARIADB_ADMIN_PASSWORD",
    "adminPasswordFile": "",
    "connectTimeoutMs": 10000,
    "queryTimeoutMs": 20000
  },
  "embedding": {
    "endpoint": "",
    "model": "",
    "apiKeyEnv": "MEMORY_KIT_EMBEDDING_KEY",
    "apiKeyFile": "",
    "dimensions": null,
    "timeoutMs": 20000
  },
  "topK": 8,
  "maxDistance": 0.92,
  "relativeMargin": 0.18,
  "decayPerDay": 0.003,
  "decayCap": 0.30,
  "staleDaysVolatile": 30,
  "staleDaysStable": 365,
  "dedupeDistance": 0.15,
  "graph": {
    "similarityThreshold": 0.32,
    "similarityCap": 0.6,
    "similarNeighbors": 4,
    "cacheMs": 5000
  }
}
```

- **默认后端是 `mariadb`**。`adapter` 归一化规则：显式 `sqlite` 保留为旧数据兼容，其余值（含未知值）一律归为 `mariadb`。未配置 MariaDB（`host` / `user` / `database` 缺失）时，`memory_*` 工具报错并提示加载技能 `dsh-memory-kit-mariadb-install`，**不会自动回退 SQLite**。
- `sqlite.path` 为相对路径时相对记忆 home 解析（保存后的配置会写成绝对路径）；`sqlite.busyTimeoutMs` 最小 500，`retryBudgetMs` 最小 1000。仅当显式 `adapter: "sqlite"` 时才作为旧数据源/迁移源使用。
- `mariadb.adminUser` 默认 `root`；安装脚本会写为 `dsh_mem_admin` 并提供对应受限密码文件。管理员凭据只有工作台建库、建账号、看账号列表时需要。
- `config.json` 里**只存环境变量名或文件路径**，不存真实密码/密钥。配置以 UTF-8（无 BOM）原子写入并尽可能限制为仅当前用户可读；密钥文件请自行限制访问权限。
- **环境变量优先于文件**。`passwordFile` / `adminPasswordFile` / `apiKeyFile` 支持 `全局唯一一行值`，或 `KEY=value` / `KEY: value` 形式（文件键名为对应的 `passwordEnv` / `adminPasswordEnv` / `apiKeyEnv` 值）；相对路径相对于启动进程的工作目录（建议写绝对路径）。因此安装脚本与工作台写出的**受管配置会把 `passwordEnv`、`adminPasswordEnv` 置空，只保留 `passwordFile` / `adminPasswordFile`**，避免进程里遗留的同名环境变量盖过受限文件。
- 运行中的插件在配置签名变化后，下一次调用会自动重建 runtime 并重新读取后端/embedding 设置。

### 受管 MariaDB 配置示例（安装脚本 / 工作台写入的形态）

```json
{
  "adapter": "mariadb",
  "project": "my-project",
  "mariadb": {
    "host": "127.0.0.1",
    "port": 3307,
    "user": "dsh_memory",
    "database": "dsh_memory",
    "passwordEnv": "",
    "passwordFile": "~/.dsh/memory/secrets/mariadb-app.pw",
    "adminUser": "dsh_mem_admin",
    "adminPasswordEnv": "",
    "adminPasswordFile": "~/.dsh/memory/secrets/mariadb-admin.pw"
  }
}
```

（示例中的 `~` 请换成实际绝对路径。）

### 推荐启用 embedding（示例）

本机 loopback 端点无需 key：

```json
{
  "embedding": {
    "endpoint": "http://127.0.0.1:11434/v1/embeddings",
    "model": "nomic-embed-text",
    "dimensions": 768,
    "apiKeyEnv": "MEMORY_KIT_EMBEDDING_KEY"
  }
}
```

或托管 OpenAI 兼容服务（实际可用模型、维度与地址以你选择的服务为准；`dimensions` 应与模型输出维度一致，也可留 `null` 由响应推断并写入元数据）：

```json
{
  "embedding": {
    "endpoint": "https://api.openai.com/v1/embeddings",
    "model": "text-embedding-3-small",
    "dimensions": 1536,
    "apiKeyEnv": "MEMORY_KIT_EMBEDDING_KEY"
  }
}
```

`endpoint` 必须是完整的 embeddings URL（通常以 `/v1/embeddings` 结尾），请求体为 `{ "model": "...", "input": ["text1", "text2"] }`，按 OpenAI 兼容响应解析 `data[].embedding`。`endpoint` 或 `model` 为空即关闭向量，自动使用文本模式。密钥绝不写进配置值，发给 `apiKeyEnv` 指向的环境变量或 `apiKeyFile` 指向的文件。

## 向量的定位：可选但推荐

| 模式 | 配置 | 检索方式 | 是否可用 |
|---|---|---|---|
| 纯文本（未配置 embedding） | `embedding.endpoint` 或 `model` 为空 | 关键词 / 完整子串 `LIKE` / 标签 / 中文 bigram 与字面打分 | **全部工具与迁移完整可用** |
| 向量 + 文本 | endpoint 与 model 都配置，写入/回填成功 | embedding 余弦距离（加年龄惩罚与相对门槛）+ 文字命中合并 | 推荐；同义改写与跨措辞召回更好 |
| 向量服务暂不可用 | 已配置，但请求失败/超时 | 自动降级为文字检索（`literal-fallback` + warning）；写入仍作为文本成功保存 | 不阻塞使用，恢复后 `memory_backfill` 补算 |

**我们建议启用向量**，因为它能找回没有字面重合但语义相近的记忆；但它不是安装或使用前提。本套件不要求 `sqlite-vec`、FTS5、Ollama 或任何在线 embedding 服务才能启动。

## 记忆治理

- **种类 `kind`**：`state`（当前状态）、`decision`（长期决策）、`lesson`（教训/机制）、`fact`（环境事实）、`goal`（目标）、`journal`（流水）、`note`（笔记，默认）。
- **状态 `status`**：`active`（在用，默认）、`superseded`（被更新条目取代）、`archived`（单纯退役）。检索只返回 `active`；`memory_get` 可按 id 查任何状态（查档）。
- **取代链**：`memory_write({ supersedes: "旧id" })` 会在同一事务把旧条目标为 `superseded` 并写 `superseded_by` 指向新条目；图谱以珊瑚色虚线显示取代边。
- **复核时钟**：新建条目时 `verified_at` 设为当前时间；编辑已有条目（`memory_write` 带 `id`）或 `memory_commit` 合并近似条目都**不会**刷新它。只是确认内容仍然有效时用 `memory_verify({ ids })`，不改正文。
- **保鲜期**：`state` / `fact` / `note` 默认 30 天，其它默认 365 天（可配置）；搜索输出与 `memory_stale` 会标 `STALE`，提示复核后再用。过期条目不会自动消失。
- **写入元数据（tags 约定，不改表结构）**：`memory_write` / `memory_commit` 可选 `source`（来源）、`scope`（适用范围）、`expires`（`YYYY-MM-DD`，过期即视为 STALE）、`dependsOn`（依赖的条目 id，逗号分隔）→ 序列化为 tags `source:…,scope:…,expires:…,depends:12+15`。
- **写入冲突提示**：启用向量时，`memory_write` 会在写入前找同项目最相近的 active 条目（余弦距离 ≤ `conflictDistance`，默认 0.35），命中则在结果里提示 `similar active entry #id … review for conflict`。**只提示，不自动合并、不自动判错**；确认旧条目过时就 `supersedes` 它。
- **STALE 拦截与用后反馈**：`memory_search` 结果会标 `stale` / `staleCount`；STALE 条目排在后面（降权 `stalePenalty`，默认 0.35），被报告 `harmful` 的条目再降权（`min(usedFail×0.05, 0.15)`）。`hideStale:true` 直接过滤掉 STALE 条目。`memory_feedback(id, "useful"|"harmful")` 把用后评价累计到 tags 的 `used_ok` / `used_fail`。
- **派生失效**：若条目的 `depends:` 指向的条目被 `memory_seal` 或 `supersedes` 封存，依赖它的 active 条目自动追加 `stale_by:<id>` 并视为 STALE；`memory_verify` 时清除该标记。
- **封存不物理删除**：`memory_seal({ ids, mode: "superseded" | "archived", reason })`；`reason` 追加到 `tags` 的 `sealed:<reason>`。
- **去重提交**：`memory_commit` 在启用向量且同 project、同 kind 已有 active 条目时，按余弦距离 ≤ `dedupeDistance`（默认 0.15）找最近条目并更新它（标题/正文/更新时间与新向量），返回 `merged:true` 与 `distance`。没有向量时普通写入，返回 `dedupeSkipped:true`。

## 15 个记忆工具

| 工具 | 必填 | 主要可选参数 | 说明 |
|---|---|---|---|
| `memory_write` | `title`, `body` | `kind`, `project`, `tags`, `status`, `id`, `supersedes`, `source`, `scope`, `expires`, `dependsOn` | 新增或按 `id` 更新；`supersedes` 为逗号分隔旧 id；标题 ≤200 字符；元数据写进 tags；向量可用时返回 `nearby` 冲突提示 |
| `memory_search` | `query` | `project`, `kind`, `limit`（默认 `topK` 8，最大 30）, `allProjects`, `hideStale` | 返回命中 id、kind、距离/来源、年龄/STALE 标记、标题与摘要；STALE 与 harmful 条目降权；`mode` 为 `semantic+literal` / `literal-fallback` / `text-only` |
| `memory_get` | `id` | — | 返回完整正文、状态、标签、时间戳与取代关系 |
| `memory_recent` | — | `project`, `kind`, `limit`（默认 10，最大 50）, `includeArchived` | 按 `updated_at` 倒序列出最新条目 |
| `memory_seal` | `ids` | `mode`（`superseded` / `archived`）, `reason` | 封存指定条目，使其不再出现在检索里 |
| `memory_verify` | `ids` | — | 刷新复核时间 `verified_at`，并清除 `stale_by` 失效标记 |
| `memory_feedback` | `id`, `outcome`（`useful` / `harmful`） | — | 记录用后评价，累计到 tags 的 `used_ok` / `used_fail`；`harmful` 会在检索中被降权 |
| `memory_stale` | — | `project`, `kind` | 列出超过保鲜期的 active 条目及年龄 |
| `memory_health` | — | `limit`（默认 10，最大 50）, `project` | **只读体检**：stale / expired / invalidated / harmful、无 tags、无 verified_at、无来源标签、superseded 缺链接或断链、项目键分布、语义近邻对（不写任何数据） |
| `memory_commit` | `title`, `body` | `kind`, `project`, `tags`, `supersedes`, `dedupeDistance`, `source`, `scope`, `expires`, `dependsOn` | 写结论；有向量时按相近度合并到已有条目（未传 `tags` 时保留原 tags） |
| `memory_status` | — | — | 后端、版本/路径、条目统计、已向量化条数、embedding 配置状态、配置路径 |
| `memory_backfill` | — | `force`, `batchSize`（默认 20，最大 100） | 为缺少向量的条目补算（`force:true` 重算全部）；MariaDB 自动按需加 `VECTOR(dim)`；需要 embedding 已配置 |
| `memory_migrate` | — | `dryRun`（默认 `true`）, `conflictPolicy`, `batchSize`, `switchAdapter`, `includeEmbeddings`, `sourcePath` | 旧 SQLite → MariaDB 预检/迁移/校验/可选切换，详见迁移技能与下文 |
| `memory_export` | `outputPath` | `includeEmbeddings`（默认 true） | 全量导出 JSONL（含 superseded/archived），路径可为绝对或相对记忆 home；文件权限 0600；不写凭据 |
| `memory_import` | `inputPath` | `conflictPolicy`（默认 `skip`） | 从 JSONL 导入，保留 id；冲突可 `skip`/`update`/`error` |

`kind` 受限于 `state / decision / lesson / goal / journal / note / fact`；`ids` / `supersedes` 使用逗号分隔的正整数 id 字符串（如 `"12,15"`）。

## MariaDB 适配器与中文检索

### 准备数据库

新用户直接使用安装技能（Windows）或工作台建库建账号。若已有 MariaDB 实例并希望手工准备，先创建 `utf8mb4` 数据库和专用账号（不要复用或覆盖现有生产库）：

```sql
CREATE DATABASE dsh_memory_kit CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
CREATE USER 'memory_kit'@'127.0.0.1' IDENTIFIED BY '请换成你自己的强密码';
GRANT ALL PRIVILEGES ON dsh_memory_kit.* TO 'memory_kit'@'127.0.0.1';
```

把密码放进环境变量或受限文件，再把配置的 `mariadb.host/port/user/database/passwordEnv` 指向它。插件首次启用 MariaDB 或执行迁移时自动建表，无需手工建表。

### 表结构

- `memory_entries`：`id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY`、`project`、`kind`、`title`、`body`、`tags`、`status`、`superseded_by`、`verified_at DATETIME(3)`、`session_tag`、`created_at DATETIME(3)`、`updated_at DATETIME(3)`；索引 `idx_project_kind`、`idx_updated`、`idx_status_updated`、`idx_kind_updated`。
- 仅在需要存储向量时才存在 `embedding VECTOR(dim)` 列（由带向量的迁移复制或 `memory_backfill` 自动添加；要求 MariaDB **≥11.8 LTS**）。纯文本模式建表时不创建向量列。
- `memory_kit_meta(k VARCHAR(64) PRIMARY KEY, v LONGTEXT)`：保存 `embedding_model`、`embedding_dim` 以及迁移进度/状态等元数据。
- 表字符集/排序规则为 `utf8mb4` / `utf8mb4_general_ci`；driver 时区统一按 UTC 读写，工具输出 ISO 8601 时间。

### 中文检索与向量

- MariaDB 不支持 MySQL 的 `WITH PARSER ngram`，因此本套件**不依赖 ngram**；中文纯文本检索使用 `LIKE` 完整子串（转义通配符）+ 关键词 + 标签 + 中文 bigram 打分。
- **推荐启用 embedding** 获得语义检索；语义命中与字面命中合并排序。
- 启用向量写入/加载需要 MariaDB **11.8 LTS 及以上**（`VECTOR` 是 11.7 引入、11.8 LTS 稳定；当前验证使用 11.8.8，本套件安装脚本固定安装 11.8.8）。低于 11.8 的既有实例仍可作为**纯文本后端**使用；若尝试写入向量或 `memory_backfill`，会得到明确错误/降级提示。
- 语义搜索在应用层取条目向量后做余弦计算（无 ANN 索引，见「已知限制」），MariaDB 的 `VECTOR` 列用于可靠存储、迁移复制与后续扩展。

## 旧 SQLite 数据源（仅迁移兼容）

**SQLite 不再面向新用户**：它只作为旧数据源、迁移源与离线演示保留。不配置 MariaDB 时工具会报错并指向安装技能，不会自动回退 SQLite；只有显式设置 `adapter: "sqlite"`（或 `DSH_MEMORY_KIT_ADAPTER=sqlite`、工作台/迁移工具显式指定）时才打开 SQLite 路径。旧数据请加载迁移技能 `dsh-memory-kit-migrate` 导入 MariaDB。

为兼容旧数据，`SqliteStore` 仍保留以下实现细节（也是测试覆盖的旧 SQLite 兼容路径）：

- **单连接、串行写队列**：一个插件 runtime 只打开一个 SQLite 连接；所有写操作经同一个异步队列依次执行，避免同进程并发写。
- **WAL + `synchronous=NORMAL` + `busy_timeout=5000`**：提升读写并发并减少等待；每次写入使用短事务 `BEGIN IMMEDIATE`。
- **网络调用在事务之外**：embedding 在进入事务前计算，事务里只做本地数据库写入，避免在持锁期间做网络 I/O。
- **应用层退避重试**：遇到 `SQLITE_BUSY` / `SQLITE_LOCKED`（或驱动返回的 database is locked/busy）时，在 `retryBudgetMs` 预算内指数退避重试；耗尽后给出明确的 busy 错误，不裸抛锁异常。
- **请放在本机磁盘**，不要放在 NAS/网盘/共享文件系统上跑 SQLite；多进程高并发或需要跨机器访问时使用 MariaDB。
- **测试实测**（旧 SQLite 兼容路径）：单进程 100 个并发混合操作（60 写 + 15 搜 + 15 复核 + 10 归档）全部成功、计数精确；双进程各写 50 条共 100 行无丢写、id 无重复；另一进程持写锁 1.6 秒时，`busy_timeout=500ms` 的写入经应用层重试仍成功。
- `memory_graph` 等视图也通过同一个 runtime/存储服务读取，不单独开写连接。

## 旧 SQLite 数据 → MariaDB 迁移

用户只需说「把以前 SQLite 的记忆迁到 MariaDB」，Agent 按 [`skills/dsh-memory-kit-migrate/SKILL.md`](skills/dsh-memory-kit-migrate/SKILL.md) 执行：先摸清现状（`memory_status`、`config.json` 的 `sqlite.path`）、备份、dry-run 预检、确认冲突策略、正式迁移、校验 `ok / fullyTransferred / vectorOk`、通过后才 `switchAdapter`，并做切换后验证。凭据通过配置里指向的环境变量/受限文件提供，**工具参数与对话里不传密码**。

### 流程摘要

1. **准备目标**：MariaDB 11.8.8 实例已就绪（新装的按安装技能完成），或已有实例配好 `mariadb.*`；可让用户在「记忆系统管理」工作台确认在线状态与数据库列表。建议先 `memory_export({ outputPath: "backup/pre-migrate.jsonl" })` 备份（若当前已被安装脚本切到空的新 MariaDB 库，则直接复制旧 `memory.sqlite` 文件作备份，或临时把 `adapter` 设回 `sqlite` 再导出）。
2. **预检（默认行为）**：`memory_migrate({})` 即 `dryRun:true`。只读取源 SQLite（只读连接）并检查目标版本/字符集/表状态，不写目标库任何内容（不建表、不写元数据）。预检报告告诉你会新增/更新/一致/冲突多少条，向量属于 `none` / `copy` / `skipped` 及原因。
3. **处理冲突（如需要，由用户拍板）**：
   - `skip`（默认）：目标已有同 id 不同内容的条目保留目标原样，其余条目照常迁移；报告 `conflicts:[...]`、`ok:false`、`fullyTransferred:false`，`switchAdapter` 会被拒绝。
   - `update`：用源条目覆盖该 id 的整条内容（含 `created_at`/`verified_at`/`session_tag`/状态等），完成后可校验通过。
   - `error`：若预检发现冲突，正式迁移在任何写入前直接失败，不写任何行。
4. **正式迁移**：`memory_migrate({ dryRun:false, conflictPolicy:"skip", batchSize:100 })`。逐批事务提交并写迁移元数据（`migration_status`、进度、时间等）；每批按内容哈希幂等：已一致的跳过，因此重复运行安全，失败后可重跑续传。
5. **校验**：迁移后重新从目标读取全部条目，按 `contentHash` 对比源与目标的 `id/project/kind/title/body/tags/status/superseded_by/verified_at/session_tag/created_at/updated_at`；统计 `matched`、`missing`、`mismatched`、`conflicts` 与向量复制数 `targetVectorCount`。`fullyTransferred = 无缺失 && 无不一致 && 无未解决冲突`；`vectorOk` 在 `vectorMode:"copy"` 时要求目标向量数等于源向量数，其它模式为真。`ok = fullyTransferred && vectorOk`。
6. **切换 adapter（可选）**：只有 `switchAdapter:true` 且 `fullyTransferred && vectorOk` 时，才把 `~/.dsh/memory/config.json` 的 `adapter` 改为 `"mariadb"`；否则不切换并在报告中说明原因。可以同一次调用带 `switchAdapter:true`，也可以在干净迁移后再跑一次 `memory_migrate({ dryRun:false, switchAdapter:true })`（幂等跳过已一致条目后切换）。切换后 runtime 下次调用自动重载，工具、3D 图谱与工作台都读取 MariaDB。
7. **向量处理**：
   - 源无向量：`vectorMode:"none"`，纯文本完整迁移；目标纯文本表不建 `VECTOR` 列。
   - 源有向量且默认 `includeEmbeddings:true`、目标没有向量列、MariaDB ≥11.8：`vectorMode:"copy"`，建表或 `ALTER TABLE ... ADD COLUMN embedding VECTOR(dim)` 并按批复制向量，同时写入 `embedding_model`/`embedding_dim` 元数据。
   - `includeEmbeddings:false` 或 MariaDB <11.8 或目标已有 `VECTOR` 列但维度与源不一致：`vectorMode:"skipped"`，**只迁文本字段（不写不兼容的向量）**，目标现有向量列保持不变；之后配置好 embedding 可 `memory_backfill` 补算（MariaDB 会自动加 `VECTOR(dim)`；若已有不同维度的向量列则需换新库/匹配维度）。
   - 目标向量维度与源不同不会自动改列大小；请使用新表/新库或与源同维度的模型后重新迁移/回填。
8. **迁移后检查**：`memory_status` 确认后端、条数与 embedding 状态；用 `memory_search` / `memory_get` 抽查；打开图谱或工作台确认条目数与取代关系。确认无误后可保留源 SQLite 文件作备份。

### 安全边界

- 源 SQLite 以**只读**方式打开，迁移代码不删除、不修改源文件。
- **不做双写/实时同步**：切换后新写入只进 MariaDB。若之后把 `adapter` 改回 `"sqlite"`，切换期间写入 MariaDB 的新条目不会自动出现在旧 SQLite 文件里，需要另行导出/导入。
- 报告与元数据只写路径/计数/哈希/模型名，不写数据库密码或 API key。
- 迁移不会改动 MariaDB 里 id 不冲突、内容哈希一致的条目；`conflictPolicy:"update"` 才会覆盖冲突条目。
- 如果目标表已经存在且 `id` 与源撞车但内容不同，按冲突策略处理；**不要**把生产库直接当实验目标，先预检并备份。

### 程序化调用（开发）

`runMigration(runtime, options)` 返回 `{ ok, dryRun, report, lines }`；`memory_migrate` 工具返回格式化后的 `lines` 文本。`report` 包含 `sourceRows/sourceVectors/sourceVectorDim/sourceEmbeddingModel/targetEntriesBefore/targetEntriesAfter/wouldInsert/wouldUpdate/identical/conflicts/inserted/updated/matched/missing/mismatched/vectorMode/vectorReason/targetVectorCount/vectorOk/fullyTransferred/switched/switchSkippedReason/target` 等字段。失败（例如凭据缺失、数据库不可连、`conflictPolicy:"error"` 命中冲突）会抛出错误；中途失败会把 `migration_status` 记为 `failed`，重跑可续传。

## JSONL 导出与导入

- `memory_export({ outputPath, includeEmbeddings: true })`：按 id 顺序导出全部条目（包括 superseded/archived）；每行一个 JSON，包含全部存储字段与向量（若存在且 `includeEmbeddings` 不为 false）；文件以 `0600` 权限写入；`outputPath` 可为绝对路径或相对记忆 home 的路径。不包含任何数据库凭据。
- `memory_import({ inputPath, conflictPolicy })`：逐行解析（忽略空行、容忍 UTF-8 BOM），校验 id 为正整数、`title`/`body` 必填、向量为数字数组；保留 id 写入当前后端。已存在同 id 且内容哈希一致则跳过；不同则按 `skip`（默认，保留现有）/ `update`（覆盖）/ `error`（报错并回滚本次事务）处理。
- 适合备份、换机器、在旧 SQLite 与 MariaDB 之间手动搬运；大量数据迁移仍推荐 `memory_migrate`（自动建表、迁移元数据、校验与切换）。

## 3D 记忆图谱

安装并启用后，会话顶栏右侧（「更多」左边）多一个 **记忆图谱** 入口；「记忆系统管理」工作台里也提供「打开 3D 记忆图谱」按钮。点开是全屏浮层（原生 Canvas 2D 绘制，无第三方图形库），读取当前 runtime 的同一个后端（默认 MariaDB；显式旧 SQLite 配置时为 SQLite）：只读，不写数据库、不调用 embedding 服务。

- **节点** = 一条记忆（包括 superseded / archived，可在工具栏过滤）；颜色按 `kind`：决策暖橙、教训珊瑚、事实薄荷、状态麦金、流水藕紫、笔记钢蓝、目标浅桃；圆大小随正文长度；虚线空心节点表示已被取代。
- **连线**三种，可分别开关：`near` 语义相近（来自已存储向量的余弦距离）、`tag` 共同标签（Jaccard ≥ 0.12）、`supersede` 取代关系（虚线）。没有向量的条目只靠标签与取代关系连线。
- **交互**：左键拖动旋转（yaw/pitch）；右键或 Shift+拖动平移；滚轮以光标为锚缩放（0.45×–3.6×）；双击画布复位；左下 `＋ / － / ⤢` 按钮；`Esc`、遮罩或右上 `✕` 关闭。
- **降噪**：静止时只画节点与很淡的连线、不铺全部标签；悬停/点选某节点时高亮焦点及其邻居、只显示相连的边与附近标签，其它节点压暗。点选后右侧显示标题、kind/状态/项目、正文、tags、更新时间、相邻条目与取代提示。
- **工具栏过滤**：按项目、kind、边类型、「含归档」过滤；过滤后重新布局并保留镜头角度。原生下拉框显式设置深色背景、浅色文字与 `color-scheme: dark`，避免 Windows 展开时白底白字。
- **派塔台视觉**：主行动/焦点色暖橙 `#d99a6c`（hover `#e7ae84`），薄荷 `#7ee0c6` 只用于状态灯（后端就绪与语义/文本模式），深色表面 `#151b23` / 底层 `#0d1219`、文字 `#e2e8f0`；标题区含 3D 徽标与后端状态 chip（`MariaDB · 语义检索` / `SQLite · 文本检索` 等）。对话框、按钮、筛选 chip 与焦点环统一为暖橙/石板色系。
- **宿主路由**（只读）：
  - `GET /dsh-memory-kit/graph` → `{ ok, generatedAt, backend, vectorEnabled, embeddingModel, nodes, edges, projects, kinds, stats }`；5 秒缓存（`graph.cacheMs`）并合并并发请求；配置变化后缓存失效；出错返回 503 JSON。
  - `GET /dsh-memory-kit/entry?id=<正整数>` → `{ ok, entry }`，`tags` 归一化为数组、`embedding` 不下发；非法 id 400、不存在 404；非 GET 405（`Allow: GET`）。
- 工作台路由 `GET/POST /dsh-memory-kit/workbench` 见「[记忆系统管理](#记忆系统管理可视化工作台)」与 [`docs/DETAIL.md`](docs/DETAIL.md#宿主工具与路由)。

## 技能、模板与演示数据

- **三份技能**（均随包分发在 `skills/`，**插件安装时不会自动复制到 `~/.dsh/skills`**；需把技能目录复制到 DSH 技能目录、运行随包脚本 `skills/install-skills.ps1`，或由宿主加载后生效。装完后新会话的 agent 才能在技能目录里看到它们；找不到技能时 agent 也可直接读插件包里的 `SKILL.md`）：

  | 技能 | 用途 |
  |---|---|
  | [`skills/dsh-memory-kit-mariadb-install/SKILL.md`](skills/dsh-memory-kit-mariadb-install/SKILL.md) | 在 Windows 安装/配置/修复 MariaDB 11.8.8 实例，或接入已有实例；配套脚本 `scripts/install-mariadb-11.8.8.ps1` |
  | [`skills/dsh-memory-kit-migrate/SKILL.md`](skills/dsh-memory-kit-migrate/SKILL.md) | 旧 SQLite 数据 → MariaDB：识别、备份、dry-run、冲突策略、正式迁移、校验、切换、回滚与排障 |
  | [`skills/dsh-memory-kit/SKILL.md`](skills/dsh-memory-kit/SKILL.md) | 日常使用手册：`memory_*` 工作流、`ledger_*` 记忆台账工具速查与「不忘记」闭环（接班读台账/记忆 → 做中写决策 → 收尾 `memory_commit` + `ledger_write` + `ledger_log_write` + `ledger_triage`）、三份技能分工、工作台说明（含防误切换与一步建库）、安装与配置、常见问题 |

- **一键安装技能**：`powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"`。脚本把 `skills/dsh-memory-kit`、`skills/dsh-memory-kit-mariadb-install`（含 `scripts/install-mariadb-11.8.8.ps1`）、`skills/dsh-memory-kit-migrate` 复制到 `%USERPROFILE%\.dsh\skills\`；可选 `-TargetDir`（目标技能目录）、`-SourceDir`（源 skills 目录）。已存在的同名技能目录会先备份为 `<名字>.bak-<时间戳>` 再覆盖。
- **项目约定模板**：[`templates/AGENTS.md`](templates/AGENTS.md)，告诉新会话的 Agent 接班、写入、封存、验证、交接怎么做。
- **台账模板**：[`templates/ledger/LEDGER.md`](templates/ledger/LEDGER.md)、[`DECISIONS.md`](templates/ledger/DECISIONS.md)、[`LESSONS.md`](templates/ledger/LESSONS.md)（本项目编写的 Markdown 模板）。**记忆台账运行时已随本包携带**：第三方 MIT 插件 [`dsh-ledger-memory`](https://github.com/18477514055/dsh-ledger-memory) 1.7.0（作者陈黛华）的**修补副本**（`vendor/dsh-ledger-memory`：适配 DSH 0.4 的 `connection.admit` 鉴权、用户可见名「记忆台账」、看板并入「记忆系统管理」的「记忆台账」页签并精简统一风格）。安装本包后使用 `ledger_*` 工具；署名、修改说明与 MIT 许可全文见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)、`vendor/dsh-ledger-memory/MODIFICATIONS.md` 与 [`licenses/dsh-ledger-memory.LICENSE.txt`](licenses/dsh-ledger-memory.LICENSE.txt)。
- **离线演示**：`demo/sample-memories.jsonl` 有 7 条示例（含一条取代链，`project: "demo"`）。`demo/seed.mjs` 是**离线演示**：固定显式 `adapter: "sqlite"`（旧数据源，仅演示数据模型，不连接真实数据库），默认用临时目录，拒绝写入 `~/.dsh/memory`；输出会说明正式使用请安装 MariaDB 11.8.8 实例：

  ```powershell
  node demo/seed.mjs                 # 新建临时演示目录，不影响任何真实记忆
  node demo/seed.mjs .\demo-memory   # 写入你指定的独立演示目录
  ```

## 测试

```powershell
npm test
```

测试文件共 6 个、**18 项**：

| 文件 | 项数 | 覆盖 |
|---|---|---|
| `tests/core.test.mjs` | 5 | 旧 SQLite 兼容路径（显式 `adapter: sqlite`）文本模式全流程、保鲜/STALE、图谱模型、JSONL 往返、错误输入 |
| `tests/embedding.test.mjs` | 1 | 可选 embedding 语义召回、去重合并、图谱 near 边、降级与 backfill |
| `tests/sqlite-concurrency.test.mjs` | 3 | 旧 SQLite 兼容路径：100 并发混合操作、双进程争写、持锁重试 |
| `tests/ui-config.test.mjs` | 4 | 默认后端为 MariaDB / SQLite 仅旧数据兼容、密钥不回显；15 工具与路由（在旧 SQLite 配置上验证工具可用）与释放清理；client 四个 slot 注册（含工作台 `sidebar.panellist` / `main`）与主题/原生下拉检查；默认 MariaDB 未配置时工具提示加载安装技能且工作台报告未就绪 |
| `tests/mariadb-migration.test.mjs` | 3 | 真实 MariaDB：纯文本迁移与切换、冲突 error/skip/update、向量回填/同维复制/不同维跳过向量仍迁文本 |
| `tests/workbench-mariadb.test.mjs` | 2 | 真实 MariaDB：工作台管理面——总览、建库、建账号授权 + 受限密码文件 + 切换、重复账号拒绝、跨库被拒、只读不可写、`kit-use`、无管理员凭据时降级只读视图；以及通过插件 HTTP 路由（`GET`/`POST /dsh-memory-kit/workbench`）走通「未就绪 → 建库 → 建账号并切换 → 记忆系统在线」并拒绝非法输入；另含**一步式建库建账号**（库名即账号、返回一次性密码与密码文件、不切换记忆库）及**已绑定在线记忆库后 `kit-use` 与 `user-create`+`switchKit` 跨库被 400 拒绝且配置不变**的断言 |

- **默认（不带 MariaDB 环境变量）**：MariaDB 相关 5 项跳过、其余 13 项通过（实测：`tests 18 / pass 13 / fail 0 / skipped 5`）；**带一次性真实 MariaDB 11.8.8 环境变量时全跑 18/18 通过**。
- 也可直接运行 `node --test tests/core.test.mjs` 等单个文件。

### 运行真实 MariaDB 测试（可选，需要一次性测试实例）

> ⚠️ 集成测试会 **DROP 目标库中的 `memory_entries` 与 `memory_kit_meta`** 再重建；`tests/workbench-mariadb.test.mjs` 还会创建并删除 `mk_wb_test_db`、`mk_wb_route_db` 两个测试库与 `mk_wb_user`、`mk_wb_ro`、`mk_wb_route_user` 账号，以及一步式建库建出的同名账号 `mk_wb_test_db`（管理员用临时实例里无密码的 `root`）。只能把以下变量指向你自己的一次性临时测试 MariaDB 11.8.8 实例/账号，**绝不要指向生产库或含有数据要保留的库**。

```powershell
$env:MEMORY_KIT_TEST_MARIADB_HOST = "127.0.0.1"
$env:MEMORY_KIT_TEST_MARIADB_PORT = "3306"
$env:MEMORY_KIT_TEST_MARIADB_USER = "memory_kit_test"
$env:MEMORY_KIT_TEST_MARIADB_DATABASE = "dsh_memory_kit_test"
$env:MEMORY_KIT_MARIADB_PASSWORD = "<测试账号密码>"
node --test tests/core.test.mjs tests/embedding.test.mjs tests/sqlite-concurrency.test.mjs tests/ui-config.test.mjs tests/mariadb-migration.test.mjs tests/workbench-mariadb.test.mjs
```

（或设置好变量后 `npm test`。）

## 已知限制

- **DSH-only**：不提供 MCP/CLI/跨 CLI 客户端；也不做 SQLite ↔ MariaDB 双写或实时同步；无自动后台维护任务。
- **语义检索在应用层计算**：对带有向量的条目取回后在进程内逐个算余弦（MariaDB 与旧 SQLite 相同），没有 ANN 索引，也没有用 MariaDB 的 `VECTOR` 索引做数据库端 KNN。数千条以内的个人/小团队记忆很轻快；数据量很大时应考虑后续版本引入数据库端向量索引或独立向量库。字面候选两后端各上限 800 行，结果最终按 `limit` 截断。
- **切换 embedding 模型/维度**：同维度换模型可用 `memory_backfill({ force:true })` 重算全部向量；不同维度需要新数据库/新表（MariaDB 新库或空表；旧 SQLite 换文件），不会自动调整已有 `VECTOR(dim)` 列。若目标已有不同维度向量列，迁移会跳过向量只迁文本，之后的 `memory_backfill` 也会因维度不符要求换库/匹配维度。
- **MariaDB `VECTOR` 强依赖 11.8 LTS+**：低版本既有实例只能纯文本；`memory_backfill`/带向量写入会给出明确错误或降级提示。本套件安装脚本固定安装 MariaDB 11.8.8（仅 Windows x64）。MariaDB 不支持 MySQL `ngram`，中文全文也不使用 ngram；纯文本检索基于 `LIKE`/关键词/中文 bigram，不能保证找回完全无字面重叠的改写。
- **SQLite 仅作旧数据源/迁移兼容**：仍保留单连接串行写与重试等防锁实现并通过并发测试，但它不是为高并发多写者服务设计，也不是新用户后端；请按迁移技能导入 MariaDB。
- **技能文件不会随插件安装自动写入**：本包只包含 `skills/`，需手动复制到 DSH 技能目录、运行 `skills/install-skills.ps1`，或由宿主加载；本套件不会在插件安装时改写 `~/.dsh/skills`。
- **安装脚本的登录自启分支未实测**：`Register-ScheduledTask` 分支未在真实用户机器上端到端验证（交付验证使用 `-NoAutostart`）；失败时按输出提示手动运行 `start-mariadb.ps1`。安装脚本仅支持 Windows x64，Linux 不在本次范围。
- **工作台已在真实 DSH 页面实机验收**：隔离 profile 中走通「建库 → 设为记忆库 → 在线」；真实 profile 中已绑定记忆库后「设为记忆库」入口与「创建后切换」勾选隐藏、一步式建库表单显示只读用户名与带「复制密码」的随机密码、一次性密码通知条吸顶。自动化覆盖另有静态/桩测试（模块加载、四个 slot 注册、初始渲染）与真实 MariaDB 的管理面接口测试。
- **3D 图谱**：浮层有 5 秒默认缓存；不提供在图中直接编辑/删除；超大图（数万节点）未做虚拟化/ANN，定位个人或小团队规模。WebGL/原生 Canvas 视觉、槽位与交互以宿主版本为准；交付前完成模块注册、渲染返回与主题/原生下拉的自动化检查。
- **标题长度**：`memory_write` 校验标题最长 200 字符；`tags` 存为逗号分隔字符串（MariaDB `VARCHAR(255)`），请保持简短。

## 目录结构

```text
dsh-memory-kit/
  package.json, cordis.patch.yml, icon.svg, locale/
  index.js               宿主插件：15 个工具 + 3 条路由（graph、entry、workbench GET/POST）
  client.js              Web 前端：顶栏「记忆图谱」入口 + 3D 浮层 + 左侧「记忆系统管理」入口与工作台面板
  lib/
    config.js            配置默认值（adapter 默认 mariadb）/加载/保存/密钥解析/安装提示
    embed.js             OpenAI 兼容 embedding 客户端
    sqlite-store.js      node:sqlite 适配器（旧数据源/迁移兼容：WAL、队列、重试）
    mariadb-store.js     MariaDB 适配器（文本 / 可选 VECTOR）
    mariadb-admin.js     工作台管理面：管理员连接、服务器/库/账号总览、建库、一步建库建账号、建账号授权（host 自动探测）、切换记忆库
    service.js           业务逻辑、搜索/去重/图谱、runtime 热重载
    migrate.js           旧 SQLite → MariaDB 迁移与校验
    transfer.js          JSONL 导出/导入
    util.js              哈希、分词、余弦、时间等纯函数
  docs/DETAIL.md         插件详情与实现说明
  skills/
    install-skills.ps1   把三份技能复制到 DSH 技能目录（已存在先备份为 <名字>.bak-<时间戳>）
    dsh-memory-kit-mariadb-install/SKILL.md + scripts/install-mariadb-11.8.8.ps1
    dsh-memory-kit-migrate/SKILL.md
    dsh-memory-kit/SKILL.md
  templates/             AGENTS.md 与台账/决策/教训模板
  licenses/              dsh-ledger-memory.LICENSE.txt（随包依赖的第三方 MIT 许可原文）
  demo/                  sample-memories.jsonl 与离线演示 seed.mjs
  tests/                 node:test 测试（含真实 MariaDB 集成测试，默认跳过）
  README.md, README.en.md, LICENSE, THIRD_PARTY_NOTICES.md
```

## 许可与致谢

本项目（`dsh-memory-kit` 自研部分）以 **MIT License** 发布，版权行为 `dsh-memory-kit contributors`，见 [`LICENSE`](LICENSE)。整套记忆系统还包含第三方组件：`mysql2`（MIT）与基于 [`dsh-ledger-memory`](https://github.com/18477514055/dsh-ledger-memory) 1.7.0 的**修补副本**（MIT，作者陈黛华；已修改：鉴权兼容、用户可见名改为记忆台账、看板并入本套件工作台并精简界面，详见 `vendor/dsh-ledger-memory/MODIFICATIONS.md`）。它们的署名与许可全文见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与 [`licenses/`](licenses/)；第三方组件保留各自版权，本文档不把它们声称为本项目原创。特别感谢 DSH 提供的插件、工具与前端槽位机制，以及派塔台视觉语言对图谱与工作台界面的启发。
