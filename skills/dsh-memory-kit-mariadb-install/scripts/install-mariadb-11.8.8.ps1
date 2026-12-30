#requires -Version 5.1
<#
.SYNOPSIS
  Install or health-check a local MariaDB 11.8.8 instance for dsh-memory-kit on Windows.

.DESCRIPTION
  Downloads the official MariaDB 11.8.8 winx64 ZIP (or uses -ArchivePath), verifies its
  SHA-256, extracts it, initializes a private data directory, starts mariadbd bound to
  127.0.0.1 on the chosen port, creates a utf8mb4 database plus a dedicated app account
  and an admin account (one 'localhost' entry each; the server resolves 127.0.0.1 back to
  localhost), stores randomly generated passwords in restricted files under the memory
  home, and writes adapter=mariadb into the kit config.

  Passwords are never printed. Use -Status to check the instance and -Stop to stop it.
  This script never touches an existing database server on another port and never drops
  anything. Re-running it is safe: existing data files, config and accounts are kept.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-mariadb-11.8.8.ps1
  powershell -ExecutionPolicy Bypass -File .\install-mariadb-11.8.8.ps1 -Status
  powershell -ExecutionPolicy Bypass -File .\install-mariadb-11.8.8.ps1 -Stop
  powershell -ExecutionPolicy Bypass -File .\install-mariadb-11.8.8.ps1 -Port 3308 -NoAutostart -ArchivePath C:\path\mariadb-11.8.8-winx64.zip

.NOTES
  Messages are ASCII English on purpose so the script behaves identically in Windows
  PowerShell 5.1 and PowerShell 7 regardless of file encoding.
#>
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'dsh-memory-kit\mariadb'),
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'dsh-memory-kit\mariadb-data'),
  [ValidateRange(1024, 65535)]
  [int]$Port = 3307,
  [string]$Database = 'dsh_memory',
  [string]$DbUser = 'dsh_memory',
  [string]$AdminUser = 'dsh_mem_admin',
  [string]$KitHome = (Join-Path $env:USERPROFILE '.dsh\memory'),
  [switch]$NoAutostart,
  [switch]$Status,
  [switch]$Stop,
  [string]$ArchivePath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$Version = '11.8.8'
# Both sources serve the identical official archive; the SHA-256 below is pinned
# from https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/sha256sums.txt
$ZipUrls = @(
  'https://mirrors.huaweicloud.com/mariadb/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip',
  'https://archive.mariadb.org/mariadb-11.8.8/winx64-packages/mariadb-11.8.8-winx64.zip'
)
$ZipSize = 96738552
$ZipSha256 = '20871a79964e1819ddaad9247b676b9d08c958c345e5e3d4748242b2b2965ff1'
$TaskName = "DSH-MemoryKit-MariaDB-$Port"

function Write-Step([int]$Number, [int]$Total, [string]$Message) {
  Write-Host ("[{0}/{1}] {2}" -f $Number, $Total, $Message)
}
function Fail([string]$Message) {
  Write-Host ("ERROR: " + $Message) -ForegroundColor Red
  exit 1
}
function Test-TcpPort([string]$TargetHost, [int]$TargetPort) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
    if ($async.AsyncWaitHandle.WaitOne(400)) {
      $client.EndConnect($async)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}
function New-RandomSecret([int]$Length = 32) {
  $bytes = New-Object byte[] 48
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $text = [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')
  return $text.Substring(0, $Length)
}
function Write-SecretFile([string]$Path, [string]$Value) {
  $dir = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Value, $enc)
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & icacls.exe $Path /inheritance:r /grant:r "$($env:USERNAME):F" 2>&1 | Out-Null
  } catch { } finally { $ErrorActionPreference = $prevEap }
}
function Read-PlainSecret([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  return ([System.IO.File]::ReadAllText($Path).Trim())
}
function Get-SafeName([string]$Value, [string]$Label, [string]$Pattern = '^[A-Za-z0-9_]{1,64}$') {
  if ($Value -notmatch $Pattern) { Fail ("$Label may only contain letters, digits and underscores (max 64): got '" + $Value + "'") }
  return $Value
}
function Invoke-Client([string]$Exe, [string]$DefaultsFile, [string[]]$ClientArgs) {
  $all = @("--defaults-extra-file=$DefaultsFile", '--default-character-set=utf8mb4', '--batch', '--raw') + $ClientArgs
  # Windows PowerShell 5.1 turns redirected native stderr into terminating errors when
  # ErrorActionPreference is Stop, so relax it around native calls and check $LASTEXITCODE.
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & $Exe @all 2>&1 } finally { $ErrorActionPreference = $prevEap }
  return @{ Code = $LASTEXITCODE; Output = ($output | Out-String) }
}

$mariadbExe = Join-Path $InstallDir 'bin\mariadb.exe'
$mariadbdExe = Join-Path $InstallDir 'bin\mariadbd.exe'
$installDbExe = Join-Path $InstallDir 'bin\mariadb-install-db.exe'
$pidFile = Join-Path $DataDir 'mariadbd.pid'
$logFile = Join-Path $DataDir 'mariadbd.err'
$secretsDir = Join-Path $KitHome 'secrets'
$rootPwFile = Join-Path $secretsDir 'mariadb-root.pw'
$adminPwFile = Join-Path $secretsDir 'mariadb-admin.pw'
$appPwFile = Join-Path $secretsDir 'mariadb-app.pw'
$configFile = Join-Path $KitHome 'config.json'
$launcherPath = Join-Path $InstallDir 'start-mariadb.ps1'

# ---------------------------------------------------------------- -Stop / -Status
if ($Stop) {
  if (-not (Test-Path -LiteralPath $pidFile)) { Write-Host 'No pid file found; nothing to stop.'; exit 0 }
  $serverPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$serverPid)
  $proc = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -eq 'mariadbd') {
    Stop-Process -Id $serverPid -Force
    Start-Sleep -Milliseconds 800
    Write-Host ("Stopped mariadbd (pid {0}). Data is kept in {1}" -f $serverPid, $DataDir)
  } else {
    Write-Host 'The recorded process is not running.'
  }
  exit 0
}

if ($Status) {
  if (-not (Test-TcpPort '127.0.0.1' $Port)) { Write-Host ("MariaDB on 127.0.0.1:{0}: NOT RUNNING" -f $Port); exit 1 }
  if (-not (Test-Path -LiteralPath $mariadbExe)) { Write-Host ("MariaDB on 127.0.0.1:{0}: port is open, but {1} is missing" -f $Port, $mariadbExe); exit 1 }
  $cnf = Join-Path $env:TEMP ("mk-mdb-status-" + [guid]::NewGuid().ToString('N') + '.cnf')
  try {
    $lines = @('[client]', 'host=127.0.0.1', "port=$Port", "user=$AdminUser")
    if (Test-Path -LiteralPath $adminPwFile) { $lines += ("password=" + (Read-PlainSecret $adminPwFile)) }
    [System.IO.File]::WriteAllText($cnf, ($lines -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
    $res = Invoke-Client $mariadbExe $cnf @('-N', '-B', '-e', 'SELECT VERSION()')
    if ($res.Code -ne 0) { Write-Host ("MariaDB on 127.0.0.1:{0}: port open, health query failed: {1}" -f $Port, $res.Output.Trim()); exit 1 }
    Write-Host ("MariaDB on 127.0.0.1:{0}: RUNNING, version {1}" -f $Port, $res.Output.Trim())
    exit 0
  } finally {
    Remove-Item -LiteralPath $cnf -Force -ErrorAction SilentlyContinue
  }
}

# ---------------------------------------------------------------- preflight
if ($env:OS -ne 'Windows_NT') { Fail 'This script supports Windows only.' }
if (-not [Environment]::Is64BitOperatingSystem) { Fail 'A 64-bit Windows installation is required.' }
$Database = Get-SafeName $Database 'Database name'
$DbUser = Get-SafeName $DbUser 'App account name' '^[A-Za-z0-9_]{1,48}$'
$AdminUser = Get-SafeName $AdminUser 'Admin account name' '^[A-Za-z0-9_]{1,48}$'
if ($DbUser -eq $AdminUser) { Fail 'DbUser and AdminUser must be different accounts.' }
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)
$KitHome = [System.IO.Path]::GetFullPath($KitHome)

Write-Step 1 8 'Downloading / verifying the official MariaDB 11.8.8 winx64 package'
$cacheDir = Join-Path $env:LOCALAPPDATA 'dsh-memory-kit\download-cache'
if (-not (Test-Path -LiteralPath $cacheDir)) { New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null }
$zipPath = Join-Path $cacheDir "mariadb-$Version-winx64.zip"
$zipToUse = $zipPath
if ($ArchivePath) {
  if (-not (Test-Path -LiteralPath $ArchivePath)) { Fail ("ArchivePath not found: " + $ArchivePath) }
  $zipToUse = [System.IO.Path]::GetFullPath($ArchivePath)
}
function Assert-ZipHash([string]$File) {
  $item = Get-Item -LiteralPath $File
  if ($item.Length -ne $ZipSize) { return "size $($item.Length) != $ZipSize" }
  $hash = (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne $ZipSha256) { return "sha256 $hash != $ZipSha256" }
  return ''
}
if (-not (Test-Path -LiteralPath $zipToUse) -or (Assert-ZipHash $zipToUse)) {
  if ($ArchivePath) { Fail ((Assert-ZipHash $zipToUse) + " for " + $zipToUse) }
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  $downloaded = $false
  $lastProblem = ''
  foreach ($sourceUrl in $ZipUrls) {
    Write-Host ("        downloading " + $sourceUrl)
    if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue }
    $fetchOk = $false
    if ($curl) {
      & curl.exe -L --fail -sS --retry 2 --connect-timeout 20 -o $zipPath $sourceUrl
      $fetchOk = ($LASTEXITCODE -eq 0)
    } else {
      try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $sourceUrl -OutFile $zipPath -UseBasicParsing
        $fetchOk = $true
      } catch { $fetchOk = $false }
    }
    if ($fetchOk -and (Test-Path -LiteralPath $zipPath)) {
      $problem = Assert-ZipHash $zipPath
      if (-not $problem) { $downloaded = $true; break }
      $lastProblem = $problem
    } else {
      $lastProblem = 'download failed'
    }
  }
  if (-not $downloaded) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    Fail ("Downloaded package failed verification: " + $lastProblem)
  }
  $zipToUse = $zipPath
}
$verified = Assert-ZipHash $zipToUse
if ($verified) { Fail ("Package verification failed: " + $verified) }
Write-Host ("        verified: {0} bytes, sha256 {1}" -f $ZipSize, $ZipSha256)

Write-Step 2 8 'Extracting MariaDB 11.8.8'
if (-not (Test-Path -LiteralPath $mariadbdExe)) {
  $tmpExtract = Join-Path $env:TEMP ("mk-mariadb-extract-" + [guid]::NewGuid().ToString('N'))
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipToUse, $tmpExtract)
  try {
    $inner = Get-ChildItem -LiteralPath $tmpExtract -Directory | Select-Object -First 1
    if (-not $inner -or -not (Test-Path -LiteralPath (Join-Path $inner.FullName 'bin\mariadbd.exe'))) { Fail 'Unexpected archive layout (bin\mariadbd.exe not found).' }
    if (Test-Path -LiteralPath $InstallDir) { Remove-Item -LiteralPath $InstallDir -Recurse -Force }
    $parent = Split-Path -Parent $InstallDir
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Move-Item -LiteralPath $inner.FullName -Destination $InstallDir
  } finally {
    Remove-Item -LiteralPath $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue
  }
} else {
  Write-Host ("        already extracted: " + $InstallDir)
}

Write-Step 3 8 'Initializing the data directory'
if (-not (Test-Path -LiteralPath $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
if (-not (Test-Path -LiteralPath (Join-Path $DataDir 'mysql'))) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $installDbExe "--datadir=$DataDir" 2>&1 | ForEach-Object { Write-Host ("        " + $_) } } finally { $ErrorActionPreference = $prevEap }
  if ($LASTEXITCODE -ne 0) { Fail ("mariadb-install-db failed with exit code " + $LASTEXITCODE) }
  Write-Host ("        initialized: " + $DataDir)
} else {
  Write-Host ("        existing data directory kept: " + $DataDir)
}

Write-Step 4 8 ("Starting mariadbd on 127.0.0.1:{0} (local-only)" -f $Port)
$alreadyRunning = $false
if (Test-TcpPort '127.0.0.1' $Port) {
  if (Test-Path -LiteralPath $pidFile) {
    $existingPid = 0
    [void][int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$existingPid)
    $existing = Get-Process -Id $existingPid -ErrorAction SilentlyContinue
    if ($existing -and $existing.ProcessName -eq 'mariadbd') { $alreadyRunning = $true }
  }
  if (-not $alreadyRunning) { Fail ("Port $Port is already used by another service. Pick a free port with -Port (for example 3308).") }
}
if (-not $alreadyRunning) {
  $serverArgs = @(
    "--basedir=$InstallDir",
    "--datadir=$DataDir",
    "--port=$Port",
    '--bind-address=127.0.0.1',
    '--character-set-server=utf8mb4',
    '--collation-server=utf8mb4_general_ci',
    "--pid-file=$pidFile",
    "--log-error=$logFile"
  )
  Start-Process -FilePath $mariadbdExe -ArgumentList $serverArgs -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while (-not (Test-TcpPort '127.0.0.1' $Port)) {
    if ((Get-Date) -gt $deadline) { Fail ("mariadbd did not open port $Port within 60s. Check " + $logFile) }
    Start-Sleep -Milliseconds 400
  }
  Write-Host '        server is accepting connections'
} else {
  Write-Host '        this instance is already running'
}
$launcherText = @(
  '# Starts the dsh-memory-kit MariaDB 11.8.8 instance in the background (generated by install-mariadb-11.8.8.ps1).',
  "`$serverArgs = @('--basedir=$($InstallDir -replace "'", "''")', '--datadir=$($DataDir -replace "'", "''")', '--port=$Port', '--bind-address=127.0.0.1', '--character-set-server=utf8mb4', '--collation-server=utf8mb4_general_ci', '--pid-file=$($pidFile -replace "'", "''")', '--log-error=$($logFile -replace "'", "''")')",
  "Start-Process -FilePath '$($mariadbdExe -replace "'", "''")' -ArgumentList `$serverArgs -WindowStyle Hidden"
) -join "`r`n"
[System.IO.File]::WriteAllText($launcherPath, $launcherText, (New-Object System.Text.UTF8Encoding($true)))

Write-Step 5 8 'Creating the utf8mb4 database and accounts (passwords are never printed)'
$firstRun = -not (Test-Path -LiteralPath $rootPwFile)
$rootPw = Read-PlainSecret $rootPwFile
if (-not $rootPw) { $rootPw = New-RandomSecret 32; Write-SecretFile $rootPwFile $rootPw }
$adminPw = Read-PlainSecret $adminPwFile
if (-not $adminPw) { $adminPw = New-RandomSecret 32; Write-SecretFile $adminPwFile $adminPw }
$appPw = Read-PlainSecret $appPwFile
if (-not $appPw) { $appPw = New-RandomSecret 32; Write-SecretFile $appPwFile $appPw }

$loginCnf = Join-Path $env:TEMP ("mk-mdb-login-" + [guid]::NewGuid().ToString('N') + '.cnf')
$cnfLines = @('[client]', 'host=127.0.0.1', "port=$Port", 'user=root')
if (-not $firstRun) { $cnfLines += ("password=" + $rootPw) }
[System.IO.File]::WriteAllText($loginCnf, ($cnfLines -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
try {
  $hostQuery = Invoke-Client $mariadbExe $loginCnf @('-N', '-B', '-e', "SELECT Host FROM mysql.user WHERE User='root'")
  if ($hostQuery.Code -ne 0) { Fail ("Could not log in as root. If you changed the root password yourself, restore " + $rootPwFile + " or create the accounts manually. Detail: " + $hostQuery.Output.Trim()) }
  $rootHosts = @()
  foreach ($line in ($hostQuery.Output -split "`r?`n")) {
    $h = $line.Trim()
    if ($h -and $h -notmatch '^Host$') { $rootHosts += $h }
  }
  if ($rootHosts.Count -eq 0) { $rootHosts = @('localhost') }
  $sql = @()
  $sql += "CREATE DATABASE IF NOT EXISTS ``$Database`` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;"
  # One entry per account: with the default skip_name_resolve=0 a TCP client on 127.0.0.1
  # resolves back to localhost and matches these 'localhost' accounts.
  $h = 'localhost'
  $sql += "CREATE USER IF NOT EXISTS '$DbUser'@'$h' IDENTIFIED BY '$appPw';"
  $sql += "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP ON ``$Database``.* TO '$DbUser'@'$h';"
  $sql += "CREATE USER IF NOT EXISTS '$AdminUser'@'$h' IDENTIFIED BY '$adminPw';"
  $sql += "GRANT ALL PRIVILEGES ON *.* TO '$AdminUser'@'$h' WITH GRANT OPTION;"
  if ($firstRun) {
    foreach ($h in $rootHosts) { $sql += "ALTER USER 'root'@'$h' IDENTIFIED BY '$rootPw';" }
  }
  $sql += 'FLUSH PRIVILEGES;'
  $sqlFile = Join-Path $env:TEMP ("mk-mdb-setup-" + [guid]::NewGuid().ToString('N') + '.sql')
  [System.IO.File]::WriteAllText($sqlFile, ($sql -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
  try {
    # Feed the SQL through stdin so passwords never appear on the command line.
    $feed = [System.IO.File]::ReadAllText($sqlFile)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $feed | & $mariadbExe "--defaults-extra-file=$loginCnf" '--default-character-set=utf8mb4' --batch 2>&1 | Out-Null } finally { $ErrorActionPreference = $prevEap }
    $sqlExit = $LASTEXITCODE
    if ($sqlExit -ne 0) { Fail ("Account/database setup failed (exit code $sqlExit). Root password file kept at $rootPwFile") }
  } finally {
    Remove-Item -LiteralPath $sqlFile -Force -ErrorAction SilentlyContinue
  }
} finally {
  Remove-Item -LiteralPath $loginCnf -Force -ErrorAction SilentlyContinue
}

Write-Step 6 8 'Writing the dsh-memory-kit configuration (adapter=mariadb)'
if (-not (Test-Path -LiteralPath $KitHome)) { New-Item -ItemType Directory -Force -Path $KitHome | Out-Null }
$cfg = $null
if (Test-Path -LiteralPath $configFile) {
  $rawText = [System.IO.File]::ReadAllText($configFile).TrimStart([char]0xFEFF)
  try { $cfg = $rawText | ConvertFrom-Json } catch { Fail ("Existing config.json is not valid JSON: " + $configFile + " - fix or move it first.") }
  Copy-Item -LiteralPath $configFile -Destination ($configFile + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force
  $adapterProp = $cfg.PSObject.Properties['adapter']
  if ($adapterProp -and $adapterProp.Value -eq 'sqlite' -and (Test-Path -LiteralPath (Join-Path $KitHome 'memory.sqlite'))) {
    Write-Host '        NOTE: existing SQLite config/data detected. Old rows are NOT copied automatically; load skill dsh-memory-kit-migrate afterwards.'
  }
} else {
  $cfg = [pscustomobject]@{}
}
function Set-Prop($Object, [string]$Name, $Value) {
  $prop = $Object.PSObject.Properties[$Name]
  if ($prop) { $prop.Value = $Value } else { $Object | Add-Member -NotePropertyName $Name -NotePropertyValue $Value }
}
Set-Prop $cfg 'adapter' 'mariadb'
if (-not $cfg.PSObject.Properties['mariadb'] -or -not $cfg.mariadb) { Set-Prop $cfg 'mariadb' ([pscustomobject]@{}) }
Set-Prop $cfg.mariadb 'host' '127.0.0.1'
Set-Prop $cfg.mariadb 'port' $Port
Set-Prop $cfg.mariadb 'user' $DbUser
Set-Prop $cfg.mariadb 'database' $Database
Set-Prop $cfg.mariadb 'passwordEnv' ''
Set-Prop $cfg.mariadb 'passwordFile' $appPwFile
Set-Prop $cfg.mariadb 'adminUser' $AdminUser
Set-Prop $cfg.mariadb 'adminPasswordEnv' ''
Set-Prop $cfg.mariadb 'adminPasswordFile' $adminPwFile
$json = $cfg | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText($configFile, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("        wrote " + $configFile)

Write-Step 7 8 'Configuring start at logon'
$autostartText = 'disabled (-NoAutostart)'
if (-not $NoAutostart) {
  try {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"" + $launcherPath + "`"")
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User ($env:USERDOMAIN + '\' + $env:USERNAME)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Description 'Start the dsh-memory-kit MariaDB 11.8.8 instance at logon' -Force | Out-Null
    $autostartText = "scheduled task '$TaskName' at logon (current user)"
  } catch {
    $autostartText = 'NOT registered (' + $_.Exception.Message + '); start it with: powershell -File "' + $launcherPath + '"'
  }
}
Write-Host ("        " + $autostartText)

Write-Step 8 8 'Health check'
$healthCnf = Join-Path $env:TEMP ("mk-mdb-health-" + [guid]::NewGuid().ToString('N') + '.cnf')
[System.IO.File]::WriteAllText($healthCnf, (@('[client]', 'host=127.0.0.1', "port=$Port", "user=$AdminUser", ("password=" + $adminPw)) -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
try {
  $ver = Invoke-Client $mariadbExe $healthCnf @('-N', '-B', '-e', 'SELECT VERSION()')
  if ($ver.Code -ne 0) { Fail ("Admin login failed after setup: " + $ver.Output.Trim()) }
  $dbCheck = Invoke-Client $mariadbExe $healthCnf @('-N', '-B', '-e', "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$Database'")
  if ($dbCheck.Output.Trim() -ne '1') { Fail ("Database $Database was not created") }
  $appCnf = Join-Path $env:TEMP ("mk-mdb-app-" + [guid]::NewGuid().ToString('N') + '.cnf')
  [System.IO.File]::WriteAllText($appCnf, (@('[client]', 'host=127.0.0.1', "port=$Port", "user=$DbUser", ("password=" + $appPw)) -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
  try {
    $appVer = Invoke-Client $mariadbExe $appCnf @('-N', '-B', '-e', 'SELECT DATABASE(), COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=DATABASE()')
    if ($appVer.Code -ne 0) { Fail ("App account login failed: " + $appVer.Output.Trim()) }
  } finally { Remove-Item -LiteralPath $appCnf -Force -ErrorAction SilentlyContinue }
  Write-Host ''
  Write-Host '==================== dsh-memory-kit MariaDB 11.8.8 installed ===================='
  Write-Host ("  server version : " + $ver.Output.Trim())
  Write-Host ("  listening on   : 127.0.0.1:$Port (local only)")
  Write-Host ("  program dir    : " + $InstallDir)
  Write-Host ("  data dir       : " + $DataDir)
  Write-Host ("  database       : " + $Database + " (utf8mb4 / utf8mb4_general_ci)")
  Write-Host ("  app account    : " + $DbUser + "@localhost")
  Write-Host ("  admin account  : " + $AdminUser + " (for the Memory System workbench)")
  Write-Host ("  kit config     : " + $configFile + " (adapter=mariadb)")
  Write-Host ("  password files : " + $secretsDir + "\mariadb-{root,admin,app}.pw (readable by current user only; never printed)")
  Write-Host ("  autostart      : " + $autostartText)
  Write-Host ("  stop           : powershell -ExecutionPolicy Bypass -File `"" + $PSCommandPath + "`" -Stop")
  Write-Host ("  status         : powershell -ExecutionPolicy Bypass -File `"" + $PSCommandPath + "`" -Status")
  Write-Host '================================================================================='
  Write-Host 'Next: open the DSH left menu "Memory System" workbench to see the memory system and the database, or simply keep talking - memory_* tools now use MariaDB.'
  exit 0
} finally {
  Remove-Item -LiteralPath $healthCnf -Force -ErrorAction SilentlyContinue
}
