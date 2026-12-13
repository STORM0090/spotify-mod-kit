# Spotify Mod Kit: installer, re-patcher and manager for a Spicetify + Spicy Lyrics setup.
# GUI:      double-click "Spotify Mod Kit.cmd"
# Headless: powershell -ExecutionPolicy Bypass -File SpotifyModKit.ps1 -Action <status|install|repair|check-repair|uninstall|block-updates|unblock-updates|autorepair-on|autorepair-off|capture|diagnostics|set-key>
param([string]$Action = 'gui', [string]$Value = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Kit       = Split-Path -Parent $MyInvocation.MyCommand.Path
$KitExt    = Join-Path $Kit 'extensions'
$LogDir    = Join-Path $Kit 'logs'
$LogFile   = Join-Path $LogDir 'kit.log'
$SettingsF = Join-Path $Kit 'settings.json'
$Spotify   = Join-Path $env:APPDATA 'Spotify'
$SpotExe   = Join-Path $Spotify 'Spotify.exe'
$Prefs     = Join-Path $Spotify 'prefs'
$SpiceDir  = Join-Path $env:LOCALAPPDATA 'spicetify'
$SpiceExe  = Join-Path $SpiceDir 'spicetify.exe'
$SpiceCfg  = Join-Path $env:APPDATA 'spicetify\config-xpui.ini'
$ExtDir    = Join-Path $env:APPDATA 'spicetify\Extensions'
$UpdateDir = Join-Path $env:LOCALAPPDATA 'Spotify\Update'
$TaskName  = 'SpotifyModKit AutoRepair'
$KeyHolder = '__YOUTUBE_API_KEY__'

# Order matters: the LRCLIB bridge must load before Spicy Lyrics.
$OwnExt    = @('spicy-lrclib-bridge.js','slt-defaults.js','spotify-ui-fixes.js','auto-romanize.js','music-video-bg.js')
$RemoteExt = [ordered]@{
  'spicy-lyrics.mjs'          = 'https://raw.githubusercontent.com/Spikerko/spicy-lyrics/main/builds/spicy-lyrics.mjs'
  'spicy-lyric-translater.js' = 'https://raw.githubusercontent.com/7xeh/SpicyLyricTranslator/main/loader/SLT-loader.js'
}
$AllExt    = $OwnExt + @($RemoteExt.Keys)

New-Item -ItemType Directory -Force $LogDir | Out-Null

function Log([string]$t, [string]$lvl = 'info') {
  $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $lvl, $t
  # The GUI may be reading the log at the same moment: retry, never fail the action over logging.
  for ($i = 0; $i -lt 6; $i++) {
    try { [IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, (New-Object Text.UTF8Encoding $false)); break }
    catch { Start-Sleep -Milliseconds 120 }
  }
  Write-Host $line
}

function Get-Settings {
  $s = @{ youtubeKey = ''; autoRepair = $false }
  if (Test-Path $SettingsF) {
    try { $j = Get-Content $SettingsF -Raw -Encoding UTF8 | ConvertFrom-Json; foreach ($p in $j.PSObject.Properties) { $s[$p.Name] = $p.Value } } catch {}
  }
  return $s
}
function Save-Settings($s) { ($s | ConvertTo-Json) | Set-Content -Path $SettingsF -Encoding UTF8 }

function Invoke-Spice {
  param([Parameter(ValueFromRemainingArguments = $true)]$Args2)
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $out = & $SpiceExe @Args2 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
  $ErrorActionPreference = $old
  foreach ($l in $out) { $c = ($l -replace '\x1b\[[0-9;]*m', '').Trim(); if ($c -and $c -notmatch '^[-\\|/] |RemoteException|Run "spicetify apply"|\[\d+/\d+\]|\d+%\s*\|') { Log "spicetify: $c" } }
  return $code
}

function Stop-Spotify { Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2; Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 1 }
function Start-Spotify { if (Test-Path $SpotExe) { Start-Process $SpotExe } }

function Get-UpdatesBlocked {
  if (-not (Test-Path $UpdateDir)) { return $false }
  try {
    $acl = Get-Acl $UpdateDir
    foreach ($r in $acl.Access) { if ($r.AccessControlType -eq 'Deny' -and -not $r.IsInherited -and ($r.FileSystemRights.ToString() -match 'Write')) { return $true } }
  } catch {}
  return $false
}

function Get-ExpectedExtContent($name) {
  $src = Join-Path $KitExt $name
  if (-not (Test-Path $src)) { return $null }
  $txt = [IO.File]::ReadAllText($src)
  if ($name -eq 'music-video-bg.js') { $txt = $txt.Replace($KeyHolder, [string](Get-Settings).youtubeKey) }
  return $txt
}

function Get-Status {
  $st = [ordered]@{}
  $st.kitVersion       = [string](Get-Content (Join-Path $Kit 'VERSION') -ErrorAction SilentlyContinue | Select-Object -First 1)
  $st.storeSpotify     = [bool](Get-AppxPackage -Name 'SpotifyAB.SpotifyMusic' -ErrorAction SilentlyContinue)
  $st.spotifyFound     = Test-Path $SpotExe
  $st.spotifyVersion   = $null
  if ($st.spotifyFound) { $st.spotifyVersion = [string](Get-Item $SpotExe).VersionInfo.ProductVersion }
  $st.spicetifyFound   = Test-Path $SpiceExe
  $st.spicetifyVersion = $null
  if ($st.spicetifyFound) { try { $st.spicetifyVersion = [string](& $SpiceExe -v 2>$null | Select-Object -First 1) } catch {} }
  $st.backupVersion    = $null
  if (Test-Path $SpiceCfg) {
    $m = Select-String -Path $SpiceCfg -Pattern '^\s*version\s*=\s*(\S+)' | Select-Object -First 1
    if ($m) { $st.backupVersion = $m.Matches[0].Groups[1].Value }
  }
  $st.patched          = Test-Path (Join-Path $Spotify 'Apps\xpui\helper\spicetifyWrapper.js')
  $st.versionMatch     = [bool]($st.spotifyVersion -and $st.backupVersion -and $st.backupVersion.StartsWith($st.spotifyVersion))
  $st.updatesBlocked   = Get-UpdatesBlocked
  $st.autoRepair       = [bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)
  $st.youtubeKeySet    = [bool](Get-Settings).youtubeKey
  $outdated = @()
  foreach ($e in $OwnExt) {
    $exp = Get-ExpectedExtContent $e
    $dst = Join-Path $ExtDir $e
    if ($null -ne $exp -and (-not (Test-Path $dst) -or [IO.File]::ReadAllText($dst) -ne $exp)) { $outdated += $e }
  }
  $st.outdatedExtensions = $outdated
  if (-not $st.spotifyFound)        { $st.state = 'no-spotify' }
  elseif ($st.storeSpotify)         { $st.state = 'store-spotify' }
  elseif (-not $st.spicetifyFound)  { $st.state = 'not-installed' }
  elseif (-not $st.patched -or -not $st.versionMatch) { $st.state = 'broken' }
  elseif ($outdated.Count)          { $st.state = 'outdated' }
  else                              { $st.state = 'ok' }
  return $st
}

function Install-SpicetifyCli {
  if (Test-Path $SpiceExe) { return }
  Log 'Installing Spicetify CLI'
  $script = (Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/spicetify/cli/main/install.ps1').Content
  $cut = $script.IndexOf('#region Marketplace')   # without Marketplace and its prompt
  if ($cut -gt 0) { $script = $script.Substring(0, $cut) + "`n#endregion Main" }
  Invoke-Expression $script
  if (-not (Test-Path $SpiceExe)) { throw 'Spicetify failed to install. Check your internet connection.' }
}

function Sync-Extensions {
  New-Item -ItemType Directory -Force $ExtDir | Out-Null
  foreach ($e in $OwnExt) {
    $txt = Get-ExpectedExtContent $e
    if ($null -eq $txt) { Log "extensions\$e is missing in the kit, skipping" 'warn'; continue }
    [IO.File]::WriteAllText((Join-Path $ExtDir $e), $txt, (New-Object Text.UTF8Encoding $false))
  }
  if (-not (Get-Settings).youtubeKey) { Log 'No YouTube API key set: background videos will not be searched' 'warn' }
  foreach ($e in $RemoteExt.Keys) {
    $dst = Join-Path $ExtDir $e
    try { Invoke-WebRequest -UseBasicParsing $RemoteExt[$e] -OutFile "$dst.new" -TimeoutSec 20; Move-Item "$dst.new" $dst -Force; Log "Updated loader $e" }
    catch {
      Remove-Item "$dst.new" -ErrorAction SilentlyContinue
      if (-not (Test-Path $dst) -and (Test-Path (Join-Path $KitExt $e))) { Copy-Item (Join-Path $KitExt $e) $dst -Force; Log "No network, using $e from the kit" 'warn' }
      else { Log "Could not download $e, keeping the current one" 'warn' }
    }
  }
  Log 'Mod files copied'
}

function Set-SpiceConfig {
  Invoke-Spice config spotify_path $Spotify prefs_path $Prefs | Out-Null
  Invoke-Spice config current_theme ' ' inject_css 0 replace_colors 0 inject_theme_js 0 check_spicetify_update 0 | Out-Null
  Invoke-Spice config disable_sentry 1 disable_ui_logging 1 remove_rtl_rule 1 expose_apis 1 | Out-Null
  # reset the list, then add in load order
  $cur = Select-String -Path $SpiceCfg -Pattern '^\s*extensions\s*=\s*(.*)$' | Select-Object -First 1
  if ($cur) { foreach ($e in ($cur.Matches[0].Groups[1].Value.Trim() -split '\|') | Where-Object { $_ }) { Invoke-Spice config extensions "$e-" | Out-Null } }
  foreach ($e in $AllExt) { Invoke-Spice config extensions $e | Out-Null }
}

function Invoke-Patch {
  Stop-Spotify
  $st = Get-Status
  $code = 1
  if ($st.patched -and $st.versionMatch) { $code = Invoke-Spice apply }
  if ($code -ne 0) { Log 'Spotify is not patched or was updated, running backup apply'; $code = Invoke-Spice backup apply }
  if ($code -ne 0) { Log 'Trying restore backup apply'; $code = Invoke-Spice restore backup apply }
  if ($code -ne 0) {
    Log 'Updating Spicetify and trying again' 'warn'
    Invoke-Spice update | Out-Null
    $code = Invoke-Spice restore backup apply
  }
  if ($code -ne 0) { throw 'Spicetify could not patch Spotify. Click "Diagnostics" and attach the archive when asking for help.' }
  Start-Sleep 3
  Stop-Spotify   # spicetify starts Spotify itself; restart it cleanly
  Start-Spotify
}

function Set-UpdatesBlocked([bool]$block) {
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  if ($block) {
    Stop-Spotify
    if (Test-Path $UpdateDir) { & icacls $UpdateDir /remove:d $user | Out-Null; Get-ChildItem $UpdateDir -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force $UpdateDir | Out-Null
    & icacls $UpdateDir /deny "${user}:(OI)(CI)(W,D,DC)" | Out-Null
    Log 'Spotify updates blocked'
  } else {
    if (Test-Path $UpdateDir) { & icacls $UpdateDir /remove:d $user | Out-Null }
    Log 'Spotify updates allowed. If an update removes the mod, click "Repair".'
  }
}

function Set-AutoRepair([bool]$on) {
  $s = Get-Settings; $s.autoRepair = $on; Save-Settings $s
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  if ($on) {
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -Action check-repair' -f (Join-Path $Kit 'SpotifyModKit.ps1'))
    $trg = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
    $trg.Delay = 'PT45S'
    $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    Register-ScheduledTask -TaskName $TaskName -Action $act -Trigger $trg -Settings $set -Description 'Re-applies the Spotify mod if a Spotify update removed it' | Out-Null
    Log 'Auto-repair at Windows sign-in enabled'
  } else { Log 'Auto-repair disabled' }
}

function Save-InstalledToKit {
  # Dev workflow: after editing live files in %APPDATA%\spicetify\Extensions, copy them back into the kit.
  $key = [string](Get-Settings).youtubeKey
  foreach ($e in $OwnExt + @($RemoteExt.Keys)) {
    $src = Join-Path $ExtDir $e
    if (-not (Test-Path $src)) { continue }
    $txt = [IO.File]::ReadAllText($src)
    if ($e -eq 'music-video-bg.js' -and $key) { $txt = $txt.Replace($key, $KeyHolder) }
    [IO.File]::WriteAllText((Join-Path $KitExt $e), $txt, (New-Object Text.UTF8Encoding $false))
  }
  Log 'Installed files copied back into the kit'
}

function New-Diagnostics {
  $dir = Join-Path $Kit 'diagnostics'; New-Item -ItemType Directory -Force $dir | Out-Null
  $tmp = Join-Path $env:TEMP ('smk-diag-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force $tmp | Out-Null
  (Get-Status | ConvertTo-Json -Depth 4) | Set-Content (Join-Path $tmp 'status.json') -Encoding UTF8
  if (Test-Path $SpiceCfg) { Copy-Item $SpiceCfg $tmp }
  if (Test-Path $LogFile) { Get-Content $LogFile -Tail 400 | Set-Content (Join-Path $tmp 'kit-log-tail.txt') -Encoding UTF8 }
  Get-ChildItem $ExtDir -File -ErrorAction SilentlyContinue | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String | Set-Content (Join-Path $tmp 'installed-extensions.txt') -Encoding UTF8
  "Windows: $([Environment]::OSVersion.VersionString)`nPowerShell: $($PSVersionTable.PSVersion)`nKit: $Kit" | Set-Content (Join-Path $tmp 'system.txt') -Encoding UTF8
  $zip = Join-Path $dir ('diagnostics-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
  Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $zip -Force
  Remove-Item $tmp -Recurse -Force
  Log "Diagnostics saved: $zip"
  return $zip
}

function Invoke-KitAction([string]$a) {
  if ($a -ne 'status') { Log "=== Action: $a ===" }
  switch ($a) {
    'status'          { Get-Status | ConvertTo-Json -Depth 4 }
    'install' {
      if ((Get-Status).storeSpotify) { throw 'Microsoft Store Spotify is not supported. Install Spotify from spotify.com/download instead.' }
      if (-not (Test-Path $SpotExe)) { throw 'Spotify not found. Install it from spotify.com/download and sign in.' }
      if (-not (Test-Path $Prefs)) { Log 'First Spotify launch to create its settings'; Start-Spotify; Start-Sleep 20 }
      Install-SpicetifyCli
      Set-SpiceConfig
      Sync-Extensions
      Invoke-Patch
      Log 'Done: mod installed' 'ok'
    }
    'repair'          { Sync-Extensions; Invoke-Patch; Log 'Done: Spotify re-patched' 'ok' }
    'check-repair'    {
      $st = Get-Status
      if ($st.state -eq 'broken' -or $st.state -eq 'outdated') { Log "State is $($st.state), repairing"; Sync-Extensions; Invoke-Patch; Log 'Auto-repair done' 'ok' }
      else { Log "State is $($st.state), nothing to repair" }
    }
    'uninstall'       { Stop-Spotify; Invoke-Spice restore | Out-Null; Set-AutoRepair $false; Start-Spotify; Log 'Mod removed, Spotify is back to normal. Kit files are kept.' 'ok' }
    'block-updates'   { Set-UpdatesBlocked $true; Start-Spotify }
    'unblock-updates' { Set-UpdatesBlocked $false }
    'autorepair-on'   { Set-AutoRepair $true }
    'autorepair-off'  { Set-AutoRepair $false }
    'capture'         { Save-InstalledToKit }
    'diagnostics'     { New-Diagnostics | Out-Null }
    'set-key'         { $s = Get-Settings; $s.youtubeKey = $Value.Trim(); Save-Settings $s; Log 'YouTube API key saved, it applies after "Repair"' }
    default           { throw "Unknown action: $a" }
  }
}

if ($Action -ne 'gui') {
  try { Invoke-KitAction $Action; exit 0 }
  catch { Log $_.Exception.Message 'error'; exit 1 }
}

. (Join-Path $Kit 'gui.ps1')
