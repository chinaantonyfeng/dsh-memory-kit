---
name: dsh-memory-kit-migrate
description: "Use when 用户原来用 SQLite 保存 dsh-memory-kit 记忆，现在要导入 MariaDB 11.8.8 实例：识别旧数据、备份、memory_migrate 默认 dry-run 预检、正式迁移、冲突处理、向量复制或回填、校验通过后切换 adapter、切换后验证、回滚与排障。"
version: 0.2.1
---

# dsh-memory-kit · 旧 SQLite 记忆 → MariaDB 11.8.8 迁移技能

你是 DeepSeek Harness（DSH）里的 agent。新用户的记忆系统直接装 MariaDB 11.8.8；**只有原本用 SQLite 存数据的用户**才走本技能：把旧的记忆完整搬进 MariaDB 11.8.8 实例，校验通过后把后端切过去，旧 SQLite 文件只读保留。

## 前提（先核对）

1. 目标 MariaDB 11.8.8 实例已就绪：新装的按 `dsh-memory-kit-mariadb-install` 完成；或已有实例时配好 `config.json` 的 `mariadb.host/port/user/database/passwordEnv|passwordFile`，库存在、`utf8mb4`、账号有建表/读写权限。可让用户在左侧「记忆系统管理」工作台确认「● MariaDB …」在线、数据库列表与当前记忆库。
2. 源 SQLite 文件来自**本套件自己的**记忆数据（`config.json` 的 `sqlite.path`，默认 `~/.dsh/memory/memory.sqlite`，或用户用 `DSH_MEMORY_KIT_SQLITE_PATH` 指定的文件）。**不要去迁其它插件（如旧 memory-db）的生产库**，除非用户另行明确要求并备份。
3. 凭据只从环境变量或受限文件解析：**不要**向用户索要密码、不要把密码写进工具参数/聊天/台账/仓库。

## 步骤

### 1. 摸清现状（只读）

- `memory_status`：看当前后端与条数（若工具报「MariaDB 尚未配置」，说明用户刚装完插件/实例配置未完成，先回安装技能）。
- 读 `config.json` 路径（`memory_status` 会打印）：确认 `sqlite.path` 是否存在该文件；`adapter` 目前是 `sqlite` 还是已被安装脚本设成 `mariadb`（**两种情况都能迁**：迁移工具按 `sourcePath` 或 `config.sqlite.path` 只读打开源文件，不依赖当前 adapter）。
- 需要显式指定旧文件时传 `sourcePath`（相对记忆 home 或绝对路径）。

### 2. 先备份

- `memory_export({ outputPath: "backup/pre-migrate-<日期>.jsonl" })`：导出全部条目（含 superseded/archived）到记忆 home 下的 `backup/`，不含凭据。它读写当前 adapter 指向的后端：如果当前是 SQLite，就是导出旧数据；如果已被安装脚本切到 mariadb（新库为空），则改为直接复制一份 `memory.sqlite` 文件作备份，或先把 `adapter` 设回 `sqlite` 再导出。
- 提醒用户：迁移全程不会删除源 SQLite。

### 3. 预检：`memory_migrate({})`（默认 `dryRun:true`）

- **不建表、不写入**任何东西；把报告转述给用户：
  - `sourceRows` 源条数、目标现有条数、`wouldInsert` / `wouldUpdate` / `identical` / `conflicts`（同 id 但内容哈希不同的 id 列表）；
  - `vectorMode`：`none`（源无向量或纯文本迁移）｜`copy`（同维复制到目标 `VECTOR(d)`）｜`skipped`（`includeEmbeddings:false`、维度不匹配、目标 MariaDB <11.8 或已有不同维向量列——**文本仍完整迁移**）；
  - 目标版本/字符集/排序规则/是否支持 VECTOR。

### 4. 定冲突策略（让用户拍板，不替他决定覆盖）

- 默认 `conflictPolicy:"skip"`：保留目标原样、继续迁其它条目，但报告 `ok:false`、`fullyTransferred:false`、`switchSkippedReason` 提示不能切换——**不会切 adapter**。
- `conflictPolicy:"update"`：用源覆盖同 id 冲突条目（仅当用户确认目标里这些 id 不重要/就是旧备份）。
- `conflictPolicy:"error"`：遇到任何冲突立即失败、不写任何数据（最保守）。

### 5. 正式迁移：`memory_migrate({ dryRun:false, switchAdapter:false, batchSize:100, conflictPolicy:"skip" })`

- 逐批事务提交，按内容哈希幂等；中断/失败修复后**重跑即可续传**（已一致条目不再写）。
- 保留全部字段：`id/project/kind/title/body/tags/status/superseded_by/verified_at/session_tag/created_at/updated_at` 以及可复制的向量；取代链（`superseded_by`）不断。
- 不做双写。

### 6. 校验报告（必须逐项看）

- `ok:true` 才代表完全成功：要求 `fullyTransferred:true` 且 `vectorOk:true`；看 `matched`（哈希一致条数）、`missing`（目标缺的 id）、`mismatched`（内容不一致 id）、`conflicts`、`sourceVectors` / `targetVectorCount`、`vectorMode`、`sourcePath`。
- `vectorMode:"skipped"` 且用户想用语义检索：先按 `dsh-memory-kit` 技能配置 `embedding.endpoint/model`（推荐），再 `memory_backfill({ batchSize:20 })`：MariaDB 会自动加 `VECTOR(dim)` 列（需 11.8 LTS+），确认 `failures` 为空。若目标已有维度不匹配的向量列，需换新建的库（工作台建库 + 授权）再来，或使用相同维度模型。
- 有 `missing`/`mismatched`/`conflicts` 时：**不要切 adapter**；修正后重跑。

### 7. 切换后端

- 仅当上一步完全通过，才调用 `memory_migrate({ dryRun:false, switchAdapter:true })`（带同样 `conflictPolicy`；重复跑已一致条目会幂等跳过），或在首次正式迁移那一次就带 `switchAdapter:true`。它把 `~/.dsh/memory/config.json` 的 `adapter` 写成 `"mariadb"`。**校验未通过不会切。**
- 切换后，新的读写都进 MariaDB。
- 切换完成后工作台「设为记忆库」按钮会隐藏（已绑定可用记忆库时的防误操作设计，见使用技能）；不要绕过它去点接口。若以后确需再换库，先备份数据，再手工修改 `config.json` 的 `mariadb.database`（或在调用 `kit-use` 时显式 `confirm:true`）。

### 8. 切换后验证

- `memory_status` → `backend: mariadb`、条数与向量状态、配置路径正确。
- `memory_search({ query: "<中文关键词>" })` 与 `memory_get({ id })` 抽查中文与关键条目（含被取代/归档条目能否 `memory_get`）。
- 让用户打开 3D 记忆图谱看节点数与取代连线；或打开左侧「记忆系统管理」确认当前记忆库、记忆条目数一致。

### 9. 回滚与边界

- 回滚：把 `config.json` 的 `adapter` 改回 `"sqlite"`（或口头请用户改；config 变更后插件下一次调用自动重载）。**切换后写进 MariaDB 的新条目不会回流 SQLite**（没有双写）；需要保新数据就先 `memory_export`（当前 MariaDB）再决定。
- 源 SQLite 保留在 `config.sqlite.path`，不删除；是否归档由用户决定。

## 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| `source SQLite file not found` | `sqlite.path` 不在或用户指的是别的文件；用 `sourcePath` 指向旧文件（绝对路径或相对记忆 home） |
| 连接 MariaDB 失败 / `MariaDB 尚未配置` | 实例没启动或 config 的 host/port/user/passwordFile 不对；先按安装技能 `-Status` 检查，或在工作台看实例状态 |
| 目标库不存在 | 先在「记忆系统管理」工作台建立数据库，或用安装技能；迁移工具不会替你建库 |
| `conflicts` 非空且 skip | 报告 `ok:false` 不会切；与用户确认后用 `update` 或 `error`，或先让用户决定保留哪边 |
| `vectorMode:"skipped"` | 文本已迁；配好 embedding 后 `memory_backfill`。维度不一致或目标已有不同维列时需新库 |
| 中文搜不到 | 纯文本检索靠关键词/子串/标签/中文 bigram，对措辞敏感；配置 embedding 后可语义召回；MariaDB 没有 MySQL 的 `ngram` 解析器，不要建议装 ngram |
| 切换后后悔/想回 SQLite | 改回 `adapter:"sqlite"`；注意不合并切换后的新写入 |

## 禁止事项

- 不手改数据库里的行；一切通过 `memory_migrate` / `memory_*` 工具或工作台完成。
- 不把源或目标指向用户既有生产库/其它插件的库。
- 不把密码、令牌、`secrets\*.pw` 内容写进聊天、台账、记忆、代码或仓库。
- 不在未通过校验（`ok:true`）时声称「已迁移完成」或「已切换」。
