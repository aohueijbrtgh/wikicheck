# install-wikicheck.ps1: download any WikiCheck version from GitHub and install it into the unpacked extension folder.
#
#   powershell -ExecutionPolicy Bypass -File install-wikicheck.ps1 [version] [-Release] [-NoReload]
#
#   version   main (default) | 3 or pr3 (a pull request) | a branch name | a tag such as v2.4.7 | a commit sha
#   -Release  install the store build (no self-reload hook). Default is the dev build, which reloads itself.
#   -NoReload don't open the Wikipedia tab that tells Chrome to reload the extension.
#
# Files are only added or overwritten, never deleted, so anything else of yours in the folder stays.
# Works in Windows PowerShell 5.1 and PowerShell 7. Needs no git, node or GitHub login (the repo is public).
param(
  [Parameter(Position = 0)][string]$Version = 'main',
  [switch]$Release,
  [switch]$NoReload,
  [string]$Target = (Join-Path $env:USERPROFILE 'Downloads\wikicheck-extension'),
  [string]$Repo = 'aohueijbrtgh/wikicheck'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$utf8 = New-Object System.Text.UTF8Encoding $false
$headers = @{ 'User-Agent' = 'wikicheck-installer' }

$work = Join-Path ([IO.Path]::GetTempPath()) ('wikicheck-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  $zip = Join-Path $work 'src.zip'
  $prebuilt = $false

  # 1. Download.
  if ($Version -match '^(?i)(pr)?[#/-]?(\d+)$') {
    $n = $Matches[2]
    $pr = Invoke-RestMethod -Headers $headers "https://api.github.com/repos/$Repo/pulls/$n"
    Write-Host "PR #$n ($($pr.title)), commit $($pr.head.sha.Substring(0,7))"
    Invoke-WebRequest -UseBasicParsing -Headers $headers -OutFile $zip "https://codeload.github.com/$($pr.head.repo.full_name)/zip/$($pr.head.sha)"
  } else {
    if ($Release -and $Version -match '^v\d') {
      try {
        $rel = Invoke-RestMethod -Headers $headers "https://api.github.com/repos/$Repo/releases/tags/$Version"
        $asset = $rel.assets | Where-Object { $_.name -eq 'wikicheck-extension.zip' } | Select-Object -First 1
        if ($asset) {
          Invoke-WebRequest -UseBasicParsing -Headers $headers -OutFile $zip $asset.browser_download_url
          $prebuilt = $true
          Write-Host "Release $Version (ready-built zip)"
        }
      } catch { }
    }
    if (-not $prebuilt) {
      $got = $false
      foreach ($ref in @("refs/heads/$Version", "refs/tags/$Version", $Version)) {
        try {
          Invoke-WebRequest -UseBasicParsing -Headers $headers -OutFile $zip "https://codeload.github.com/$Repo/zip/$ref"
          $got = $true; Write-Host "Source: $Version"; break
        } catch { }
      }
      if (-not $got) { throw "Couldn't find '$Version' in $Repo (not a PR number, branch, tag or commit)." }
    }
  }

  # 2. Unpack. Source zips have one top folder; release zips don't.
  $x = Join-Path $work 'x'
  Expand-Archive -Path $zip -DestinationPath $x
  $tops = @(Get-ChildItem $x)
  $src = if (-not $prebuilt -and $tops.Count -eq 1 -and $tops[0].PSIsContainer) { $tops[0].FullName } else { $x }
  if (-not (Test-Path (Join-Path $src 'manifest.json'))) { throw 'No manifest.json in the download.' }

  # 3. Build: the same files build.sh ships, and for -Release the same dev-hook removal.
  $skipDirs = @('.git', '.github', 'dist', 'dev', 'tests', 'node_modules', 'icons/src')
  $skipFiles = @('build.sh', 'README.md', '.gitignore', 'package.json', 'package-lock.json', 'eslint.config.mjs')
  $files = Get-ChildItem -Path $src -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($src.Length).TrimStart('\', '/') -replace '\\', '/'
    $skip = ($skipFiles -contains $rel) -or ($rel -match '\.(pem|crx)$')
    foreach ($d in $skipDirs) { if ($rel -eq $d -or $rel.StartsWith("$d/")) { $skip = $true } }
    if (-not $skip) { [pscustomobject]@{ Rel = $rel; Path = $_.FullName } }
  }
  $bgPath = Join-Path $src 'background.js'
  $bg = [IO.File]::ReadAllText($bgPath)
  $hasHook = $bg -match 'devReload'
  if ($Release -and -not $prebuilt -and $hasHook) {
    $files = $files | Where-Object { $_.Rel -ne 'devreload.js' }
    $mPath = Join-Path $src 'manifest.json'
    $m = [IO.File]::ReadAllText($mPath) -replace ',\s*"devreload\.js"', '' -replace '"devreload\.js"\s*,\s*', ''
    [IO.File]::WriteAllText($mPath, $m, $utf8)
    $out = [regex]::Replace($bg, '(?ms)^[ \t]*// DEV-ONLY-START.*?// DEV-ONLY-END\r?\n', '')
    if ($out -match 'devReload') { throw 'Could not remove the dev reload hook from background.js.' }
    [IO.File]::WriteAllText($bgPath, $out, $utf8)
    $hasHook = $false
  }

  # 4. Install: copy new or changed files only.
  if (-not (Test-Path $Target)) { New-Item -ItemType Directory -Path $Target | Out-Null }
  $changed = @()
  foreach ($f in $files) {
    $dest = Join-Path $Target ($f.Rel -replace '/', '\')
    if ((Test-Path $dest) -and ((Get-FileHash $dest).Hash -eq (Get-FileHash $f.Path).Hash)) { continue }
    $dir = Split-Path $dest -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    Copy-Item -LiteralPath $f.Path -Destination $dest -Force
    $changed += $f.Rel
  }
  $ver = ([IO.File]::ReadAllText((Join-Path $Target 'manifest.json')) | ConvertFrom-Json).version
  $kind = if ($hasHook) { 'dev build' } else { 'release build' }
  Write-Host "Installed WikiCheck $ver ($kind) in $Target. $($changed.Count) file(s) changed: $($changed -join ', ')"

  # 5. Reload. A dev build already running in Chrome reloads itself when a Wikipedia page opens with its token.
  if ($NoReload -or $changed.Count -eq 0) { return }
  $token = [regex]::Match($bg, "msg\.token === '([0-9a-f]{16})'").Groups[1].Value
  if ($hasHook -and $token) {
    $url = "https://en.wikipedia.org/wiki/Wikipedia#wikicheck-reload-$token"
    $chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
                "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
                "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($chrome) { Start-Process $chrome $url } else { Start-Process $url }
    Write-Host 'Asked Chrome to reload WikiCheck. If the version in the popup did not change, the build running before had no reload hook: click reload once on chrome://extensions.'
  } else {
    Write-Host 'Release builds cannot reload themselves: click reload on WikiCheck at chrome://extensions.'
  }
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
