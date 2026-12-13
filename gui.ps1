# WPF window for Spotify Mod Kit. Dot-sourced by SpotifyModKit.ps1 (all kit functions are in scope).
# Long actions run in a separate hidden PowerShell process (same script, -Action ...),
# so the window never freezes; the window tails logs\kit.log while they run.
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Spotify Mod Kit" Width="1000" Height="780" MinWidth="900" MinHeight="620"
        WindowStartupLocation="CenterScreen" Background="#121212" Foreground="#EDEDED"
        FontFamily="Segoe UI" FontSize="14">
  <Window.Resources>
    <Style x:Key="Btn" TargetType="Button">
      <Setter Property="Foreground" Value="#000"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="FontSize" Value="15"/>
      <Setter Property="Height" Value="44"/>
      <Setter Property="Margin" Value="5"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="b" Background="{TemplateBinding Background}" CornerRadius="22" Padding="16,0">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.85"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.35"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Ghost" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="#2A2A2A"/>
      <Setter Property="Foreground" Value="#EDEDED"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="Height" Value="38"/>
    </Style>
  </Window.Resources>
  <Grid Margin="26,20,26,18">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="*"/><RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>

    <StackPanel Grid.Row="0" Orientation="Horizontal">
      <Border Width="46" Height="46" CornerRadius="23" Background="#1ED760" Margin="0,0,14,0">
        <TextBlock Text="♪" FontSize="26" FontWeight="Bold" Foreground="#000" HorizontalAlignment="Center" VerticalAlignment="Center"/>
      </Border>
      <StackPanel>
        <TextBlock Text="Spotify Mod Kit" FontSize="30" FontWeight="Bold" Foreground="#1ED760"/>
        <TextBlock x:Name="Versions" Foreground="#A7A7A7" FontSize="13"/>
      </StackPanel>
    </StackPanel>

    <Border Grid.Row="1" x:Name="StatusCard" CornerRadius="12" Padding="18,14" Margin="0,18,0,8" Background="#1F2A22" BorderThickness="1" BorderBrush="#2E5A3A">
      <StackPanel>
        <TextBlock x:Name="StatusTitle" FontSize="20" FontWeight="Bold" TextWrapping="Wrap"/>
        <TextBlock x:Name="StatusText" Foreground="#C8C8C8" Margin="0,4,0,0" TextWrapping="Wrap"/>
        <TextBlock x:Name="StatusFlags" Foreground="#A7A7A7" FontSize="13" Margin="0,8,0,0" TextWrapping="Wrap"/>
      </StackPanel>
    </Border>

    <UniformGrid Grid.Row="2" Columns="4" Margin="-5,4,-5,0">
      <Button x:Name="BtnInstall" Style="{StaticResource Btn}" Background="#1ED760" Content="Install"/>
      <Button x:Name="BtnRepair"  Style="{StaticResource Btn}" Background="#7FC8F8" Content="Repair"/>
      <Button x:Name="BtnUpdates" Style="{StaticResource Btn}" Background="#F4C26B" Content="Updates"/>
      <Button x:Name="BtnRemove"  Style="{StaticResource Btn}" Background="#F07167" Content="Uninstall"/>
    </UniformGrid>

    <UniformGrid Grid.Row="3" Columns="4" Margin="-5,2,-5,0">
      <Button x:Name="BtnAuto"    Style="{StaticResource Ghost}" Content="Auto-repair"/>
      <Button x:Name="BtnAI"      Style="{StaticResource Ghost}" Content="Copy AI brief"/>
      <Button x:Name="BtnDiag"    Style="{StaticResource Ghost}" Content="Diagnostics"/>
      <Button x:Name="BtnFolder"  Style="{StaticResource Ghost}" Content="Open folder"/>
    </UniformGrid>

    <Grid Grid.Row="4" Margin="0,12,0,0">
      <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
      <TextBlock Text="YouTube API key" VerticalAlignment="Center" Foreground="#A7A7A7" Margin="0,0,12,0"/>
      <PasswordBox x:Name="KeyBox" Grid.Column="1" Height="34" Background="#2A2A2A" Foreground="#EDEDED" BorderBrush="#3A3A3A" Padding="10,6" VerticalContentAlignment="Center"/>
      <Button x:Name="BtnKey" Grid.Column="2" Style="{StaticResource Ghost}" Content="Save key" Width="140"/>
    </Grid>

    <Border Grid.Row="5" CornerRadius="10" Background="#0B0B0B" Margin="0,14,0,0" Padding="12,10">
      <Grid>
        <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="*"/></Grid.RowDefinitions>
        <TextBlock x:Name="LogTitle" Text="Log" Foreground="#A7A7A7" FontSize="12" Margin="0,0,0,6"/>
        <TextBox x:Name="LogBox" Grid.Row="1" IsReadOnly="True" Background="Transparent" BorderThickness="0" Foreground="#CFCFCF"
                 FontFamily="Cascadia Mono, Consolas" FontSize="12" TextWrapping="Wrap" VerticalScrollBarVisibility="Auto"/>
      </Grid>
    </Border>

    <DockPanel Grid.Row="6" Margin="0,10,0,0">
      <TextBlock x:Name="LinkChangelog" Text="Changelog" Foreground="#1ED760" Cursor="Hand" Margin="0,0,18,0"/>
      <TextBlock x:Name="LinkHandoff" Text="AI notes" Foreground="#1ED760" Cursor="Hand" Margin="0,0,18,0"/>
      <TextBlock x:Name="LinkReadme" Text="README" Foreground="#1ED760" Cursor="Hand"/>
      <TextBlock x:Name="Busy" HorizontalAlignment="Right" Foreground="#F4C26B"/>
    </DockPanel>
  </Grid>
</Window>
'@

$win = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($n in 'Versions','StatusCard','StatusTitle','StatusText','StatusFlags','BtnInstall','BtnRepair','BtnUpdates','BtnRemove','BtnAuto','BtnAI','BtnDiag','BtnFolder','KeyBox','BtnKey','LogBox','LogTitle','LinkChangelog','LinkHandoff','LinkReadme','Busy') { $ui[$n] = $win.FindName($n) }

$brush = { param($hex) (New-Object Windows.Media.BrushConverter).ConvertFromString($hex) }
$script:LastStatus = $null
$script:Job = $null
$script:LogLen = -1

function Show-Log {
  if (-not (Test-Path $LogFile)) { return }
  $len = (Get-Item $LogFile).Length
  if ($len -eq $script:LogLen) { return }
  $script:LogLen = $len
  try {
    $fs = New-Object IO.FileStream($LogFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
    $lines = $sr.ReadToEnd() -split "`r?`n" | Where-Object { $_ }
    $sr.Close()
  } catch { return }
  $ui.LogBox.Text = (($lines | Select-Object -Last 120) -join "`r`n")
  $ui.LogBox.ScrollToEnd()
}

function Update-StatusView {
  $st = Get-Status
  $script:LastStatus = $st
  $ui.Versions.Text = 'Mod {0}   ·   Spotify {1}   ·   Spicetify {2}' -f ($(if ($st.kitVersion) { $st.kitVersion } else { '?' })), ($(if ($st.spotifyVersion) { $st.spotifyVersion } else { 'not found' })), ($(if ($st.spicetifyVersion) { $st.spicetifyVersion } else { 'not installed' }))
  $map = @{
    'ok'            = @('Mod is working', 'Spicy Lyrics, translation, romanization and background videos are installed and active.', '#1F2A22', '#2E5A3A', '#1ED760')
    'outdated'      = @('Mod files have changed', ('These files in the kit differ from the installed ones: ' + ($st.outdatedExtensions -join ', ') + '. Click Repair to apply them.'), '#2C2616', '#6B5420', '#F4C26B')
    'broken'        = @('The mod is gone, probably after a Spotify update', 'Click Repair: Spotify will close, get patched again and reopen.', '#2D1B1A', '#6E2E2A', '#F07167')
    'not-installed' = @('Mod is not installed', 'Click Install. No admin rights needed, Spotify will close and reopen by itself.', '#1E1E1E', '#3A3A3A', '#EDEDED')
    'no-spotify'    = @('Spotify not found', 'Get Spotify from spotify.com/download (not the Microsoft Store), sign in, then open this window again.', '#2D1B1A', '#6E2E2A', '#F07167')
    'store-spotify' = @('Microsoft Store Spotify detected', 'Mods do not work with it. Uninstall it, install Spotify from spotify.com/download, then open this window again.', '#2D1B1A', '#6E2E2A', '#F07167')
  }
  $m = $map[$st.state]
  $ui.StatusTitle.Text = $m[0]; $ui.StatusText.Text = $m[1]
  $ui.StatusCard.Background = & $brush $m[2]; $ui.StatusCard.BorderBrush = & $brush $m[3]; $ui.StatusTitle.Foreground = & $brush $m[4]
  $ui.StatusFlags.Text = 'Spotify updates: {0}     ·     Auto-repair at sign-in: {1}     ·     YouTube key: {2}' -f ($(if ($st.updatesBlocked) { 'blocked' } else { 'allowed' })), ($(if ($st.autoRepair) { 'on' } else { 'off' })), ($(if ($st.youtubeKeySet) { 'set' } else { 'not set, no videos' }))
  $ui.BtnUpdates.Content = $(if ($st.updatesBlocked) { 'Allow updates' } else { 'Block updates' })
  $ui.BtnAuto.Content    = $(if ($st.autoRepair) { 'Auto-repair: on' } else { 'Auto-repair: off' })
  $ui.BtnInstall.Content = $(if ($st.state -eq 'not-installed') { 'Install' } else { 'Reinstall' })
  $canMod = $st.state -notin @('no-spotify','store-spotify')
  foreach ($b in 'BtnInstall','BtnRepair','BtnUpdates','BtnRemove','BtnAuto') { $ui[$b].IsEnabled = $canMod -and -not $script:Job }
  $ui.BtnRepair.IsEnabled = $ui.BtnRepair.IsEnabled -and $st.spicetifyFound
  $ui.BtnRemove.IsEnabled = $ui.BtnRemove.IsEnabled -and $st.spicetifyFound
}

function Start-KitJob([string]$action, [string]$label, [string]$value = '') {
  if ($script:Job) { return }
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Kit 'SpotifyModKit.ps1'), '-Action', $action)
  if ($value) { $argList += @('-Value', $value) }
  $script:Job = Start-Process powershell.exe -ArgumentList $argList -WindowStyle Hidden -PassThru
  $ui.Busy.Text = "Working: $label…"
  foreach ($b in 'BtnInstall','BtnRepair','BtnUpdates','BtnRemove','BtnAuto','BtnDiag','BtnKey') { $ui[$b].IsEnabled = $false }
}

$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(600)
$timer.Add_Tick({
  Show-Log
  if ($script:Job -and $script:Job.HasExited) {
    $code = $script:Job.ExitCode
    $script:Job = $null
    $ui.Busy.Text = $(if ($code -eq 0) { 'Done' } else { 'Failed, see the log' })
    $ui.BtnDiag.IsEnabled = $true; $ui.BtnKey.IsEnabled = $true
    Update-StatusView
  }
})

$ui.BtnInstall.Add_Click({ Start-KitJob 'install' 'installing' })
$ui.BtnRepair.Add_Click({ Start-KitJob 'repair' 'repairing' })
$ui.BtnRemove.Add_Click({
  $r = [Windows.MessageBox]::Show('Restore plain Spotify without the mod? Kit files and settings are kept, you can reinstall in one click.', 'Uninstall', 'YesNo', 'Question')
  if ($r -eq 'Yes') { Start-KitJob 'uninstall' 'uninstalling' }
})
$ui.BtnUpdates.Add_Click({ if ($script:LastStatus.updatesBlocked) { Start-KitJob 'unblock-updates' 'allowing updates' } else { Start-KitJob 'block-updates' 'blocking updates' } })
$ui.BtnAuto.Add_Click({ if ($script:LastStatus.autoRepair) { Start-KitJob 'autorepair-off' 'turning auto-repair off' } else { Start-KitJob 'autorepair-on' 'turning auto-repair on' } })
$ui.BtnDiag.Add_Click({
  $zip = New-Diagnostics
  Start-Process explorer.exe "/select,`"$zip`""
  Show-Log
})
$ui.BtnFolder.Add_Click({ Start-Process explorer.exe "`"$Kit`"" })
$ui.BtnKey.Add_Click({
  $k = $ui.KeyBox.Password.Trim()
  if (-not $k) { [Windows.MessageBox]::Show('Paste a YouTube Data API v3 key (it starts with AIza).', 'YouTube API key') | Out-Null; return }
  $s = Get-Settings; $s.youtubeKey = $k; Save-Settings $s
  Log 'YouTube API key saved'
  $ui.KeyBox.Password = ''
  $r = [Windows.MessageBox]::Show('Key saved. Apply it now? Spotify will restart.', 'YouTube API key', 'YesNo', 'Question')
  if ($r -eq 'Yes') { Start-KitJob 'repair' 'applying the key' } else { Update-StatusView }
})
$ui.BtnAI.Add_Click({
  $st = Get-Status
  $prompt = @"
Help me with my Spotify mod (Spicetify + Spicy Lyrics, translation, romanization, background videos).
Mod folder on my computer: $Kit
First read $Kit\docs\AI_HANDOFF.md (how it works and how to change it safely) and $Kit\docs\CHANGELOG.md (full history), if they exist, and README.md.
Current state (from Spotify Mod Kit):
$($st | ConvertTo-Json -Depth 4)

What I want:
"@
  [Windows.Clipboard]::SetText($prompt)
  [Windows.MessageBox]::Show("Copied to the clipboard.`n`nOpen a new chat with an AI assistant that can access this computer, paste it (Ctrl+V) and add what you want at the end.", 'AI brief') | Out-Null
})
$openDoc = { param($f) $p = Join-Path $Kit "docs\$f"; if (Test-Path $p) { Start-Process notepad.exe "`"$p`"" } }
$ui.LinkChangelog.Add_MouseLeftButtonUp({ & $openDoc 'CHANGELOG.md' })
$ui.LinkHandoff.Add_MouseLeftButtonUp({ & $openDoc 'AI_HANDOFF.md' })
$ui.LinkReadme.Add_MouseLeftButtonUp({ $p = Join-Path $Kit 'README.md'; if (Test-Path $p) { Start-Process notepad.exe "`"$p`"" } })

$win.Add_Loaded({
  foreach ($pair in @(@('LinkChangelog','CHANGELOG.md'), @('LinkHandoff','AI_HANDOFF.md'))) { if (-not (Test-Path (Join-Path $Kit "docs\$($pair[1])"))) { $ui[$pair[0]].Visibility = 'Collapsed' } }
  Update-StatusView; Show-Log; $timer.Start()
})
$win.Add_Closing({ $timer.Stop() })
[void]$win.ShowDialog()
