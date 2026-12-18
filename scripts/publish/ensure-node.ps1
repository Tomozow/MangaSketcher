#Requires -Version 5.1
param(
  [switch]$Probe,
  [switch]$Download,
  [string]$OutFile
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# First-run Node for the published ZIP. Tracks Node 22 LTS (nodejs.org/dist/latest-v22.x).
$DistBase = 'https://nodejs.org/dist/latest-v22.x'
$MinMajor = 20

function Write-NodePath([string]$Exe, [string]$PathFile) {
  if (-not $PathFile) { return }
  $dir = Split-Path -Parent $PathFile
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  [System.IO.File]::WriteAllText($PathFile, $Exe, [System.Text.UTF8Encoding]::new($false))
}

function Get-CpuFlavor {
  $arch = [string]$env:PROCESSOR_ARCHITECTURE
  if ($env:PROCESSOR_ARCHITEW6432) {
    $arch = [string]$env:PROCESSOR_ARCHITEW6432
  }
  switch ($arch.ToUpperInvariant()) {
    'ARM64' { return 'win-arm64' }
    'AMD64' { return 'win-x64' }
    'X86' { return 'win-x86' }
    default { return 'win-x64' }
  }
}

function Test-NodeMajor([string]$NodeExe) {
  if (-not (Test-Path -LiteralPath $NodeExe)) { return $false }
  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $NodeExe
    $psi.Arguments = '-p process.versions.node'
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $out = $p.StandardOutput.ReadToEnd().Trim()
    if (-not $p.WaitForExit(8000)) {
      try { $p.Kill() } catch { }
      return $false
    }
    if ($p.ExitCode -ne 0) { return $false }
    $major = 0
    if ($out -match '^(\d+)\.') { $major = [int]$Matches[1] }
    return $major -ge $MinMajor
  } catch {
    return $false
  }
}

function Find-PathNode {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  $src = [string]$cmd.Source
  if ($src -and (Test-NodeMajor $src)) { return $src }
  return $null
}

function Find-BundledNode([string]$RuntimeRoot) {
  if (-not (Test-Path -LiteralPath $RuntimeRoot)) { return $null }
  $hit = Get-ChildItem -LiteralPath $RuntimeRoot -Filter node.exe -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.DirectoryName -notmatch '\\node_modules\\' } |
    Select-Object -First 1
  if ($null -eq $hit) { return $null }
  if (Test-NodeMajor $hit.FullName) { return $hit.FullName }
  return $null
}

function Enable-Tls12 {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch { }
}

function Get-DistZipMeta([string]$Flavor) {
  Enable-Tls12
  $sumsUrl = "$DistBase/SHASUMS256.txt"
  $wc = New-Object System.Net.WebClient
  try {
    $text = $wc.DownloadString($sumsUrl)
  } finally {
    $wc.Dispose()
  }
  $escaped = [regex]::Escape($Flavor)
  $m = [regex]::Match($text, "(?m)^([a-f0-9]{64})\s+(node-v[\d.]+-$escaped\.zip)\s*$")
  if (-not $m.Success) {
    throw "SHASUMS256.txt に $Flavor の zip が見つかりません。"
  }
  return @{
    Hash = $m.Groups[1].Value
    File = $m.Groups[2].Value
    Url  = "$DistBase/$($m.Groups[2].Value)"
  }
}

function Install-OfficialNode([string]$RuntimeRoot) {
  $flavor = Get-CpuFlavor
  Write-Host 'MangaSketcher'
  Write-Host 'Node.js 22 を公式サイトから取得します（初回のみ・zip 約 36 MB）。'
  Write-Host ''

  $meta = Get-DistZipMeta $flavor
  Write-Host $meta.Url
  New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null
  $zipPath = Join-Path $RuntimeRoot $meta.File
  if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
  }

  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (Test-Path -LiteralPath $curl) {
    & $curl -L --fail --progress-bar -o $zipPath $meta.Url
    if ($LASTEXITCODE -ne 0) {
      throw "curl が失敗しました (exit $LASTEXITCODE)。"
    }
  } else {
    Enable-Tls12
    Write-Host 'curl.exe が無いので WebClient で取得します（進捗なし）。'
    $wc = New-Object System.Net.WebClient
    try {
      $wc.DownloadFile($meta.Url, $zipPath)
    } finally {
      $wc.Dispose()
    }
  }

  Write-Host 'SHA256 を確認しています...'
  $actual = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $meta.Hash.ToLowerInvariant()) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    throw 'ダウンロードした zip の SHA256 が一致しません。'
  }

  Write-Host '展開しています...'
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (Test-Path -LiteralPath $tar) {
    & $tar -xf $zipPath -C $RuntimeRoot
    if ($LASTEXITCODE -ne 0) {
      throw "tar 展開に失敗しました (exit $LASTEXITCODE)。"
    }
  } else {
    $ProgressPreference = 'SilentlyContinue'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $RuntimeRoot -Force
  }
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue

  $exe = Find-BundledNode $RuntimeRoot
  if (-not $exe) {
    throw '展開後に node.exe が見つかりません。'
  }
  Write-Host "準備できました: $exe"
  return $exe
}

$appRoot = Split-Path -Parent $PSCommandPath
if (-not $appRoot) { $appRoot = $PSScriptRoot }
$runtimeRoot = Join-Path $appRoot 'runtime'
if (-not $OutFile) {
  $OutFile = Join-Path $runtimeRoot 'node-path.txt'
}

try {
  if ($Download) {
    $installed = Install-OfficialNode $runtimeRoot
    Write-NodePath $installed $OutFile
    exit 0
  }

  $bundled = Find-BundledNode $runtimeRoot
  if ($bundled) {
    Write-NodePath $bundled $OutFile
    exit 0
  }

  $fromPath = Find-PathNode
  if ($fromPath) {
    Write-NodePath $fromPath $OutFile
    exit 0
  }

  if ($Probe) {
    exit 2
  }

  $installed = Install-OfficialNode $runtimeRoot
  Write-NodePath $installed $OutFile
  exit 0
} catch {
  Write-Host ''
  Write-Host 'Node.js を自動準備できませんでした。'
  Write-Host $_.Exception.Message
  Write-Host ''
  Write-Host 'インターネット接続を確認するか、https://nodejs.org から LTS（20 以上）を入れて、MangaSketcher.exe を再度開いてください。'
  exit 1
}
