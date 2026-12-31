# dsh-memory-kit

A complete long-term memory system for **DeepSeek Harness (DSH)**: a **MariaDB 11.8.8-backed memory library** (DSH plugin with 13 `memory_*` tools, optional-but-recommended vector embeddings, JSONL backup/restore, a read-only **3D memory graph**, and the visual **"记忆系统管理" (Memory System) workbench**), the **file-based project ledger** for current state / next steps / decisions / lessons across sessions (**third-party MIT plugin `dsh-ledger-memory` 1.7.0 by 陈黛华, installed automatically as a pinned, unmodified dependency**), and **three agent skills** (install the instance / migrate legacy data / daily use).

Chinese documentation (more detailed): [README.md](README.md). Plugin detail: [docs/DETAIL.md](docs/DETAIL.md). Agent playbooks: [`skills/`](skills/).

## Principles

- **DSH-only**: a DSH host + web bundle; no MCP server, no cross-CLI gateway.
- **One memory base per DSH profile/seat**; not shared between seats.
- **MariaDB 11.8.8 is the default backend.** Users install or connect to a MariaDB 11.8.8 instance directly. When MariaDB is not configured, `memory_*` tools fail with a hint to load the install skill `dsh-memory-kit-mariadb-install`; they **never silently fall back to SQLite**.
- **SQLite is legacy only**: explicit `adapter: "sqlite"` remains for reading old data, as a migration source and for the offline demo; it is no longer offered to new users.
- **Embeddings are optional but recommended.** Without an embedding endpoint/model every tool works in text mode (keywords, substring `LIKE`, tags, CJK bigrams). With embeddings you also get paraphrase/semantic recall. Embeddings never block writes or searches: on failure the tools degrade to text mode with a warning, and `memory_backfill` fills gaps later.
- **MariaDB `VECTOR` needs MariaDB ≥ 11.8 LTS**. Text-only mode creates no vector column and can run on older MariaDB; the bundled installer pins 11.8.8. Chinese search does not rely on MySQL's `ngram` parser (unsupported by MariaDB).
- **No dual-write / live sync.** The legacy SQLite source is opened read-only and kept as a backup/rollback point.
- **License: MIT** (for the original `dsh-memory-kit` code). Version 0.3.1. Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — `mysql2` (MIT) and the bundled dependency `dsh-ledger-memory` 1.7.0 (MIT, © 2026 陈黛华, unmodified). Full upstream license text: [licenses/dsh-ledger-memory.LICENSE.txt](licenses/dsh-ledger-memory.LICENSE.txt).

## What you get

| Part | Description |
|---|---|
| DSH plugin | 13 `memory_*` tools + 3 host routes (graph, entry, workbench) |
| Memory-ledger runtime (third-party, modified 1.7.0 copy) | Cross-session "current state / next step" files: active-ledger injection, `ledger_*` tools, decision/goal/lesson cards, append-only logs, compaction capsules, handoff, and the **记忆台账** board embedded as a tab of the 「记忆系统管理」 workbench. MIT plugin `dsh-ledger-memory` **1.7.0** by 陈黛华 (GitHub `18477514055`), shipped as a patched vendored copy: backports the 1.10.0 `connection.admit` auth compatibility for DSH 0.4, renames user-facing wording to 「记忆台账」, and embeds/restyles the board to match this workbench. See `vendor/dsh-ledger-memory/MODIFICATIONS.md` | 
| Three skills | `dsh-memory-kit-mariadb-install` (install MariaDB 11.8.8 on Windows), `dsh-memory-kit-migrate` (legacy SQLite → MariaDB), `dsh-memory-kit` (daily use, with a `ledger_*` quick-reference table and the "never forget" loop); `skills/install-skills.ps1` installs all three into the DSH skills directory |
| MariaDB 11.8.8 instance | Download + SHA-256 verification, private data dir, loopback-only server, utf8mb4 database, dedicated app + admin accounts, restricted password files, managed `config.json` |
| Workbench | The single left-sidebar entry "记忆系统管理" with 3 tabs: overview (status, recent 10 memories, 3D graph button, MariaDB databases/accounts), projects (`memory_projects` registry: name/category/tags/status, workspace/ledger-dir binding, per-project memory stats, ledger summary of current state/next step/revision), and 记忆台账 (embedded ledger board, restyled to the same palette and decluttered) |
| 3D graph | Session-header button + full-screen read-only 3D perspective Canvas view |
| Migration | `memory_migrate`: dry-run by default, full field/supersede-chain/timestamp preservation, vector copy or skip + backfill, idempotent batches, hash verification, switch adapter only after `ok` |

Skills ship inside the package under `skills/` but are **not copied automatically** to `~/.dsh/skills`; copy the skill directories there or load them through the host before they become active. The bundled script `skills/install-skills.ps1` does the copy: `powershell -ExecutionPolicy Bypass -File "<package>\skills\install-skills.ps1"` (optional `-TargetDir` / `-SourceDir`; an existing skill directory with the same name is first backed up to `<name>.bak-<timestamp>` and then replaced). Start a new session afterwards so the skills show up in the agent's skill catalog; if an agent cannot see them, it can still read `skills/<name>/SKILL.md` in the package directly.

## Quick start (three steps)

1. **Install the plugin**: run `npm install --ignore-scripts --no-audit --no-fund` in the package directory (installs `mysql2` and the vendored patched 1.7.0 ledger runtime under `vendor/dsh-ledger-memory`), then add the directory to DSH via **Plugins → Add plugin** (local directory), or install it as a local bundle with the host's plugin manager if permitted. Also install the three skill directories from `skills/` into the DSH skills directory (e.g. run `skills/install-skills.ps1`, or let the host load them).
2. **Load the install skill and get a MariaDB 11.8.8 instance**: in DSH load `dsh-memory-kit-mariadb-install` and let the agent run the script (Windows x64). If you already have a MariaDB 11.8.8 instance, skip the install and connect to it instead. The script writes `~/.dsh/memory/config.json` with `adapter: "mariadb"` and restricted password files.
3. **Open "记忆系统管理" in the left sidebar**: confirm `● 记忆系统在线` and `● MariaDB 11.8.8…`; if needed, create a database together with its same-named account in one step (auto-generated password with a "复制密码" button) and click "设为记忆库". Once a working memory database is bound, the switch controls are hidden to prevent accidental rebinds. Then use `memory_*` tools in chat. Existing SQLite users load `dsh-memory-kit-migrate`.

Requirements: Node.js ≥ 22.13 and DSH ≥ 0.4.0-rc.2 (currently verified version). The installer targets Windows x64 only; Linux is out of scope.

**Coexistence:** do not enable this alongside another memory plugin that registers the same/similar `memory_*` tools and memory-graph entry in the same profile. Try it in a separate DSH profile or with an isolated `DSH_MEMORY_KIT_HOME` first. The kit never installs itself and never rewrites a DSH profile or an existing database on its own: it only reads and writes the memory database you point it at, and workbench create actions only add new objects.

## Memory System workbench (记忆系统管理)

The left sidebar (`sidebar.panellist`, id `memory-kit-workbench`, order 70) opens a main panel (`main`, key `memory-kit-workbench`). It uses the PI TOWER palette: warm orange `#d99a6c`, mint `#7ee0c6` (status lights only), surface `#151b23`, base `#0d1219`, text `#e2e8f0`; native selects are explicitly dark.

- **Visible**: header with memory-system and MariaDB status chips + "刷新状态"; sticky notice banner (stays at the top while scrolling; a newly created account's password is shown **once** here with a "复制密码" button); four overview cards (backend instance, memory entries, vector memory, current memory database); "记忆系统" card with recent 10 entries and "打开 3D 记忆图谱"; "MariaDB 实例与数据库" card with connection info, database table (name, charset/collation, size, memory entries, plus an action column: "设为记忆库" while unbound, "使用中" on the current row, empty for other databases once a working memory database is bound) and a one-step create-database form (database name; username — same as the database name, filled read-only; password — auto-generated 20-char mixed-case alphanumeric, editable, 10–128 chars, with "复制密码" and "重新生成" buttons; charset/collation; create memory tables; "建立数据库"); "数据库账号" card (admin only) with account table (one row per account, listing its allowed hosts) and create-account/grant form (the "创建后让记忆系统使用这个账号与数据库" checkbox is hidden once a working memory database is bound, and `switchKit` is forced to `false`); when not ready, a three-step setup card (load install skill; create DB/account in the workbench and switch; migrate old SQLite with the migration skill). A yellow warning marks a non-MariaDB backend as legacy SQLite for migration only.
- **Actions** (`POST /dsh-memory-kit/workbench`, JSON body):
  - `db-create` `{ name, username, password, collation, initSchema, mode? }`: the form sends `username` = database name (default `readwrite`) and an auto-generated or edited password. The server creates the database (with `initSchema`, default true, also creating `memory_entries` + `memory_kit_meta`), then creates the same-named account granted read/write (`mode`) on **that database only**, writes the password to `{memory home}/secrets/mariadb-<account>.pw`, and returns `message`, `password` (shown **once**), `passwordFile`, `account: { user, accounts, mode, passwordFile }` and `switched: false` — **the memory database is never switched**. If account creation fails (e.g. the account already exists, or the password is invalid), the freshly created empty database is dropped again and the error explains it. An existing database is reported and left untouched (no account is created either). **Compatibility:** a `db-create` request without `username` and without `password` keeps the old behavior — create the database and grant it to the kit's current memory account (`mariadb.user`, for every host record that already exists in `mysql.user`; the admin account itself is left untouched), reported in `grantedTo`. Database names are limited to letters, digits, underscores (≤64); system schemas (`mysql`, `information_schema`, `performance_schema`, `sys`) rejected; collation whitelist `utf8mb4_general_ci` (default) / `utf8mb4_unicode_ci` / `utf8mb4_bin`.
  - `user-create` `{ user, host?, database, mode, password, switchKit, confirm? }`: account names limited to letters, digits, underscores (≤48); when `host` is omitted it is auto-detected — a local instance (server address `localhost` / `127.0.0.1` / `::1`) uses `localhost` (still checked against `skip_name_resolve`; if enabled, the request is refused with a hint to pass `127.0.0.1` explicitly), a remote instance uses the source address this computer connects from via `SELECT USER()` on the admin connection (for example `192.168.1.10`, never `%`); an explicit `host` still wins. **One account entry `'user'@'<host>'` is created**. `mode` is `readwrite` (default), `readonly`, or `all`; an empty password generates a 32-character random password made of letters (upper + lower) and digits (custom passwords must be 10–128 chars); existing accounts are refused and never overwritten; `switchKit` makes the kit use the new account and database (same-database account changes are allowed; a cross-database switch while the bound database is online is refused with HTTP 400 unless `confirm: true` is passed).
  - `kit-use` `{ database, user?, passwordFile?, confirm? }`: points the kit's config at an existing database (keeps the current account unless `user`/`passwordFile` is provided). Before saving, it connects to the target database with the credentials that would be used: a missing database or an account without access is refused with a readable error and the existing config stays unchanged. With an access problem the error suggests creating an account for that database with `switchKit` (or granting the account first). The next read/write creates the memory tables if the target has none yet. **Rebind guard**: once a memory database is bound and the memory system is online, switching to a different database is refused with HTTP 400 (`已绑定记忆库 <current>: …`, config and data unchanged) unless the request explicitly carries `confirm: true`; the UI hides these controls, so the intended path is: back up, then edit `mariadb.database` in `config.json` by hand. When the binding is missing or unusable (system not ready / current database unreachable) the guard is off, so first-time setup and recovery still work.
- **Security boundaries**: the route is registered with `auth: 'required'` (DSH login required); there is no delete-database or change-password action, and existing account passwords are never changed or shown; a new password is revealed exactly once in the create response (the sticky notice banner has the "复制密码" button) and written to `~/.dsh/memory/secrets/mariadb-<user>.pw` (restricted to the current user on a best-effort basis); `config.json` stores only that file path. The only database ever dropped is the empty one a one-step create just made, when its account step fails. Status reads use the kit's own account; listing accounts, creating databases/accounts and granting use the configured admin credentials (`mariadb.adminUser` + `mariadb.adminPasswordEnv`/`adminPasswordFile`). If admin credentials are missing or rejected, the overview degrades to a read-only app view (`mode: "app"`: only databases visible to the app account, empty user list, no create forms).

## Installer: MariaDB 11.8.8 instance (Windows)

Script (relative to the package root):

```text
skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1
```

Runs on Windows PowerShell 5.1 and PowerShell 7; output is ASCII English and never prints passwords.

```powershell
powershell -ExecutionPolicy Bypass -File "<package>\skills\dsh-memory-kit-mariadb-install\scripts\install-mariadb-11.8.8.ps1"
```

| Parameter | Default | Meaning |
|---|---|---|
| `-InstallDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb` | Program directory |
| `-DataDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb-data` | Data directory (local disk only) |
| `-Port` | `3307` | Listens on `127.0.0.1:<Port>` only (avoids an existing 3306 instance) |
| `-Database` | `dsh_memory` | utf8mb4 memory database |
| `-DbUser` | `dsh_memory` | App account, granted only on that database (one `dsh_memory@localhost` entry; the instance resolves 127.0.0.1 back to localhost) |
| `-AdminUser` | `dsh_mem_admin` | Workbench admin (`ALL PRIVILEGES ON *.* WITH GRANT OPTION`) |
| `-KitHome` | `%USERPROFILE%\.dsh\memory` | Kit config directory (`config.json`, `secrets\*.pw`) |
| `-NoAutostart` | off | Do not register the current-user logon scheduled task |
| `-Status` | — | Health check (`RUNNING, version 11.8.8-MariaDB` / `NOT RUNNING`) |
| `-Stop` | — | Stop this instance via its pid file (data kept) |
| `-ArchivePath` | empty | Offline install from a local official ZIP (still size + SHA-256 verified) |

**Download & verification**: official MariaDB 11.8.8 winx64 ZIP, trying `https://mirrors.huaweicloud.com/mariadb/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip` then falling back to `https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`. Pinned: size **96,738,552 bytes** and SHA-256 **`20871a79964e1819ddaad9247b676b9d08c958c345e5e3d4748242b2b2965ff1`** (from the official `sha256sums.txt`); a mismatch deletes the archive and fails. Extracts to `-InstallDir`, runs `mariadb-install-db.exe --datadir=<DataDir>` (Windows: never pass `--auth-root-authentication-method=normal`), starts `mariadbd.exe` bound to `127.0.0.1` with utf8mb4 / `utf8mb4_general_ci`, pid and error log inside `DataDir`, and generates `<InstallDir>\start-mariadb.ps1`. It creates the database and both accounts (one `localhost` entry each; the instance resolves 127.0.0.1 back to localhost) through root over stdin (passwords never on the command line), sets a random root password on first install, stores 32-character base64url random secrets in `secrets\mariadb-{root,admin,app}.pw` (icacls restricted to the current user, best effort, never printed), and writes `config.json` with `adapter: "mariadb"`, `passwordEnv: ""` + `passwordFile` and `adminPasswordEnv: ""` + `adminPasswordFile` after backing up any existing file to `config.json.bak-<timestamp>`. If legacy SQLite config/data is detected it only prints a note: nothing is migrated or deleted. It then registers the current-user logon task `DSH-MemoryKit-MariaDB-<Port>` unless `-NoAutostart`; if registration fails it prints `NOT registered (...)` and the manual launcher command while the install itself still succeeds. Finally it health-checks both accounts and prints a summary (no passwords).

**Status / stop / uninstall**: re-run with `-Status` or `-Stop`; start again with `<InstallDir>\start-mariadb.ps1`; to uninstall, `-Stop`, unregister the scheduled task, then delete `-InstallDir` and `-DataDir` after backing up. Logs live in `<DataDir>\mariadbd.err`. Never kill unrelated processes or reuse an existing production database.

**Verified / not verified**: verified on Windows x64 — official winx64 ZIP download, size + SHA-256 check, extraction, initialization, startup on `127.0.0.1` with utf8mb4, database/account creation, `VECTOR` read/write, kit migration and workbench API tests. **Not verified**: the logon-autostart branch (`Register-ScheduledTask`) and a real end-user end-to-end install (delivery verification used `-NoAutostart`). Only Windows x64; Linux is out of scope.

## Configuration

Default: `~/.dsh/memory/config.json` (auto-created). Default `adapter` is **`mariadb`**; normalization keeps explicit `sqlite` for legacy compatibility and maps every other value to `mariadb`. When MariaDB is not configured (`host`/`user`/`database` missing), tools fail with the install-skill hint instead of falling back to SQLite.

Environment overrides: `DSH_MEMORY_KIT_HOME`, `DSH_MEMORY_KIT_ADAPTER`, `DSH_MEMORY_KIT_SQLITE_PATH`, `DSH_MEMORY_KIT_PROJECT`, `MEMORY_KIT_MARIADB_PASSWORD`, `MEMORY_KIT_MARIADB_ADMIN_USER`, `MEMORY_KIT_MARIADB_ADMIN_PASSWORD`, `MEMORY_KIT_EMBEDDING_KEY`.

Secrets are referenced only by environment variable name or file path:

- MariaDB app password: `mariadb.passwordEnv` (default `MEMORY_KIT_MARIADB_PASSWORD`) or `mariadb.passwordFile`.
- MariaDB admin credentials (workbench only): `mariadb.adminUser` (default `root`; the installer writes `dsh_mem_admin`) and `mariadb.adminPasswordEnv` (default `MEMORY_KIT_MARIADB_ADMIN_PASSWORD`) or `mariadb.adminPasswordFile`.
- Embedding key: `embedding.apiKeyEnv` (default `MEMORY_KIT_EMBEDDING_KEY`) or `embedding.apiKeyFile`. Loopback endpoints (`localhost`, `127.0.0.1`, `::1`) need no key.
- **Environment variables take precedence over files.** Password files hold either a single plain value or `KEY=value` / `KEY: value` lines (key = the corresponding env name). Because env wins, the installer and workbench write **managed configs that clear `passwordEnv` and `adminPasswordEnv` and keep only `passwordFile` / `adminPasswordFile`**. Relative file paths resolve against the process working directory (absolute paths recommended).

Managed config (what the installer/workbench writes):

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

(Replace `~` with the real absolute path.)

**Connecting an existing MariaDB instance**: put the instance's `host/port/adminUser` and an admin password file (or the admin password env var) into `config.json`, then use the workbench to create a dedicated database together with its own account in one step and switch to it (once a working memory database is bound, switch by editing `mariadb.database` in `config.json` after a backup); or write `mariadb.host/port/user/database` plus `passwordEnv`/`passwordFile` directly and make sure a utf8mb4 database exists with a user that can create tables and read/write. Never point `database` at an existing production database.

**Recommended embeddings** (OpenAI-compatible `/v1/embeddings`; hosted or local Ollama). `endpoint` must be the full embeddings URL; both `endpoint` and `model` must be non-empty to enable vectors:

```json
{
  "embedding": {
    "endpoint": "http://127.0.0.1:11434/v1/embeddings",
    "model": "nomic-embed-text",
    "dimensions": 768
  }
}
```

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

The request body is `{ "model": "...", "input": ["..."] }`; the response must be OpenAI-compatible (`data[].embedding`). Leaving `endpoint` or `model` empty disables embeddings without breaking any tool. See the full default config and tuning keys in [README.md](README.md#配置).

## Tools (15)

`memory_write`, `memory_search`, `memory_get`, `memory_recent`, `memory_seal`, `memory_verify`, `memory_feedback`, `memory_stale`, `memory_health`, `memory_commit`, `memory_status`, `memory_backfill`, `memory_migrate`, `memory_export`, `memory_import`.

`memory_commit` deduplicates against active entries of the same project and kind when embeddings are enabled (cosine distance ≤ `dedupeDistance`, default 0.15); without embeddings it stores normally and reports `dedupeSkipped`. Memories are never physically deleted: `memory_seal` marks them `superseded` or `archived`; `memory_get` and the graph can still read them. Freshness defaults: volatile kinds (`state`/`fact`/`note`) 30 days, others 365 days; search results and `memory_stale` mark aged entries `STALE`.

New in 0.3.0: `memory_health` (read-only health report) and `memory_feedback` (useful/harmful usage counters). `memory_write` / `memory_commit` accept optional `source`, `scope`, `expires` (YYYY-MM-DD, treated as STALE after that date) and `dependsOn` (ids whose sealing marks the dependent entry STALE), stored as `source:` / `scope:` / `expires:` / `depends:` tags. Writes with embeddings enabled also report a similar active entry (`nearby`, cosine ≤ `conflictDistance` 0.35) as a conflict hint without merging. `memory_search` accepts `hideStale`; stale and harmful entries are ranked lower (`stalePenalty` 0.35; harmful `min(usedFail×0.05, 0.15)`). Editing an entry or merging a duplicate no longer refreshes `verified_at`; `memory_recent` returns active entries only unless `includeArchived` is true.

## Legacy SQLite (migration compatibility only)

`adapter: "sqlite"` exists only for old data, the migration source, and the offline demo. `SqliteStore` keeps its compatibility design: WAL + `synchronous=NORMAL` + `busy_timeout=5000`, one connection per runtime, a serialized write queue, `BEGIN IMMEDIATE` short transactions, embeddings computed outside transactions, and bounded exponential retry on `SQLITE_BUSY`/`SQLITE_LOCKED`. The concurrency tests still cover this legacy path (100 concurrent mixed operations, two processes writing 50 rows each, retry through a held lock). For real use, install MariaDB 11.8.8 and migrate.

## Legacy SQLite → MariaDB migration

Follow the skill [`skills/dsh-memory-kit-migrate/SKILL.md`](skills/dsh-memory-kit-migrate/SKILL.md). Summary:

1. Confirm the MariaDB 11.8.8 target is reachable (install skill or workbench). Back up first; the source SQLite file is opened read-only and never deleted.
2. Preflight: `memory_migrate({})` — default `dryRun: true`; writes nothing (not even tables) and reports counts, conflicts, and `vectorMode` (`none` / `copy` / `skipped`). Credentials come from config env/file references, never from tool arguments or chat.
3. Conflicts (same id, different content): `skip` (default) keeps the target row and reports `ok:false`, `fullyTransferred:false`, refusing to switch; `update` overwrites the conflicting target row; `error` fails before writing anything.
4. Apply: `memory_migrate({ dryRun: false, conflictPolicy: "skip", batchSize: 100 })`. All fields are preserved: `id`, `project`, `kind`, `title`, `body`, `tags`, `status`, `superseded_by`, `verified_at`, `session_tag`, `created_at`, `updated_at`, plus vectors when copied. Batches are committed separately and keyed by content hash, so reruns are idempotent/resumable.
5. Verification: `fullyTransferred` requires no missing/mismatched rows and no unresolved conflicts; `vectorOk` requires the target vector count to equal the source count when `vectorMode` is `copy`; `ok = fullyTransferred && vectorOk`.
6. Switch only after verification: `memory_migrate({ dryRun: false, switchAdapter: true })` writes `adapter: "mariadb"` to `config.json` only when `ok` is true; tools, the workbench and the 3D graph then read MariaDB through the auto-reloaded runtime.
7. Vectors: text always migrates. Vectors are copied only when `includeEmbeddings` is true and the target can hold the same dimension (new `VECTOR(dim)` column on MariaDB ≥ 11.8 LTS). Otherwise `vectorMode` is `skipped`, text still migrates, and `memory_backfill` can compute vectors later. Different-dimension target columns are never rewritten automatically; use a new database.
8. **No dual-write**: after switching, new writes go only to MariaDB; switching back to SQLite does not bring those new rows along.

`memory_export` / `memory_import` provide full JSONL backup including superseded/archived rows and optional vectors; no credentials are exported. Import preserves ids and defaults to keeping existing conflicting rows (`skip`).

## 3D memory graph

A **记忆图谱 (Memory Graph)** button appears in the session header (and in the workbench), opening a full-screen 3D perspective Canvas view over the same runtime backend. Nodes are memories coloured by kind; edges are `near` (stored-vector cosine), `tag` (Jaccard ≥ 0.12) and `supersede` (dashed). Drag to rotate, right-drag/Shift-drag to pan, wheel to zoom at cursor, double-click to reset; filters for project, kind, edge type, archived; click a node for details and connected entries; hover/focus highlights neighbours and their labels while dimming the rest. Colours follow PI TOWER: accent `#d99a6c`, mint `#7ee0c6` status lights, surfaces `#151b23`/`#0d1219`, text `#e2e8f0`; native selects are explicitly dark (`color-scheme: dark`).

Read-only host routes: `GET /dsh-memory-kit/graph` (cached 5 s, returns `ok`, backend, `vectorEnabled`, `embeddingModel`, nodes/edges/projects/kinds/stats) and `GET /dsh-memory-kit/entry?id=<positive int>` (tags normalized, embedding omitted; 400/404/405/503 on errors). The workbench route is `GET/POST /dsh-memory-kit/workbench` with `auth: 'required'`.

## Skills, templates, demo

- Three skills in [`skills/`](skills/): `dsh-memory-kit-mariadb-install` (Windows installer + playbook), `dsh-memory-kit-migrate` (legacy SQLite migration), `dsh-memory-kit` (daily use, `ledger_*` quick-reference table + "never forget" loop, workbench, troubleshooting). Copy them into the DSH skills directory (`%USERPROFILE%\.dsh\skills\`) or load them through the host; the plugin does **not install them automatically**. To install them in one command run `powershell -ExecutionPolicy Bypass -File "<package>\skills\install-skills.ps1"` (optional `-TargetDir` / `-SourceDir`; existing same-named directories are backed up as `<name>.bak-<timestamp>` first), then open a new session; if a skill cannot be found, the agent can read `SKILL.md` in the package directly.
- `templates/AGENTS.md` and `templates/ledger/{LEDGER,DECISIONS,LESSONS}.md` are original Markdown templates for the combined long-term-memory + ledger workflow. The ledger runtime is a patched vendored copy of the third-party MIT plugin [`dsh-ledger-memory`](https://github.com/18477514055/dsh-ledger-memory) 1.7.0 (by 陈黛华), shipped under `vendor/dsh-ledger-memory`; it adds `ledger_*` tools and the embedded 「记忆台账」 tab inside 「记忆系统管理」 (no separate sidebar entry). Attribution, modifications and full license text: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `vendor/dsh-ledger-memory/MODIFICATIONS.md`.
- `demo/seed.mjs` is an **offline demo**: it forces explicit `adapter: "sqlite"` (legacy data source, does not connect to any real database), uses a fresh temp directory by default, refuses the default real memory home `~/.dsh/memory`, and tells you to install a MariaDB 11.8.8 instance for real use. `node demo/seed.mjs` seeds 7 demo entries (one supersede chain).

## Tests

```powershell
npm test
```

Six test files, **18 tests** in total:

| File | Tests | Coverage |
|---|---|---|
| `tests/core.test.mjs` | 5 | legacy SQLite compatibility path (explicit `adapter: sqlite`): text-only flow, freshness/STALE, graph model, JSONL round-trip, invalid input |
| `tests/embedding.test.mjs` | 1 | optional embeddings: semantic recall, dedupe merge, graph near edges, graceful fallback, backfill |
| `tests/sqlite-concurrency.test.mjs` | 3 | legacy SQLite compatibility path: 100 concurrent mixed operations, two-process writes, held-lock retry |
| `tests/ui-config.test.mjs` | 4 | MariaDB default / SQLite legacy-only config, secrets never echoed; 15 tools + routes on a legacy SQLite config and dispose cleanup; client registers four slots (graph header/overlay + workbench sidebar/main) with PI TOWER palette and dark selects; unconfigured MariaDB tools point to the install skill and the workbench reports not ready |
| `tests/mariadb-migration.test.mjs` | 3 | real MariaDB: text-only migration + switch, conflict error/skip/update, vectors backfill/same-dim copy/different-dim target skips vectors but keeps text |
| `tests/workbench-mariadb.test.mjs` | 2 | real MariaDB: workbench admin — overview, create database, create account + grant + restricted password file + switch, duplicate account refused, cross-database access denied, read-only account cannot write, `kit-use`, degraded read-only view without admin credentials; plus the plugin HTTP route (`GET`/`POST /dsh-memory-kit/workbench`) taking a fresh config from not ready → create database → create account and switch → memory online, and refusing invalid input; also asserts one-step "database + same-named account" creation (never switches the kit, returns the one-time password and password file) and that, once a memory database is bound and online, cross-database `kit-use` and `user-create` + `switchKit` are rejected with 400 while the config stays unchanged |

- **Default run (no MariaDB environment variables): 13 pass / 5 skip / 18 total** (`tests 18 / pass 13 / fail 0 / skipped 5`; the 5 skipped are the MariaDB-dependent ones). **With a disposable real MariaDB 11.8.8 environment, all 18 pass (18/18).**

To run the real MariaDB tests, point the variables at a **disposable scratch instance/database** only — the tests **DROP** `memory_entries` and `memory_kit_meta` in the target database, and the workbench tests create and drop `mk_wb_test_db` / `mk_wb_route_db` plus `mk_wb_user` / `mk_wb_ro` / `mk_wb_route_user` accounts and the one-step same-name account `mk_wb_test_db` (using the temporary instance's passwordless `root` as admin):

```powershell
$env:MEMORY_KIT_TEST_MARIADB_HOST = "127.0.0.1"
$env:MEMORY_KIT_TEST_MARIADB_PORT = "3306"
$env:MEMORY_KIT_TEST_MARIADB_USER = "memory_kit_test"
$env:MEMORY_KIT_TEST_MARIADB_DATABASE = "dsh_memory_kit_test"
$env:MEMORY_KIT_MARIADB_PASSWORD = "<scratch password>"
npm test
```

Never point these variables at production or any database whose data you want to keep.

## Known limitations

- DSH-only; no MCP/CLI; no dual-write or live sync; no automatic background maintenance.
- Semantic search computes cosine in-process over stored vectors (after fetching rows) on both backends. `VECTOR` on MariaDB reliably stores/copies vectors, but there is no ANN/DB-side KNN index yet. Fine for personal/small-team sizes; not a large-scale vector database. Literal candidates are capped at 800 rows per backend before scoring/limit.
- Changing to a different embedding dimension requires a fresh database/table; same-dimension model changes need `memory_backfill({ force: true })`. Existing `VECTOR(dim)` columns are never resized automatically.
- MariaDB vector storage requires 11.8 LTS+; older existing servers remain text-only. The bundled installer pins MariaDB 11.8.8 and supports Windows x64 only (Linux is out of scope). MariaDB lacks MySQL's `ngram` parser; Chinese text search relies on `LIKE`, keywords, tags, CJK bigrams and (when enabled) embeddings.
- SQLite remains only as a legacy/migration source with its lock-safety implementation; it is not for new users or high-concurrency multi-writer use.
- Skills are packaged under `skills/` but not auto-installed into the user's global `~/.dsh/skills` directory by the plugin; run `skills/install-skills.ps1` (or copy them manually), then start a new session.
- The installer's logon-autostart branch (`Register-ScheduledTask`) was not verified end-to-end on a real user machine (verification used `-NoAutostart`); check the `autostart:` line and fall back to running `start-mariadb.ps1` manually if needed.
- The workbench has been accepted on real DSH pages: creating a database and binding it as the memory database in an isolated profile; and in a live profile, once a memory database is bound, the "设为记忆库" controls and the "switch after create" checkbox are hidden, while the one-step database form shows its read-only username, generated password with a copy button, and the sticky one-time-password notice. Automated coverage adds static/stub tests (module registration, four slot registrations, initial render) plus real-MariaDB API tests.
- The 3D graph is read-only, cached by default for 5 s, and intended for personal/small-team graph sizes; its visual behaviour and interaction follow the host DSH version.

## License

MIT © 2026 dsh-memory-kit contributors (original code only). See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party components: `mysql2`, and a modified vendored copy of `dsh-ledger-memory` 1.7.0 (MIT, © 2026 陈黛华; modifications noted in `vendor/dsh-ledger-memory/MODIFICATIONS.md`).
