# dsh-memory-kit 插件详情

`dsh-memory-kit` v0.3.1 是给 DeepSeek Harness 的完整长期记忆系统：**长期记忆库（DSH 插件 + MariaDB 11.8.8 实例 + 三份技能）＋ 记忆台账（第三方 MIT 插件 `dsh-ledger-memory` 1.7.0 的修补副本，随包携带；看板并入「记忆系统管理」的「记忆台账」页签）**。它把「写入—检索—取代—复核—封存」的记忆治理、默认 MariaDB 后端（MariaDB 11.8.8）、旧 SQLite 数据源/迁移兼容、可选但推荐的向量语义检索、Agent 可执行的 SQLite→MariaDB 迁移、只读 3D 记忆图谱、「记忆系统管理」工作台的三个页签（概览 / 项目 / 记忆台账），以及台账运行时（活跃台账注入、`ledger_*` 工具、决策/目标/教训卡、追加日志、压缩胶囊、交接单）放在一次安装里。

## 0.3.1 更新（2027-01-01）

- **环境声明更新**：DSH 最低要求与验证版本由 `>=0.4.0-rc.1` 统一改为 `>=0.4.0-rc.2`（`package.json` / `package-lock.json` 的 `engines.dsh`、README、README.en、技能说明同步）。代码与数据格式与 0.3.0 相同。

## 0.3.0 更新（2027-01-01）

- **记忆卫生与防降智**：新增只读体检 `memory_health` 与用后反馈 `memory_feedback`（共 15 个工具）；写入支持 `source/scope/expires/dependsOn` 元数据（tags 约定）；写入前返回相似条目 `nearby` 冲突提示（不自动合并）；`memory_search` 支持 `hideStale`，STALE / harmful 降权；依赖被取代时级联 `stale_by` 失效，`memory_verify` 清除；`memory_recent` 默认只返回 active。

## 0.2.1 更新（2026-12-31）

- **主题适配**：此前「记忆系统管理」工作台、内嵌记忆台账与 3D 图谱配色写死为暗色；0.2.1 起全部改走 `--mk-*` CSS 变量（`:root` 为明亮主题，`body[data-ds-dark-theme]` 恢复原暗色），跟随 DSH 的明亮 / 暗色主题自动切换；3D 图谱 canvas 在每次绘制时读取当前主题色并监听主题切换重绘，原生下拉框与选项也随主题变化。
- **默认描述中文化**：`package.json` 与 `zh` 语言包描述改为中文。
- 功能、工具与数据格式不变；验证：`npm test` 默认环境 13 pass / 5 skip（0 fail）。


## 定位与设计原则

- **DSH-only**：一个 host 插件（`index.js`）加一个 Web client（`client.js`）；不提供独立 MCP/CLI。
- **每席位独立库**：每个 DSH profile 拥有自己的记忆 home（默认 `~/.dsh/memory/`）与自己的配置/数据库，不跨席位共享。
- **MariaDB 11.8.8 默认后端**：使用本套件的用户直接安装/连接 MariaDB 11.8.8 实例；未配置 MariaDB 时 `memory_*` 工具报错并提示加载技能 `dsh-memory-kit-mariadb-install`，**不自动回退 SQLite**。
- **SQLite 仅作旧数据源/迁移兼容**：显式 `adapter: "sqlite"` 仍可读取旧数据、作为迁移源与离线演示；不面向新用户。
- **完整交付含三份技能 + 工作台 + 3D 图谱**：`dsh-memory-kit-mariadb-install`（Windows 安装 MariaDB 11.8.8 实例）、`dsh-memory-kit-migrate`（旧 SQLite → MariaDB）、`dsh-memory-kit`（日常使用，含 `ledger_*` 台账工具速查与「不忘记」闭环）；随包脚本 `skills/install-skills.ps1` 把三份技能复制到 `%USERPROFILE%\.dsh\skills\`（已存在同名目录先备份为 `<名字>.bak-<时间戳>`）；「记忆系统管理」工作台用于肉眼查看状态、建库（可一步建同名账号）、建账号授权与切换记忆库（已在线绑定后隐藏切换入口）。
- **不修改其它插件/生产数据**：插件只读写自己的记忆 home 与配置中指定的数据库；工作台只新建数据库/账号、拒绝覆盖已有账号、不删除数据库；已在线绑定可用记忆库后，未显式确认的跨库切换被后端拒绝（配置不变）；一步式建库建账号仅在账号步骤失败时 DROP 回滚刚建的空库；测试只在一次性临时目录/一次性数据库上运行。
- **向量可选但推荐**：没有 embedding 模型/key 时所有工具与迁移在纯文本模式下完整可用。
- **面向 Agent 的可解释输出**：工具返回人类可读文本；搜索显示距离、字面/语义来源、年龄与 `STALE`；迁移报告明确 `ok`、`fullyTransferred`、`vectorOk`、`switched` 与跳过原因。

## 文件与职责

| 文件 | 职责 |
|---|---|
| `index.js` | DSH host 插件：`name = "dsh-memory-kit"`，`inject = ["tools","webServer"]`；注册 15 个工具与 3 条路由：`/dsh-memory-kit/graph`、`/dsh-memory-kit/entry`（只读 GET）和 `/dsh-memory-kit/workbench`（`auth:'required'`，GET 状态 / POST 动作）；`ctx.effect` 返回释放函数 |
| `client.js` | `window.__ModuleLoader__.load({ id: "dsh-memory-kit", factory })`；进程内 React（`require("react")`），零第三方图形库；注册 4 个 slot：顶栏「记忆图谱」按钮、3D 浮层、左侧菜单「记忆系统管理」、主区域工作台面板 |
| `lib/config.js` | 默认配置（`adapter: "mariadb"`，含 `mariadb.adminUser` 等）、`~/.dsh/memory/config.json` 读取/原子写入（0600）、adapter 归一化、环境变量覆盖、密钥解析（env → file）、`mariadbMissingFields` 与 `MARIADB_INSTALL_HINT`；不把真实密钥写进配置 |
| `lib/embed.js` | `Embedder`：OpenAI 兼容 `/v1/embeddings`；loopback 端点可无 key；超时、响应校验、维度校验；不把 key 写入错误信息 |
| `lib/sqlite-store.js` | 基于内置 `node:sqlite` 的 `SqliteStore`（旧数据源/迁移兼容）：建表、WAL、`synchronous=NORMAL`、`busy_timeout`、单连接串行写队列、`BEGIN IMMEDIATE` 短事务、BUSY/LOCKED 重试；只读模式用于迁移源 |
| `lib/mariadb-store.js` | `MariaDbStore`：`mysql2/promise` 懒加载、utf8mb4、`DATETIME(3)`、动态 `VECTOR(dim)` 列、`VEC_FromText/ToText`、`memory_kit_meta`、逐批事务导入；未配置时抛出带安装提示的错误 |
| `lib/mariadb-admin.js` | 工作台管理面：`adminCredentials`、`openAdmin`、`serverOverview`（admin/app 两种模式）、`createDatabase`、`createDatabaseWithAccount`（一步建库并建同名账号，失败回滚空库）、`createAccount`（host 缺省自动探测 `detectAccountHost`）、`useDatabase`、`randomAlnumPassword`（字母+数字，排除易混字符）；不返回/不记录已有密码，新密码只在创建响应中出现一次并写入受限文件 |
| `lib/service.js` | `MemoryService`：校验与写入/更新/封存/复核/过期/回填/导出前逻辑、检索评分、去重、`buildGraph`；`createRuntime` 按配置签名自动重建 |
| `lib/migrate.js` | `runMigration`：预检、分批迁移、hash 校验、冲突策略、向量复制/跳过、可选切 adapter |
| `lib/transfer.js` | JSONL 全量导出/解析/导入 |
| `lib/util.js` | `contentHash`、标签归一化、query 分词（含 CJK bigram）、`literalScore`、`cosineDistance`、日期转换等纯函数 |
| `cordis.patch.yml` | 同一 `insert` 中声明两个插件行：`id/name: dsh-memory-kit`（本项目）与 `id/name: dsh-ledger-memory`（第三方 MIT 的修补副本）；安装本包即同时启用「记忆系统管理（概览 / 项目 / 记忆台账）/ 3D 图谱 / `memory_*`」与「`ledger_*`」 |
| `skills/dsh-memory-kit-mariadb-install/SKILL.md` + `scripts/install-mariadb-11.8.8.ps1` | 安装/修复 MariaDB 11.8.8 实例或接入已有实例；Windows 安装脚本（下载校验、初始化、启动、建库建账号、写受限密码文件与配置、登录计划任务、`-Status`/`-Stop`） |
| `skills/dsh-memory-kit-migrate/SKILL.md` | 旧 SQLite → MariaDB 迁移对话流程：识别、备份、dry-run、冲突策略、正式迁移、校验、切换、回滚与排障 |
| `skills/install-skills.ps1` | 把 `skills/dsh-memory-kit`、`skills/dsh-memory-kit-mariadb-install`（含 `scripts/install-mariadb-11.8.8.ps1`）、`skills/dsh-memory-kit-migrate` 复制到 DSH 技能目录（默认 `%USERPROFILE%\.dsh\skills\`）；可选 `-TargetDir`（目标目录）、`-SourceDir`（源 skills 目录）；已存在的同名技能目录先备份为 `<名字>.bak-<时间戳>` 再覆盖；不自动运行，不改 DSH 配置 |
| `skills/dsh-memory-kit/SKILL.md` | 日常使用手册：`memory_*` 工作流、`ledger_*` 记忆台账工具速查与「不忘记」闭环（接班读台账/记忆 → 做中写决策 → 收尾 `memory_commit` + `ledger_write` + `ledger_log_write` + `ledger_triage`）、三份技能分工、工作台说明（防误切换、一步建库建账号）、安装与配置、常见问题 |
| `templates/`, `demo/` | AGENTS.md 与台账/决策/教训模板；7 条演示 JSONL 与离线演示种子脚本（固定显式 `adapter: "sqlite"`，不连接真实数据库） |
| `package.json` | 版本 0.3.1；`engines.dsh` 为 `>=0.4.0-rc.2`；`dependencies` 为 `mysql2 ^3.24.6` 与 `dsh-ledger-memory: file:./vendor/dsh-ledger-memory`，`bundledDependencies` 含 `dsh-ledger-memory`，`files` 含 `vendor`；`dsh.client.inject` 为 `@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-ui-sidebar` |
| `lib/projects.js` | 项目主数据校验（`normalizeProjectInput`）、记忆台账只读摘要（`readLedgerSummary`）、工作台项目视图合并（`buildProjectViews`） |

## 记忆台账运行时（第三方，随包携带的修补副本）

- **归属**：文件/记忆台账运行时来自第三方 MIT 插件 [`dsh-ledger-memory`](https://github.com/18477514055/dsh-ledger-memory)，作者陈黛华（GitHub `18477514055`，npm 维护者 `zjh18477514055`）；**不是 `dsh-memory-kit` 原创代码**。本包基于 1.7.0 打了修补副本放在 `vendor/dsh-ledger-memory/`（33 个上游文件 + `MODIFICATIONS.md`），`package.json` 用 `file:./vendor/dsh-ledger-memory` 依赖并 `bundledDependencies` 打包；`node_modules/dsh-ledger-memory` 指向它；`cordis.patch.yml` 同时插入 `dsh-memory-kit` 与 `dsh-ledger-memory` 两行。
- **已修改（2026-12-30，dsh-memory-kit contributors）**：① `lib/settings-http.js` 的 `authorizeRequest()` 支持 DSH 0.4 宿主的 `connection.admit()`（返回 `{peer}` 或 `{rejection}`）同时保留旧 `requestRejection()`，`lib/index.js` 照上游 1.10.0 注入 `connection` + `connection.authentication` 并传 viewScope——修复看板/设置路由在 DSH 0.4.0-rc.2 上报 503/403；未削弱鉴权，失败仍默认拒绝。② 用户可见文案「项目台账」→「记忆台账」（`lib/client.js`、`lib/part3.js`、`lib/part5.js`、`lib/part1-store.js`、`lib/part2.js`）；包名、`ledger_*` 工具名、路由、文件格式与候选文件名匹配不变。③ `lib/client.js` 去掉单独侧栏入口与 main slot 注册，改为 `globalThis.__dshMemoryLedgerBoard` 暴露 `LedgerBoard` 供记忆系统管理「记忆台账」页签内嵌；同时精简看板头部（去掉重复标题、开发者向上下文行、「进入编辑器」、草稿说明长文、结构化编辑器长说明等）。④ 套件 `client.js` 注入 `.mk-wb .plb-board` 作用域的覆盖样式，统一派塔台配色（暖橙 #d99a6c、薄荷 #7ee0c6、表面 #151b23、底色 #0d1219、文字 #e2e8f0）。详见 `vendor/dsh-ledger-memory/MODIFICATIONS.md`。
- **版本选择**：npm 上最新是 1.10.0，但它的 `engines.dsh` 声明为 `>=0.1.2-alpha.2 <0.4.0-0`，与当前验证环境 DSH 0.4.0-rc.2 不符；1.7.0 是在该环境验证过的基础版本，故以 1.7.0 为基线做上述修补（无 `engines.dsh` 限制）。升级前先核对上游声明并在隔离 profile 重测。
- **署名与许可**：[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) 列出作者、仓库、npm、关系与 MIT 全文；[`licenses/dsh-ledger-memory.LICENSE.txt`](../licenses/dsh-ledger-memory.LICENSE.txt) 保留上游 `LICENSE` 原文（`Copyright (c) 2026 陈黛华`）。`files` 字段包含 `licenses`，打包后随包分发。
- **归属边界**：`templates/AGENTS.md` 与 `templates/ledger/{LEDGER,DECISIONS,LESSONS}.md` 是本项目编写的 Markdown 模板；台账插件本身的代码、工具（`ledger_*`）、内嵌看板组件、压缩胶囊与日志机制是上游实现（看板 UI 经本套件精简与样式覆盖）。MIT 允许修改和再分发，已在副本中保留 `Copyright (c) 2026 陈黛华` + MIT 全文，并在 `MODIFICATIONS.md` / `THIRD_PARTY_NOTICES.md` 注明「基于 dsh-ledger-memory 1.7.0，已修改」及修改点。
- **两套存储不自动同步**：数据库记忆（`memory_entries`，长期结论/治理/图谱）与记忆台账（项目目录下 `*-ledger-memory/` 的 Markdown，当前状态/下一步/决策/教训）是独立存储，不会自动合并；靠 `templates/AGENTS.md` 与使用技能的工作流约定同时读写。台账项目需在会话中 `/ledger init`（或按上游说明）初始化；未初始化时看板显示提示。

## 项目主数据与工作台「项目」页签（v0.2.0 起）

- **表**：MariaDB 记忆库中的 `memory_projects`（`project_key VARCHAR(64) PK`、`name`、`description`、`category`、`tags`、`status`、`workspace_path`、`ledger_dir`、`created_at`、`updated_at`）。`MariaDbStore.init()` 自动 `CREATE TABLE IF NOT EXISTS`，并把 `memory_entries` 里已有但未登记的 distinct `project` 用 `INSERT IGNORE` 回填；`writeEntry()` 每次写入自动登记/刷新项目 `updated_at`。`memory_entries.project` 仍是自由字符串，向后兼容；旧 SQLite 后端不支持项目主数据（`projects.supported=false`）。
- **绑定**：项目可绑定 `workspacePath`（工作区绝对目录）与 `ledgerDir`（记忆台账目录，需含 `LEDGER.md`）。工作台摘要优先用 `ledgerDir`，否则在 `workspacePath` 直接子目录中找 `*-ledger-memory` 且含 `LEDGER.md` 的最新目录；只读摘要不写任何文件。
- **工作台**：`GET /dsh-memory-kit/workbench` 新增 `projects: { ok, supported, items }`；每个 item 含项目字段、`counts`（active/superseded/archived/other/total 来自 `memory_entries` 按 project+status 聚合）、`lastUpdated`、`ledger`（`found/dir/lineCount/revision/updatedAt/currentState/nextStep/decisions/lessons` 或 `note`）。`POST /dsh-memory-kit/workbench` 新增 `{ "action": "project-save", "project": {...} }`，经 `normalizeProjectInput` 校验后 `MariaDbStore.saveProject()` upsert。修改/新建项目走 `auth: 'required'` 的同一路由。
- **UI**：`client.js` 的 `WorkbenchPanel(props)` 顶部有 概览 / 项目 / 记忆台账 三个页签；项目页签列出项目卡（名称、key、分类、标签、状态 chip、记忆统计、工作区与台账目录、台账摘要 chips + 当前状态/下一步）和编辑表单（项目键仅新建可填，名称、分类、状态下拉、标签、工作区路径、台账目录、描述）。记忆台账页签渲染 `globalThis.__dshMemoryLedgerBoard.LedgerBoard`（传 `useSessions`），并加载 `.mk-wb .plb-board` 覆盖样式。

## 配置默认与密钥解析

默认配置（`lib/config.js` 的 `defaultConfig`）关键字段：

```json
{
  "adapter": "mariadb",
  "project": "default",
  "sqlite": { "path": "memory.sqlite", "busyTimeoutMs": 5000, "retryBudgetMs": 15000 },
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
  }
}
```

- **adapter 归一化**：`normalize()` 把显式 `sqlite`（不区分大小写）保留为 `sqlite`，其余任何值（含缺失、未知值）一律归为 `mariadb`。
- **未配置 MariaDB**：`host` / `user` / `database` 任一缺失时，`MariaDbStore` 抛出 `memory-kit: MariaDB 尚未配置（缺少 mariadb.host / user / database）。` 并附 `MARIADB_INSTALL_HINT`（提示加载技能 `dsh-memory-kit-mariadb-install`、运行脚本，或从左侧「记忆系统管理」工作台建库建账号；旧 SQLite 用 `dsh-memory-kit-migrate`）。
- **环境变量覆盖**：`DSH_MEMORY_KIT_HOME`、`DSH_MEMORY_KIT_ADAPTER`、`DSH_MEMORY_KIT_SQLITE_PATH`、`DSH_MEMORY_KIT_PROJECT`；密钥默认 `MEMORY_KIT_MARIADB_PASSWORD`（`passwordEnv`）、`MEMORY_KIT_MARIADB_ADMIN_PASSWORD`（`adminPasswordEnv`）、`MEMORY_KIT_EMBEDDING_KEY`（`apiKeyEnv`）。工作台管理员用户名可用 `MEMORY_KIT_MARIADB_ADMIN_USER` 覆盖 `adminUser`。
- **env 优先于 file**：`resolveSecret({ envName, file, fileKey })` 先查环境变量，再读文件；文件可为单行明文，或 `KEY=value` / `KEY: value` 行（键名为对应的 env 名称）。错误信息只提变量/文件位置，不回显值。
- **受管配置**：安装脚本与工作台写出的配置把 `passwordEnv` / `adminPasswordEnv` 置空，只保留 `passwordFile` / `adminPasswordFile`，避免进程里遗留的同名环境变量盖过受限文件。安装脚本写 `adminUser: "dsh_mem_admin"`。
- 配置写使用临时文件 + rename（0600）；`sqlite.path` 相对记忆 home 解析为绝对路径；`configSignature` 包含 adapter、project、sqlite、mariadb 连接字段（不含 admin 字段）、embedding 与检索/保鲜/图谱参数，签名变化后下一次调用自动重建 runtime。

## 数据模型与治理

`memory_entries` 字段：

| 字段 | SQLite（旧数据源） | MariaDB | 说明 |
|---|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | BIGINT UNSIGNED AUTO_INCREMENT PK | 迁移保留 id |
| `project` | TEXT | VARCHAR(64) | 项目键，默认取配置 `project` |
| `kind` | TEXT | VARCHAR(24) | `state/decision/lesson/goal/journal/note/fact`；工具写入时校验枚举 |
| `title` | TEXT NOT NULL | VARCHAR(200) NOT NULL | 工具校验 1–200 字符（trim 后） |
| `body` | TEXT NOT NULL | MEDIUMTEXT NOT NULL | 必填，trim 后非空 |
| `tags` | TEXT | VARCHAR(255) | 逗号分隔字符串；`memory_seal` 可追加 `sealed:<reason>` |
| `status` | TEXT | VARCHAR(16) | `active`（默认）/`superseded`/`archived` |
| `superseded_by` | INTEGER | BIGINT UNSIGNED | 指向取代它的新条目 id |
| `verified_at` | TEXT ISO | DATETIME(3) | 每次写入/合并设为当前时间；`memory_verify` 可单独刷新 |
| `session_tag` | TEXT | VARCHAR(16) | 预留的会话标签，写入与迁移时保留；工具当前不自动填写 |
| `embedding` | TEXT JSON（可空） | `VECTOR(dim)`，仅启用/复制向量时创建 | SQLite 无列变更；MariaDB 按需 `ALTER TABLE ADD COLUMN` |
| `created_at` / `updated_at` | TEXT ISO | DATETIME(3) | UTC 毫秒精度；更新条目保留 `created_at`；迁移/冲突 update 也写 `created_at` |

元数据表 `memory_kit_meta(k,v)` 保存 `embedding_model`、`embedding_dim`，以及迁移的 `migration_source/status/started_at/updated_at/completed_at/progress/total/inserted/updated/identical/conflicts/conflict_policy`。

`contentHash` 对规范化后的 12 个文本/时间字段（不含 `embedding`）做 SHA-256，用于迁移/导入幂等和冲突判断；这意味着仅向量缺失不会被视为内容冲突，向量是否复制由 `vectorMode` 与 `vectorOk`/`targetVectorCount` 单独校验。

## 检索行为

- 候选只包含 `status = 'active'` 的记录，并应用 project（除 `allProjects:true`）与 kind 过滤；`memory_get` 与图谱可访问归档/被取代条目。
- **字面通道**：`queryTokens(query)` 将整句、按空白/标点分出的词、CJK 连续串的相邻 bigram（最多 24 项）用于 SQL `LIKE` 候选（每后端上限 800 行）；`literalScore` 对标题/正文/标签命中加权（整句命中加分更高），按分数与更新时间排序。
- **向量通道**（仅 `embedding.endpoint` 与 `model` 同时配置）：先检查已存元数据模型/维度是否与配置兼容；再为 query 计算 embedding；对所有 active、带向量、符合 project/kind 的条目在进程内计算余弦距离（跳过异常维度）。保留 `dist <= maxDistance`（默认 0.92）且 `dist <= 最佳 + relativeMargin`（默认 0.18）的条目，按 `dist + min(ageDays × decayPerDay, decayCap)` 排序取 `limit`。注意这是**距离门槛**，不是相似度门槛。
- **合并**：语义结果在前，再用字面结果补齐未出现的 id；返回 `semanticCount`、`literalCount`、`dropped`、`warning` 与 `mode`。
- **模式**：`semantic+literal`（至少一条语义命中）/ `literal-fallback`（已配置向量但兼容性检查失败、embedding 请求报错等，仅字面命中并带 warning）/ `text-only`（未配置 embedding）。
- **去重提交**：`commit` 计算向量后，在同 project、同 kind、active 且已有向量的条目中找 `dist <= dedupeDistance`（默认 0.15）的最近项；命中则更新该条目并返回 `merged:true`，否则按普通写入。没有可用向量时返回 `merged:false, dedupeSkipped:true`。
- **保鲜**：`VOLATILE_KINDS = state/fact/note` 默认 30 天，其余 365 天；`memory_stale` 基于 `verified_at || updated_at`。工具文本输出用默认阈值标注 `STALE`（配置可调时不改写该标注阈值；以服务侧判断为准的版本留待后续改进）。

## SQLite 兼容路径（旧数据源，仅迁移兼容）

SQLite 不再是默认后端，但 `SqliteStore` 为实现旧数据读取与迁移保留：每个 runtime 只打开一个 `DatabaseSync` 连接。写操作（`writeEntry`、`seal`、`verify`、`updateEmbedding`、`setMeta`、`importEntries`）进入 `_exclusive` 异步队列，再经 `_retryAsync` 包裹同步事务函数 `_txSync`；`_txSync` 内是同步的 `BEGIN IMMEDIATE` / 操作 / `COMMIT`，出错则 `ROLLBACK`。`isBusyError` 识别 `SQLITE_BUSY`、`SQLITE_LOCKED` 与 database is locked/busy 文本；退避间隔 `min(400, 20×2^attempt)+随机抖动`，总预算 `retryBudgetMs`（默认 15000，最小 1000）。初始化设置 `PRAGMA journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout`。只读源不建表/不改 PRAGMA 写设置，只检查 `memory_entries` 是否存在。该路径由 `core`、`sqlite-concurrency` 测试覆盖。

## MariaDB 细节

- `probe()` 只读检查：`VERSION()`、`@@character_set_database`、`@@collation_database`、`information_schema.TABLES`、`COUNT(*)`、`SHOW COLUMNS`（含 `embedding` 列必须是 `vector(<n>)`）；要求数据库字符集以 `utf8mb4` 开头。`init()` 在缺表时创建 `memory_entries`（可选带 `VECTOR(dim)`）与 `memory_kit_meta`；`ensureEmbeddingSupport(dim)` 在 MariaDB ≥ 11.8 且表无向量列时执行 `ALTER TABLE ... ADD COLUMN embedding VECTOR(dim) NULL`，已有不同维度列直接报错。
- 版本判断 `versionAtLeast(version, 11, 8)`；`supportsVector` 只代表支持 `VECTOR` 类型，不强制纯文本表使用。安装脚本固定安装 MariaDB 11.8.8；已有实例低于 11.8 时可纯文本使用。
- 所有读写经 `_ensurePool()`（连接上限 4、utf8mb4、`timezone:'Z'`、`supportBigNumbers`、keepalive）；每次查询带 `timeout`（默认 20s，`mariadb.queryTimeoutMs`），不把 `queryTimeout` 放进连接配置（mysql2 不支持）。
- `_selectColumns()` 根据是否已有向量列拼接 `VEC_ToText(embedding) AS embedding` 或 `NULL AS embedding`；`_row()` 将 `Date` 转 ISO、解析向量文本；`_embeddingClause()` 仅在“有向量列且条目带数组向量”时生成 `VEC_FromText(?)`，否则 `NULL`。
- `importEntries` 在单事务内逐条按 id 查重：不存在则带显式 id 插入（保留完整字段），内容哈希相同则计 `identical`，不同则按 `error` 抛错回滚、`update` 覆盖（包含 `created_at`）、`skip` 记冲突；迁移外层按 `batchSize` 分多次事务调用。

## 工作台实现（lib/mariadb-admin.js）

两种权限级别：**admin 连接**（`mariadb.adminUser` + `adminPasswordEnv` / `adminPasswordFile`）用于列账号、建库、建账号与授权、查服务器版本与数据库列表；**app 连接**（套件自己的 `mariadb.user` + `passwordEnv` / `passwordFile`）在管理员凭据不可用时用于只读总览。

- `adminCredentials(config)`：用户名取 `MEMORY_KIT_MARIADB_ADMIN_USER` 或 `config.mariadb.adminUser` 或 `root`；密码经 `resolveSecret` 从 `adminPasswordEnv` / `adminPasswordFile` 读取，允许缺失（返回空串）。
- `openAdmin(config)`：`host` 为空时抛出带安装提示的错误；登录被拒（`ER_ACCESS_DENIED_ERROR`）或连接被拒（`ECONNREFUSED`）时给出中文提示；缺少 `mysql2` 时提示在插件目录 `npm install`。
- `serverOverview(config)`（只读）：
  - 返回 `{ reachable, configured, version, mode: 'admin' | 'app', isAdmin, adminError, host, port, databases: [{ name, charset, collation, tables, sizeMb, system, current, utf8mb4, memoryEntries, activeEntries }], users: [{ user, host, system }], usersNote }`；不可达时返回 `{ reachable:false, configured, error, adminError?, hint }`，`hint` 为安装提示。
  - 先尝试管理员连接；失败则降级为 app 连接（`mode:'app'`，`isAdmin:false`，`users:[]`，`usersNote` 说明需要管理员账号），只用套件自身账号可见的数据库。
  - `isAdmin` 由 `SHOW GRANTS` 中是否包含 `ALL PRIVILEGES ON *.*` 或 `GRANT OPTION` 判断（仅 admin 模式查询）。
  - 数据库列表来自 `information_schema.SCHEMATA`，附 `information_schema.TABLES` 统计的表数与 `(DATA_LENGTH + INDEX_LENGTH)` 的 MB；对非系统库尝试查询 `` `<库>`.memory_entries `` 的 `COUNT(*)` 与 `SUM(status='active')`（无表或无权限时为 `null`）；系统库标记 `system:true`。`users` 来自 `mysql.user`，`root` / `mariadb.sys` / `mysql` / `PUBLIC` / `healthcheck` 标记为 `system:true`。**从不返回密码字段。**
- `createDatabase(config, { name, collation = 'utf8mb4_general_ci', initSchema = true })`：库名正则 `^[A-Za-z0-9_]{1,64}$`，拒绝系统库（`mysql`、`information_schema`、`performance_schema`、`sys`）；排序规则白名单 `utf8mb4_general_ci` / `utf8mb4_unicode_ci` / `utf8mb4_bin`（未知值回落默认）；库已存在时返回 `{ ok:true, created:false, ... }` 且不改动；创建后 `initSchema` 为真时建 `memory_entries`（索引 `idx_project_kind`、`idx_updated`、`idx_status_updated`、`idx_kind_updated`）与 `memory_kit_meta`。**新建成功后自动授权给当前记忆账号**：对 `mariadb.user` 在 `mysql.user` 中已存在的每个 host 执行 `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP ON \`<库>\`.*`（不新建账号；`mariadb.user` 等于管理员账号时跳过），返回值新增 `grantedTo: ["<user>@<host>", ...]` 与可能的 `grantWarning`（授权失败不掩盖建库成功，只写进 message）；已存在的库不补授权。
- `createAccount(config, home, { user, host = '', database, mode = 'readwrite', password = '', switchKit = false })`：账号名 `^[A-Za-z0-9_]{1,48}$`；`host` 显式传入时允许 `localhost`、`127.0.0.1`、`%` 或普通主机名（`^[A-Za-z0-9_.:%-]{1,191}$`）。**`host` 缺省自动探测（`detectAccountHost`）**：本机实例（`config.mariadb.host` 为 `localhost` / `127.0.0.1` / `::1`）→ `localhost`（仍查 `@@skip_name_resolve`，为 1 时拒绝并提示显式改用 `127.0.0.1`，不做任何改动）；远程实例 → 用管理连接执行 `SELECT USER()`，取 `@` 后的本机来源地址（例如 `192.168.1.10`，须通过主机名正则，**绝不用 `%`**）；取不到则报错要求在请求里显式指定 `host`。数据库必须已存在；权限模式 `readwrite`（`SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP`）/ `readonly`（`SELECT`）/ `all`（`ALL PRIVILEGES`）；自定义密码 10–128 字符，留空自动生成 32 位字母+数字随机密码（`randomAlnumPassword(32)`：只含大写字母、小写字母、数字，三类各至少一个，排除易混淆字符 `0/O/1/l/I`，不再是 base64url）；**每个账号只建一条 `'账号'@'<host>'` 记录**（自装实例 `skip_name_resolve=0`，TCP 连 `127.0.0.1` 时服务器会解析回 `localhost` 并匹配它）；检查 `mysql.user`，**该记录已存在即报错拒绝、不做任何改动**；新密码写入 `{memory home}/secrets/mariadb-<账号>.pw`（目录 0700、文件 0600，Windows 上 chmod 尽力而为）；`switchKit:true` 时 `saveConfig` 写 `adapter:'mariadb'`、`database`、`user`、`passwordFile`、`passwordEnv:''`；返回 `{ ok, user, accounts, database, mode, passwordFile, switched, password, passwordShownOnce:true, message }`，`password` 仅在此响应中出现一次。
- `createDatabaseWithAccount(config, home, { name, username = '', password = '', collation = 'utf8mb4_general_ci', initSchema = true, mode = 'readwrite' })`（一步式建库建账号）：库名校验同 `createDatabase`；账号名取 `username`（缺省为库名），自定义密码 10–128 字符，留空自动生成 20 位 `randomAlnumPassword(20)`；流程：建库（含可选记忆表；同名库已存在时只返回 `created:false` 与存在报告、`account:null`，不建账号不改动）→ 创建同名账号并**只对该库**授予 `mode`（默认 `readwrite`；host 探测同 `createAccount`）→ 密码写入 `{memory home}/secrets/mariadb-<账号>.pw` → `switchKit` 固定 `false`，**不切换记忆库**。返回 `{ ...created, created:true, switched:false, account:{ user, accounts, mode, passwordFile }, password, passwordFile, message }`（`password` 仅在这一次响应中显示）。**失败回滚**：账号步骤抛错（同名账号已存在、密码不合规、主机不可用等）时，用管理连接执行 `DROP DATABASE IF EXISTS` 删掉刚创建的空库，并报错说明「建立账号 … 失败（原因）；已回滚刚创建的空数据库 …」；若回滚本身失败，错误文本提示需管理员手工检查并删除该空库。`db-create` 路由默认 `initSchema = body.initSchema !== false`，`mode` 缺省 `readwrite`。
- `useDatabase(config, home, { database, user?, passwordFile? })`：先用管理员连接校验库存在，**再用切换后的记忆账号（`user` 或现有 `mariadb.user`，密码走 `passwordEnv`/`passwordFile`）实际连接目标库执行 `SELECT 1`**；连接被拒时抛出中文错误（无权访问时提示用该库创建账号并 `switchKit`，或先让管理员授权）并说明「现有配置未改动」——**不写配置**。两项校验都通过后才写配置 `adapter:'mariadb'`、`database`（可选更新 `user` / `passwordFile`），不更改密码；库不存在抛出 `数据库 <name> 不存在`。跨库防误切换的拦截在路由层（见「宿主工具与路由」的 `guardRebind`），`useDatabase` 本身不感知绑定状态。
- 工作台不提供删除数据库、删除账号或修改密码的动作，也不显示已有账号密码。

## 迁移实现流程

`runMigration(runtime, options)`：

1. 校验 `mariadb.host/user/database` 已在配置中设置（否则抛出配置提示，不连接）。解析 `sourcePath`（默认 `config.sqlite.path`，相对记忆 home），要求存在。
2. 用 `{...config, sqlite:{...config.sqlite, path: sourcePath}}` 构造只读 `SqliteStore`；读取全部源条目与 `embedding_model/dim` meta；检查源向量是否只有一种维度。
3. 目标 `probe()`；若已有表，读取现有条目 id/内容，按哈希计算 `wouldInsert/wouldUpdate/identical` 与冲突 id。按 `includeEmbeddings`、源是否有向量、目标是否已有向量列/维度、MariaDB 版本决定 `vectorMode`：`none` / `copy` / `skipped`（附中文/英文原因）。
4. `dryRun !== false` 时返回预检报告与中文 `lines`，期间不建表、不写元数据。
5. 正式：`conflictPolicy:"error"` 且存在冲突时在任何写入前抛错；否则 `target.init({ vectorDim: vectorMode==="copy" ? sourceDim : null })`；若向量不复制，写入行会剥离 `embedding`，避免目标已有不匹配 `VECTOR(d)` 列时 `VEC_FromText` 失败。
6. 写迁移元数据后分批调用 `target.importEntries(batch,{conflictPolicy})`，累计 inserted/updated/identical/conflicts；写进度。异常时把 `migration_status` 记 `failed` 再抛出。
7. 重新读取目标全部条目，按 id 与 `contentHash` 对比；被 skip 的冲突不重复计为 `mismatched`；统计 `matched/missing/mismatched` 与复制成功的源向量数。`vectorOk = vectorMode!=="copy" || targetVectorCount===sourceVectorCount`；`fullyTransferred = missing 空 && mismatched 空 && conflicts 空`；`ok = fullyTransferred && vectorOk`。
8. 写完成元数据；若复制了向量则写 `embedding_model/embedding_dim`。只有当 `switchAdapter && ok` 时 `saveConfig(home,{...config, adapter:"mariadb"})` 并 `switched:true`；否则填写 `switchSkippedReason`。
9. 返回 `{ ok, dryRun, report, lines }`；`finally` 关闭目标连接池和源连接（源文件保留）。

完整对话流程、冲突策略取舍、切换后验证、回滚与排障表见 [`skills/dsh-memory-kit-migrate/SKILL.md`](../skills/dsh-memory-kit-migrate/SKILL.md)。

## 安装脚本摘要（skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1）

- 参数：`-InstallDir`（默认 `%LOCALAPPDATA%\dsh-memory-kit\mariadb`）、`-DataDir`（默认 `%LOCALAPPDATA%\dsh-memory-kit\mariadb-data`）、`-Port`（默认 `3307`，1024–65535）、`-Database`（`dsh_memory`）、`-DbUser`（`dsh_memory`）、`-AdminUser`（`dsh_mem_admin`）、`-KitHome`（`%USERPROFILE%\.dsh\memory`）、`-NoAutostart`、`-Status`、`-Stop`、`-ArchivePath`。
- 下载源：优先 `https://mirrors.huaweicloud.com/mariadb/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`，回退 `https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`；固定校验大小 `96738552` 字节与 SHA-256 `20871a79964e1819ddaad9247b676b9d08c958c345e5e3d4748242b2b2965ff1`；缓存于 `%LOCALAPPDATA%\dsh-memory-kit\download-cache\`，不进仓库。
- 流程：解压 → `bin\mariadb-install-db.exe --datadir=<DataDir>`（Windows 不传 `--auth-root-authentication-method=normal`）→ 隐藏启动 `bin\mariadbd.exe`（`--bind-address=127.0.0.1`、`--port`、utf8mb4/utf8mb4_general_ci，pid 与 `mariadbd.err` 在 `DataDir`）→ 生成 `<InstallDir>\start-mariadb.ps1` → root 登录并经 stdin 喂 SQL 建库、建 `DbUser`/`AdminUser`（各一条 `@localhost`；实例默认 `skip_name_resolve=0`，`127.0.0.1` 的 TCP 连接也会匹配它）、首次安装给 root 设随机密码 → 写 `secrets\mariadb-{root,admin,app}.pw`（32 位 base64url，`icacls` 仅当前用户，不打印）→ 写 `config.json`（`adapter:"mariadb"`、`passwordEnv:""`+`passwordFile`、`adminUser:"dsh_mem_admin"`、`adminPasswordEnv:""`+`adminPasswordFile`；覆盖前备份 `config.json.bak-<时间>`；检测到旧 SQLite 配置只提示不迁移）→ 默认 `Register-ScheduledTask` 注册当前用户登录任务 `DSH-MemoryKit-MariaDB-<Port>`（失败打印 `NOT registered (...)` 并给出手动启动命令）→ 健康检查并打印摘要（不含密码）。脚本输出为 ASCII 英文。
- **已验证**：Windows x64 上官方 ZIP 的下载/校验/解压/初始化/启动/建库建账号/健康检查、迁移与工作台管理面测试。
- **未验证**：登录自启分支与真实用户整机安装流程（验证使用 `-NoAutostart`）；仅支持 Windows x64，Linux 不在本次范围。

## 宿主工具与路由

- `apply(ctx, rawConfig = {})`：创建 `createRuntime({ explicitHome: rawConfig.home })`；`ctx.effect` 内注册 15 个工具与 3 条路由并返回释放函数（逆序调用 disposer + 关闭 runtime）。插件 `apply` 末尾只调用 `loadConfig` 记录日志，**不在激活时连接数据库**（`loadConfig` 首次会创建默认配置目录/文件）。
- 工具定义为裸对象 `{ name, description, parameters, output, execute }`，`parameters` 是对象层 `required` 数组的 JSON Schema，不使用 property 级 `required`；输出 `textOutput = { schema:{type:"string"}, render:[text] }`。工具不 import `@deepseek-ai/*`。
- **Graph 路由**（`GET /dsh-memory-kit/graph`）：使用 `runtime.get()` 读取当前配置签名对应的 service，按配置签名 + graph 配置缓存；`graphPending` 合并并发构建；响应附 `ok, generatedAt, backend, vectorEnabled, embeddingModel` 与 `nodes/edges/projects/kinds/stats`。非 GET 返回 405 并带 `Allow: GET`；异常返回 503 `{ok:false,error}`。
- **Entry 路由**（`GET /dsh-memory-kit/entry?id=<正整数>`）：校验正整数 id；错误 400，找不到 404，异常 503；成功时 `tags` 归一化为小写数组、`embedding: undefined`（JSON 不输出）；非 GET 405。
- **Workbench 路由**（`/dsh-memory-kit/workbench`，`auth: 'required'`）：
  - `GET` 返回 `{ ok: true, generatedAt, kit: { adapter, home, configFile, project, host, port, user, database, adminUser, embedding: { enabled, endpoint, model } }, memory: { ok:true, backend, project, counts:{ total, active, superseded, archived }, embeddedRows, embedding, store, recent:[最多 10 条：{ id, kind, status, project, title, updated_at, hasEmbedding }] } 或 { ok:false, error, hint }, server: <serverOverview 结果> }`。`memory` 读取失败（如 MariaDB 未配置）不影响整个 GET，只把 `memory` 标为 `ok:false` 并附 `MARIADB_INSTALL_HINT`；`server` 结构见上。整体异常返回 503。
  - `POST` 读取 JSON 请求体（上限 64 KiB），按 `action` 分派：`db-create`（`name`、`collation`、`initSchema` 默认 true）——若 `username` 非空或 `password` 非空，走 `createDatabaseWithAccount`（`username` 缺省为库名、`mode`、`password` 可空自动生成 20 位、永远不切换）；否则走旧 `createDatabase`（只建库并把读写权限授予当前记忆账号的各主机记录，返回 `grantedTo`）；`user-create`（`user`、`host?` 缺省自动探测、`database`、`mode`、`password` 可空、`switchKit`）→ `createAccount`；`kit-use`（`database`、`user?`、`passwordFile?`）→ `useDatabase`；`project-save` → 项目主数据 upsert。成功 200 返回动作结果（`user-create` 含一次性 `password` 与 `passwordFile`；带账号的 `db-create` 含 `password`、`passwordFile`、`account`、`switched:false`），校验或执行失败返回 400 `{ ok:false, error }`；未知 action 报 `unknown action: ...`。
  - **防误切换守卫（`guardRebind`）**：`kit-use` 与 `switchKit:true` 的 `user-create` 提交前先跑守卫——取当前 `config.mariadb.database`；若当前库非空、目标库非空且二者不同，则用 `runtime.get()` 判断记忆系统是否在线（抛错即视为不可用）；**在线可用且请求体未显式带 `confirm:true`** 时抛错，路由返回 400，错误文本以「已绑定记忆库 <当前库>：为避免误操作，工作台不会把记忆库切换到 <目标库>。现有配置与数据未改动；如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database（或明确传 confirm:true）。」开头，**配置与数据均不改动**。目标库与当前库相同（如 `user-create` 同库换账号）直接放行；当前库为空或记忆系统不可用（绑定缺失 / 故障恢复）也放行。显式 `confirm:true` 是有意的程序化更换出口。`db-create` 不经过该守卫——它从不切换。
  - 非 GET/POST 返回 405 并带 `Allow: GET, POST`。
- `memory_export/import` 的相对路径相对当前记忆 home 解析（不是 cwd）；其它路径参数同理由工具文档说明。

## 前端与派塔台视觉

- 模块 id 为 `dsh-memory-kit`；`inject: ["slots"]`；共注册 4 个 slot：
  - `conversation.session.header.utilities`：id `memory-graph`，`order: -3`，顶栏「记忆图谱」按钮。
  - `shell.overlay`：id `memory-graph.overlay`，全屏 3D 图谱浮层。
  - `sidebar.panellist`：id `memory-kit-workbench`，`order: 70`，`label: "记忆系统管理"`，图标为数据库 + 对勾（`MemoryWorkbenchIcon`）。
  - `main`：key `memory-kit-workbench`，`order: 70`，面板组件 `WorkbenchPanel`。
- `package.json` 的 `dsh.client.inject` 新增 `@deepseek-ai/dsh-client-ui-sidebar`（原有 `@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-ui-layout`）。
- 调色板集中在 `PI`/`TOKEN`：action/focus 暖橙 `#d99a6c`、hover `#e7ae84`、柔背景 `rgba(217,154,108,.14)`、描边 `rgba(217,154,108,.45)`；状态灯薄荷 `#7ee0c6`；表面 `#151b23`、底层 `#0d1219`、正文 `#e2e8f0`、次要 `#94a3b8`、弱化 `#64748b`、石板色边框。kind 与边颜色使用同一暖橙/薄荷/珊瑚/麦金/藕紫/钢蓝/浅桃体系。
- 顶栏按钮 hover 用暖橙描边与浅橙文字；标题带暖橙图标、暖橙描边 `3D` 徽标与薄荷点后端状态 chip（根据 graph payload 的 `backend`/`vectorEnabled` 显示 `MariaDB · 语义检索`、`SQLite · 文本检索` 等）。
- `NATIVE_SELECT_STYLE` 与 `NATIVE_OPTION_STYLE` 同时设置 `background`/`backgroundColor`/`color`（select 还带 `colorScheme:"dark"`），避免 Windows 原生下拉白底白字；图谱工具栏与工作台建库/建账号表单的 select/option 均显式着色。
- `GraphCanvas3D`：黄金角球面初值 + 3D 斥力/弹簧/向心布局 `layoutGraph3D`（迭代次数按节点数 90/130/190）；透视投影（默认相机距离 3.2，焦距 `min(w,h)*1.25*zoom`），按 z 由远到近绘制；DPR 上限 2.5；左键旋转、右键或 Shift 平移、non-passive wheel 以光标为锚缩放（0.45–3.6）、双击/按钮复位；静止只画节点和很淡的连线，悬停/选中时高亮焦点（暖橙圈）、邻居（淡白圈）与相连边，仅绘制焦点、邻居与已选项标签（截断 22 字）；点选后右侧详情通过 `/dsh-memory-kit/entry` 异步加载，支持点击相邻条目继续跳转、取代提示、“已被取代”红色提示（`#e07a7a`）；错误状态可重试；过滤后若选中项被隐藏则自动退出聚焦；Esc/遮罩/关闭按钮可关闭。
- **WorkbenchPanel（记忆系统管理）**：`fetch('/dsh-memory-kit/workbench', { credentials:'same-origin' })` 加载状态；顶部标题、状态 chips（`● 记忆系统在线` / `● 记忆系统在线 · SQLite 旧数据源` / `● 记忆系统未就绪`，`● MariaDB <版本>` / `● MariaDB 未连接`）与「刷新状态」；通知条为 sticky 吸顶（`position:sticky; top:0`，滚动时始终可见；`user-create` 或带账号的 `db-create` 成功时显示一次性密码 + 「复制密码」按钮 + 密码文件路径）；四张概览卡（后端实例、记忆条目、向量记忆、当前记忆库）；`记忆系统` 卡（最近 10 条记忆表：`#`/标题/类型/状态/更新时间；非 mariadb 时黄色旧 SQLite 迁移兼容提示；「打开 3D 记忆图谱」按钮 `openStore.set(true)`）；未就绪时显示「还没有可用的记忆系统」安装引导卡（三步：加载安装技能、已有实例在工作台建库建账号后设为记忆库、旧 SQLite 用迁移技能）与错误信息；`MariaDB 实例与数据库` 卡（连接信息、非 admin 只读提示、业务数据库表：名称/字符集与排序规则/规模/记忆条目/操作列——未在线绑定为「设为记忆库」，当前库行尾「使用中」，`hasBoundLibrary`（`kit.database` 非空且 `mem.ok`）时所有「设为记忆库」按钮隐藏、其它库该列为空；表下在 `hasBoundLibrary` 时显示说明「当前已绑定记忆库 X：「设为记忆库」切换入口已隐藏，避免误操作改动记忆库。如确需更换，请先备份数据，再手工修改 config.json 的 mariadb.database。」；建库表单：数据库名 / 用户名（与数据库名相同，只读自动填写）/ 密码（自动生成 20 位大小写字母+数字，可改，10–128 位；输入框旁「复制密码」「重新生成」按钮）/ 字符集·排序规则 /「同时建立记忆表」/「建立数据库」，提交 `{ action:'db-create', name, username, password, collation, initSchema }`）；`数据库账号` 卡（仅 `isAdmin` 时渲染：业务账号表（同一账号一行并列出所有主机）、创建账号授权表单：账号名/授权数据库/权限/密码留空自动生成 32 位字母+数字/勾选「创建后让记忆系统使用这个账号与数据库」（`hasBoundLibrary` 时隐藏，提交 `switchKit` 强制 `false`）/「创建账号并授权」）；底部说明工作台不删除数据库、不显示已有账号密码。表单提交统一走 `POST` JSON `{ action, ...payload }`，成功后重新 `GET` 刷新状态。`hasBoundLibrary` 为假（绑定缺失或记忆系统未就绪/当前库连不上）时，切换按钮与勾选框照常显示，保留首次绑定与故障恢复。
- 当前**没有在真实生产 DSH profile / 真实页面中打开目视验证**；自动化检查覆盖模块加载器 id、四个 slot 注册参数（含 `sidebar.panellist` / `main` 的 id/key/label 与图标返回）、顶栏按钮与工作台面板初始渲染返回、主题令牌与原生下拉显式深色设置，并保留现有 3D 交互代码结构。接口层由 `tests/workbench-mariadb.test.mjs` 在真实 MariaDB 上覆盖。

## 安全与隐私

- 配置中的 `passwordEnv`/`passwordFile`/`adminPasswordEnv`/`adminPasswordFile`/`apiKeyEnv`/`apiKeyFile` 只引用名字/路径；`resolveSecret` 的错误信息只提变量/文件位置，不回显值；embedding 错误只含 HTTP 状态与服务端简短 message（若上游在 message 中回显凭据由其负责）。
- 工具参数不含密码；`memory_migrate` 不接收凭据，`memory_export` 不写凭据。
- 工作台路由 `auth: 'required'`（需要 DSH 登录态）；`POST` 请求体上限 64 KiB；没有删除数据库/账号或改密码的动作；新账号密码只在创建响应中出现一次（`passwordShownOnce:true`），并写入 `{memory home}/secrets/mariadb-<账号>.pw`（0600，Windows 上尽力而为）；`config.json` 只存路径。已有账号密码从不返回、不记录、不显示；已存在账号拒绝覆盖。在线绑定可用记忆库时，`kit-use` 与 `switchKit:true` 的 `user-create` 未显式带 `confirm:true` 且要换到不同库时返回 400、配置不变；一步式建库建账号失败时只 DROP 刚建的空库（不触碰其它库）。
- 数据库名/账号名/主机名均按白名单正则校验；系统库拒绝作为记忆库并在列表中标记；SQL 标识符在通过正则校验后才反引号拼接，值通过 `?` 参数占位；`GRANT` 权限语句来自固定的 `PRIVILEGE_MODES` 映射而非用户输入。
- 工作台管理员凭据不可用时降级为 app 只读视图：只显示套件账号可见的数据库，`users` 为空并给出 `usersNote`，不渲染建库/建账号表单。
- SQL 值通过参数占位（`?`），`LIKE` 模式由 `escapeLike` 转义 `! % _` 并使用 `ESCAPE '!'`；`VECTOR` 维度来自正整数校验/config 与向量长度整数校验，不拼接任意字符串；迁移 `ALTER TABLE ... VECTOR(${n})` 的 n 已校验为正整数。
- 字面检索/Graph 数据均在当前记忆库范围内；`entry` 路由不下发向量；图谱只读；Graph 路由无写入方法（非 GET 405）。
- 配置写使用临时文件 + rename（0600）；JSONL 导出 0600；安装脚本生成的密码文件用 `icacls` 去掉继承、仅授予当前用户（尽力而为）；密钥文件权限其余由用户自行设置。密码不出现在脚本命令行与输出（安装脚本经临时选项文件 / stdin 喂 SQL）。

## 配置键参考（完整默认值）

见 [README.md](../README.md#配置) 的 JSON 示例。关键调优：

- `adapter`：默认 `mariadb`；显式 `sqlite` 保留为旧数据兼容，其余值归一到 `mariadb`。
- `topK`（默认 8，1–30）：`memory_search` 默认返回上限。
- `maxDistance`（0.92）、`relativeMargin`（0.18）：语义候选绝对门槛与相对最佳门槛。
- `decayPerDay`（0.003）、`decayCap`（0.30）：排序年龄惩罚。
- `staleDaysVolatile`（30）、`staleDaysStable`（365）：保鲜期。
- `dedupeDistance`（0.15）：`memory_commit` 合并阈值。
- `graph.similarityThreshold`（0.32）、`similarityCap`（0.6）、`similarNeighbors`（4）、`cacheMs`（5000）。
- `sqlite.busyTimeoutMs`（5000，≥500）、`retryBudgetMs`（15000，≥1000）：旧数据源兼容路径。
- `mariadb.connectTimeoutMs`（10000）、`queryTimeoutMs`（20000）；`adminUser`（默认 `root`，安装脚本写 `dsh_mem_admin`）、`adminPasswordEnv`（默认 `MEMORY_KIT_MARIADB_ADMIN_PASSWORD`）、`adminPasswordFile`（默认空）。
- `embedding.timeoutMs`（20000）、`dimensions`（默认 null；设正整数则校验响应维度）。

## 验证与测试覆盖

- 测试文件共 6 个、**18 项**：
  - `tests/core.test.mjs`（5）：旧 SQLite 兼容路径（显式 `adapter: "sqlite"`）的文本模式全流程、保鲜/STALE、图谱模型、JSONL 往返、错误输入。
  - `tests/embedding.test.mjs`（1）：语义召回、去重合并、图谱 near 边、503 降级、写入降级、恢复后补算与 backfill。
  - `tests/sqlite-concurrency.test.mjs`（3）：旧 SQLite 兼容路径的 100 并发混合操作、双进程争写、持锁重试。
  - `tests/ui-config.test.mjs`（4）：默认 MariaDB 后端 / SQLite 仅旧数据兼容、密钥不回显；15 工具 schema、路由与在旧 SQLite 配置上验证工具可用、释放清理；client 模块注册四个 slot（`sidebar.panellist` id `memory-kit-workbench` / label「记忆系统管理」、`main` key 同名）与主题/原生下拉检查；默认 MariaDB 未配置时工具提示安装技能且工作台报告未就绪。
  - `tests/mariadb-migration.test.mjs`（3，真实 MariaDB）：纯文本迁移（dry-run 不写任何对象）、字段/时间戳/取代链/归档/session_tag 保留、幂等重跑、切换 adapter 后的检索/图谱、冲突 error/skip/update、向量跳过与 backfill、同维复制、不同维目标跳过向量仍迁文本。
  - `tests/workbench-mariadb.test.mjs`（2，真实 MariaDB）：① 总览（admin 模式、数据库/账号列表）、建库（含 `grantedTo` 含当前记忆账号、建完即可 `kit-use`）、建账号授权 + 受限密码文件（内容与响应一致、`config.json` 不含明文密码）+ 切换、重复账号拒绝、跨库访问被拒、只读账号不可写、`kit-use`（不存在库拒绝、已存在库接受、无权限的库被拒且配置不变）、无管理员凭据时降级 app 只读视图（`users` 为空、只列 app 账号可见的数据库）。② 路由级：通过插件注册的 `GET`/`POST /dsh-memory-kit/workbench`（`auth:'required'`）把一份「库还不存在」的配置从 `memory.ok:false` 走到「建库 →（自动授权）`kit-use` 即在线 → 建账号并授权且 `switchKit:true` → `GET` 报 `memory.ok:true`、后端 mariadb、当前记忆库/账号更新、数据库列表 `current:true`」，并验证非法库名与未知 action 返回 400；新增断言：**一步式建库建账号**（`db-create` 带 `username`=库名与 `password` → 返回 `switched:false`、一次性 `password`、`account.accounts` 为 `<库名>@localhost`、密码文件内容一致、`config` 未被改动、新账号可连库读到 `memory_entries`）与**已绑定后跨库被拒**（`kit-use` 到另一库、`user-create` + `switchKit:true` 到另一库均返回 400 且错误匹配 `已绑定记忆库`，`GET` 确认 `kit.database` 不变）。
  - `tests/memory-hygiene.test.mjs`（7）：编辑不刷新 `verified_at`、`memory_recent` 默认只返 active、`health()` 只读体检、写入元数据 tags（source/scope/expires/dependsOn）、`expires` 过期算 STALE 且 `hideStale` 过滤、封存依赖级联 `stale_by` 与 verify 清除、`feedback` 计数与非法 outcome 拒绝。
- **实测（0.3.0）**：默认（不带 MariaDB 环境变量）`npm test` 为 **20 pass / 5 skip / 25 total**（`tests 25 / pass 20 / fail 0 / skipped 5`；跳过的 5 项为 MariaDB 相关测试）；测试文件 7 个。
- 辅助：`tests/helpers/mock-embed.mjs`（本地 deterministic 4 维 OpenAI 兼容服务）、`contend.mjs`（多进程并发 writer）、`hold-lock.mjs`（持写锁子进程）、`demo/seed.mjs`（离线演示）。
- 不要求外网；embedding 测试只访问 `127.0.0.1` 随机端口；MariaDB 测试只在显式提供的测试实例上运行：`mariadb-migration` 会 DROP 目标库中的 `memory_entries` 与 `memory_kit_meta`，`workbench-mariadb` 会建删 `mk_wb_test_db`、`mk_wb_route_db` 与 `mk_wb_user`、`mk_wb_ro`、`mk_wb_route_user` 以及一步式建库建出的同名账号 `mk_wb_test_db`，管理员为临时实例里无密码的 `root`（环境变量 `MEMORY_KIT_TEST_MARIADB_HOST/PORT/USER/DATABASE` 与 `MEMORY_KIT_MARIADB_PASSWORD`；管理员密码可用 `MEMORY_KIT_MARIADB_ADMIN_PASSWORD` 提供）。绝不能指向生产库。
- 打包只含运行所需文件，不含 `node_modules`、`tests`、`secrets`；具体打包文件数与大小以最终 `npm pack --dry-run` 核对为准，不在文档中写死。

## 已知限制与后续方向

- 当前语义检索是进程内余弦，未使用 ANN/数据库端 KNN 索引；字面候选两后端各限 800 行。适合个人/小团队规模。
- 无 PostgreSQL/pgvector、sqlite-vec、FTS5、Mroonga 等可选增强；这些不属当前必需能力。
- 不做双写/实时同步；切换后旧 SQLite 只作为保留的备份/回滚点，不包含切换后的新写入。
- 换不同维度模型需要新库/新表；已有 `VECTOR` 列维度不匹配不会自动改列。
- MariaDB `VECTOR` 需要 11.8 LTS+；纯文本模式在更低版本既有实例亦可，但安装脚本固定安装 11.8.8（且仅 Windows x64，Linux 不在本次范围）。中文检索不依赖 ngram。
- 登录自启分支（`Register-ScheduledTask`）与真实用户整机安装未实测；交付验证使用 `-NoAutostart`。
- 工作台已在真实 DSH 页面实机验收（隔离 profile 的「建库 → 设为记忆库 → 在线」；真实 profile 中已绑定记忆库后隐藏「设为记忆库」与「创建后切换」勾选、一步式建库表单显示只读用户名与带「复制密码」的随机密码、一次性密码通知条吸顶），另有静态/桩测试与真实 MariaDB 接口测试。3D 图谱的视觉与交互以宿主版本为准。
- 技能文件随包分发在 `skills/`，插件安装时不会自动复制到 `~/.dsh/skills`（需用户/宿主运行 `skills/install-skills.ps1` 或手工复制；脚本已存在同名目录先备份为 `<名字>.bak-<时间戳>`）；模板/演示数据不会自动写入用户真实记忆或技能目录；`demo/seed.mjs` 固定用旧 SQLite 做离线演示并拒绝写入默认真实记忆 home。
- 本套件不自行安装，也不主动写任何 DSH profile；安装到真实环境前请按 README 的共存说明先在隔离 profile 试点。
