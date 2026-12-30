---
name: dsh-memory-kit-mariadb-install
description: "Use when 用户要安装、配置、启动或修复 dsh-memory-kit 的 MariaDB 11.8.8 实例（Windows），或要把本机已有的 MariaDB 11.8.8 实例接入记忆系统。覆盖：官方 winx64 ZIP 下载与 SHA-256 校验、初始化数据目录、仅绑定 127.0.0.1 启动、建 utf8mb4 库与专用账号、写密码受限文件与 ~/.dsh/memory/config.json、登录自启、-Status/-Stop、已有实例接入、左侧「记忆系统管理」工作台建库建账号、排障与卸载。"
version: 0.2.0
---

# dsh-memory-kit · MariaDB 11.8.8 实例安装技能（Windows）

你是 DeepSeek Harness（DSH）里的 agent。本技能负责「**先把 MariaDB 11.8.8 实例装好 → 让记忆系统直接连上它**」。装好之后日常怎么用读 `dsh-memory-kit`，旧 SQLite 数据怎么搬读 `dsh-memory-kit-migrate`。

> 产品口径：使用本记忆系统的用户**直接安装 MariaDB 11.8.8 实例**；SQLite 只作为旧数据来源/迁移兼容，不是新用户的后端。

## 脚本位置

随插件分发的脚本（相对插件包根目录）：

```
skills/dsh-memory-kit-mariadb-install/scripts/install-mariadb-11.8.8.ps1
```

Windows PowerShell 5.1 与 PowerShell 7 都可运行；脚本输出为 ASCII 英文（避免 5.1 读中文乱码），按下面的对照表转述给用户。**不要把脚本输出里的任何密码贴进聊天**——脚本本身也只打印路径、不打印密码。

## 先问用户（三件事，别自作主张）

1. **本机是否已有 MariaDB 11.8.8 实例可复用？** 已有 → 跳到「已有实例接入」，不要重复装第二个服务。
2. **端口**：脚本默认 **3307**（刻意避开既有 3306 的生产实例）。若 3307 被别的服务占用，脚本会报错并让你换 `-Port`；**绝不能为了让脚本跑通而指向用户现有业务库或杀掉别的进程**。
3. **是否要登录自启**：默认会注册当前用户的登录计划任务 `DSH-MemoryKit-MariaDB-<端口>`（不需要管理员）；用户不想改计划任务时加 `-NoAutostart`，之后用生成的 `start-mariadb.ps1` 手动启动。

## 一键安装（默认参数）

在 Windows 上执行（把 `<插件包目录>` 换成实际目录）：

```powershell
powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\dsh-memory-kit-mariadb-install\scripts\install-mariadb-11.8.8.ps1"
```

可选参数（脚本 `param` 块为准）：

| 参数 | 默认 | 说明 |
|---|---|---|
| `-InstallDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb` | 程序解压目录 |
| `-DataDir` | `%LOCALAPPDATA%\dsh-memory-kit\mariadb-data` | 数据目录（必须在本地磁盘，别放 NAS/网盘） |
| `-Port` | `3307` | 仅监听 `127.0.0.1:<Port>` |
| `-Database` | `dsh_memory` | utf8mb4 记忆库名（字母数字下划线，≤64） |
| `-DbUser` | `dsh_memory` | 记忆系统专用账号（只授权该库的读写/建表/改表/索引；只建 `@localhost` 一条，实例默认 `skip_name_resolve=0`，`127.0.0.1` 的 TCP 连接也会匹配它） |
| `-AdminUser` | `dsh_mem_admin` | 工作台用的管理员账号（`ALL PRIVILEGES ON *.* WITH GRANT OPTION`，仅本机） |
| `-KitHome` | `%USERPROFILE%\.dsh\memory` | 套件配置目录（写 `config.json` 与 `secrets\*.pw`） |
| `-NoAutostart` | 关 | 不注册登录计划任务 |
| `-ArchivePath` | 空 | 离线安装：用本地已有的官方 ZIP（仍会校验大小与 SHA-256） |
| `-Status` | — | 只做健康检查：`RUNNING, version 11.8.8-MariaDB` 或 `NOT RUNNING` |
| `-Stop` | — | 停止本实例（按数据目录里的 pid 文件；数据保留） |

## 脚本逐步做了什么（对应用户能理解的说明）

1. **下载并校验**：官方地址 `https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip`（重定向到镜像）；固定校验值——大小 **96,738,552** 字节、SHA-256 **`20871a79964e1819ddaad9247b676b9d08c958c345e5e3d4748242b2b2965ff1`**（取自官方 `sha256sums.txt`）。不符即删除并报错。缓存于 `%LOCALAPPDATA%\dsh-memory-kit\download-cache\`，不进仓库。
2. **解压**到 `-InstallDir`（已解压则跳过）。
3. **初始化数据目录**：`bin\mariadb-install-db.exe --datadir=<DataDir>`。Windows 版**不要**传 `--auth-root-authentication-method=normal`（会报 unknown variable）；已有 `mysql\` 目录则保留不动。
4. **启动**：`mariadbd.exe --basedir=… --datadir=… --port=<Port> --bind-address=127.0.0.1 --character-set-server=utf8mb4 --collation-server=utf8mb4_general_ci --pid-file=… --log-error=…`，隐藏窗口后台运行，等端口就绪（最多 60 秒）；同时生成 `start-mariadb.ps1` 启动器。
5. **建库建账号**：用 root 登录（首次 root 无密码；之后用 `secrets\mariadb-root.pw`）通过 stdin 喂 SQL（密码不出现在命令行与输出）：
   - `CREATE DATABASE dsh_memory CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`；
   - 记忆账号 `dsh_memory`@`localhost`：`SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP` ON `dsh_memory`.*；
   - 管理账号 `dsh_mem_admin`@`localhost`：`ALL PRIVILEGES ON *.* WITH GRANT OPTION`（供左侧「记忆系统管理」工作台建库/建账号/看账号列表）；
   - 首次安装同时给各 root 账号设随机密码；
   - 全部 `CREATE USER IF NOT EXISTS`，重跑不重置已有密码。
6. **写配置** `%USERPROFILE%\.dsh\memory\config.json`：`adapter:"mariadb"`、`mariadb.host:"127.0.0.1"`、`port`、`user`、`database`、`passwordEnv:""`、`passwordFile:"…\secrets\mariadb-app.pw"`、`adminUser:"dsh_mem_admin"`、`adminPasswordEnv:""`、`adminPasswordFile:"…\secrets\mariadb-admin.pw"`（环境变量优先于文件，所以受管配置把 env 名称置空，只用受限文件；想用环境变量可自行填回名称并去掉文件路径）。覆盖前自动备份为 `config.json.bak-<时间>`。**如果检测到旧 SQLite 配置与 `memory.sqlite`，脚本只提示「旧数据不会自动迁移」，不会代为迁移或删除**——之后加载 `dsh-memory-kit-migrate`。
7. **登录自启**：`Register-ScheduledTask` 注册当前用户 ONLOGON 任务 `DSH-MemoryKit-MariaDB-<Port>`，动作是隐藏运行 `start-mariadb.ps1`。失败时输出 `NOT registered (...)` 并给出手动启动命令，安装本身仍成功。
8. **健康检查**：用管理账号与记忆账号分别登录、核对版本与库存在，打印安装摘要（版本、监听地址、目录、库、账号、配置文件、密码文件路径、自启状态，**不含任何密码**）。三份密码文件：`secrets\mariadb-root.pw`、`mariadb-admin.pw`、`mariadb-app.pw`，脚本用 `icacls` 去掉继承、只授予当前用户（尽力而为）；密码为 32 位 base64url 随机串。

## 安装后确认

1. `memory_status` 应显示 `backend: mariadb · MariaDB 11.8.8-MariaDB utf8mb4/utf8mb4_general_ci (VECTOR available)`（插件加载后；首次打开时 `memory_entries`/`memory_kit_meta` 自动建表）。
2. 用户在 DSH **左侧菜单「记忆系统管理」**里应看到：`● 记忆系统在线`、`● MariaDB 11.8.8-MariaDB`、当前记忆库 `dsh_memory`，以及数据库列表、账号列表、建库/建账号表单。
3. `powershell -File <脚本路径> -Status` 输出 `RUNNING, version 11.8.8-MariaDB`。
4. **把三份技能装进 DSH 的技能目录（否则新会话的 agent 在技能目录里看不到它们）**：
   `powershell -ExecutionPolicy Bypass -File "<插件包目录>\skills\install-skills.ps1"`
   它把 `dsh-memory-kit`、本安装技能（含安装脚本）、`dsh-memory-kit-migrate` 复制到 `%USERPROFILE%\.dsh\skills\`，已存在的同名目录会先备份为 `<名字>.bak-<时间戳>`；不动别的技能。装完**新开一个会话**，agent 的技能目录里就会列出这三份技能。

## 已有 MariaDB 11.8.8 实例怎么接入（不重装）

先确认实例版本 ≥11.8（文本模式更低也可，但向量需要 11.8 LTS+）与 `utf8mb4`。两种方式：

- **工作台（推荐给用户肉眼操作）**：左侧「记忆系统管理」→ 若 config 还空，先把已有实例的 `host/port/adminUser/管理员密码文件` 写进 `config.json`（`adminPasswordFile` 指向一个只含密码的受限文件，或设环境变量 `MEMORY_KIT_MARIADB_ADMIN_PASSWORD`）→ 刷新工作台。「建立新数据库」表单一次填好：数据库名、**用户名（与库名相同，自动）**、**密码（自动生成的字母大小写+数字随机密码，可「复制密码」「重新生成」或自行修改）**、排序规则、同时建记忆表 → 提交后同时建库 + 同名专用账号（只授权这个库）+ 把密码写进 `secrets/mariadb-<账号>.pw`，**不会切换记忆库**。随后（仅当尚未绑定可用记忆库时）在数据库列表点「设为记忆库」，或在「建立数据库账号并授权」里选读写并勾选「创建后让记忆系统使用这个账号与数据库」。该流程只新建独立库与专属账号，不触碰实例里其它库。
- **已绑定保护**：只要当前已有一个在线的记忆库，工作台就不再显示任何「设为记忆库」按钮与「创建后让记忆系统使用这个账号与数据库」勾选（防误操作）；后端也会拒绝把已绑定且可用的库切到别的库（除非显式 `confirm:true`）。需要换库时先备份数据，再手工修改 `config.json` 的 `mariadb.database`。
- **直接写配置**：把 `adapter:"mariadb"`、`mariadb.host/port/user/database`、`passwordEnv` 或 `passwordFile` 写入 `~/.dsh/memory/config.json`；保证库存在、字符集 utf8mb4、账号在该库上有建表/读写权限。密钥只引用变量名或文件路径，绝不写明文密码进 `config.json`。

**红线**：不要把 `database` 指向用户既有业务库或其它插件的记忆库（例如存放生产记忆的库）；只建/用独立的记忆库与独立账号。用户要求接管旧库时先停下，另做备份与方案确认。

## 停止 / 重启 / 卸载 / 备份

- 停止：`powershell -ExecutionPolicy Bypass -File <脚本路径> -Stop`（或 `Stop-Process -Id <DataDir>\mariadbd.pid 里的进程>`，仅当它是本实例 `mariadbd`）。
- 重启：运行 `-InstallDir\start-mariadb.ps1` 即可（已在运行时会因端口占用直接跳过——先 `-Stop`）。
- 卸载：先 `-Stop` → 删除计划任务 `DSH-MemoryKit-MariaDB-<Port>`（`Unregister-ScheduledTask`）→ 删除 `-InstallDir`、`-DataDir`（**先备份数据**）；`~/.dsh/memory/secrets` 里的密码文件由用户决定是否删除。绝不删除别的 MariaDB 服务或目录。
- 备份（示意）：`<InstallDir>\bin\mariadb-dump.exe --defaults-extra-file=<临时含密码的选项文件> --single-transaction --default-character-set=utf8mb4 dsh_memory > backup.sql`，或套件自带 `memory_export({ outputPath })` 导出 JSONL（不含凭据）。
- 排障：`<DataDir>\mariadbd.err` 是服务日志；`-Status` 看是否在跑；端口被别的服务占用时换 `-Port`，不要结束别人的进程；若用户改过 root 密码导致脚本无法登录，让用户改回 `secrets\mariadb-root.pw` 的值或手动建账号后再运行脚本。

## 已验证与未验证（诚实边界，2026-12-30）

- **已验证**：MariaDB 11.8.8 官方 winx64 ZIP 在 Windows x64 上原生运行——下载、SHA-256 与大小校验、解压、`mariadb-install-db.exe` 初始化、`mariadbd.exe` 启动（`127.0.0.1`，utf8mb4）、建库建账号、`VECTOR` 读写、套件迁移与工作台管理面测试全部通过。
- **未在真实用户机器上执行过登录自启分支**：`Register-ScheduledTask` 的写法按标准 cmdlet，但本次交付验证用的是 `-NoAutostart`；首次在用户机器运行请查看输出末尾 `autostart:` 一行是否成功，失败就按提示手动运行 `start-mariadb.ps1`。
- 仅 Windows x64；Linux/飞牛 NAS 安装脚本不在本次范围。
- 不要把密码、`secrets\*.pw` 的内容贴到聊天、会话、台账或仓库。
