# Installs the dsh-memory-kit agent skills into the DSH skills directory, so that the agent in a
# new DSH session can find them in its skill catalog (they are NOT auto-registered by DSH just
# because the plugin bundle is installed).
#
#   powershell -ExecutionPolicy Bypass -File "<plugin dir>\skills\install-skills.ps1"
#
# Options:
#   -TargetDir <dir>   where DSH looks for skills (default: %USERPROFILE%\.dsh\skills)
#   -SourceDir <dir>   the "skills" folder that ships with the plugin (default: this script's folder)
#
# Existing folders with the same name are first renamed to "<name>.bak-<timestamp>" (backup),
# then the shipped versions are copied in. Nothing else in the target directory is touched.
param(
  [string]$TargetDir = '',
  [string]$SourceDir = ''
)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($TargetDir)) { $TargetDir = Join-Path $env:USERPROFILE '.dsh\skills' }
if ([string]::IsNullOrWhiteSpace($SourceDir)) { $SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$SkillNames = @('dsh-memory-kit', 'dsh-memory-kit-mariadb-install', 'dsh-memory-kit-migrate')

if (-not (Test-Path -LiteralPath $SourceDir)) { Write-Output ("ERROR: source folder not found: " + $SourceDir); exit 1 }
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$copied = 0

foreach ($name in $SkillNames) {
  $src = Join-Path $SourceDir $name
  if (-not (Test-Path -LiteralPath (Join-Path $src 'SKILL.md'))) {
    Write-Output ("SKIP   {0} (SKILL.md not found under {1})" -f $name, $src)
    continue
  }
  $dst = Join-Path $TargetDir $name
  if (Test-Path -LiteralPath $dst) {
    $bak = "$dst.bak-$stamp"
    Move-Item -LiteralPath $dst -Destination $bak
    Write-Output ("BACKUP {0} -> {1}" -f $name, (Split-Path -Leaf $bak))
  }
  Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
  $copied++
  Write-Output ("COPIED {0} -> {1}" -f $name, $dst)
}

Write-Output ("DONE   {0} skill(s) installed into {1}" -f $copied, $TargetDir)
Write-Output 'Open a NEW DSH session (the skill catalog is built at session start) and the agent will see:'
Write-Output '  dsh-memory-kit   dsh-memory-kit-mariadb-install   dsh-memory-kit-migrate'
