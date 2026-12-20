param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Version,
    [string]$UpgradeFeed = '',
    [string]$Thumbprint = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Installer verification requires Windows.' }
if ($Thumbprint.Length -gt 0) {
    if ($UpgradeFeed.Length -eq 0) { throw 'Signed installer verification requires a prebuilt signed UpgradeFeed.' }
    & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $Installer -Thumbprint $Thumbprint -Version $Version
}
$feed = if ($UpgradeFeed.Length -gt 0) { (Resolve-Path -LiteralPath $UpgradeFeed).Path } else { '' }
if ($feed.Length -gt 0) {
    $base = [version]$Version.Split('-')[0]
    $targetVersion = "$($base.Major).$($base.Minor).$($base.Build + 1)"
    $index = Get-Content -LiteralPath (Join-Path $feed 'releases.win.json') -Raw | ConvertFrom-Json
    $targets = @($index.Assets | Where-Object { $_.Version -eq $targetVersion -and $_.Type -in @('Full', 1) })
    if ($targets.Count -ne 1) { throw 'UpgradeFeed must contain exactly one full package for the next patch version.' }
    if ($Thumbprint.Length -gt 0) {
        & "$PSScriptRoot/Assert-Package.ps1" -PublishDirectory (Join-Path (Split-Path $feed -Parent) 'publish') `
            -OutputDirectory $feed -Version $targetVersion -Thumbprint $Thumbprint
    }
}
$root = Join-Path $env:LOCALAPPDATA 'Spaceling.VerseDataGateway'
$settingsRoot = Join-Path $env:LOCALAPPDATA 'VerseDataGateway'
if ((Test-Path $root) -or (Test-Path $settingsRoot)) {
    throw 'Installer smoke test requires a clean CI profile; it will not overwrite an existing installation or settings.'
}
$exe = Join-Path (Join-Path $root 'current') 'VerseDataGateway.exe'
$dll = Join-Path $root 'current/VerseDataGateway.dll'
$settings = Join-Path $settingsRoot 'settings.json'
$key = Join-Path $settingsRoot 'api-key.bin'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$runName = 'VerseDataGateway'
if ($null -ne (Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue)) {
    throw 'Installer smoke test requires no existing VerseDataGateway startup entry.'
}
$startupCommand = '"' + $exe + '"'
$oldTestMode = $env:VDG_INSTALLER_TEST
$env:VDG_INSTALLER_TEST = '1'
$verified = $false
$startupRemainingAfterUninstall = $false
function Run-App([string[]]$AppArguments) {
    $updaterPath = Join-Path $root 'Update.exe'
    for ($i = 0; $i -lt 300; $i++) {
        $active = @(Get-Process -Name VerseDataGateway, Update -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $exe -or $_.Path -eq $updaterPath })
        if ($active.Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    }
    if ($active.Count -ne 0) {
        $active | Select-Object Id, Path, MainWindowTitle | Out-String | Write-Output
        throw 'Previous installer operation or application smoke test did not exit.'
    }
    $argumentLine = ($AppArguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
    Write-Output "Running installed app: $argumentLine"
    $stdout = Join-Path $env:TEMP 'vdg-installer-test.stdout'
    $stderr = Join-Path $env:TEMP 'vdg-installer-test.stderr'
    $process = Start-Process $exe -ArgumentList $argumentLine -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    if (-not $process.WaitForExit(60000)) {
        $process.Refresh()
        Write-Output "Timed out with window title: $($process.MainWindowTitle)"
        Get-Content $stdout, $stderr
        Stop-Process -Id $process.Id
        throw 'Installed application test timed out.'
    }
    Get-Content $stdout, $stderr
    if ($process.ExitCode -ne 0) { throw "Installed application exited with $($process.ExitCode)." }
}
function Verify-InstalledSignatures([string]$InstalledVersion) {
    if ($Thumbprint.Length -eq 0) { return }
    $installedFiles = @('VerseDataGateway.exe', 'VerseDataGateway.dll', 'VerseDataGateway.Core.dll') |
        ForEach-Object { Join-Path $root "current/$_" }
    & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $installedFiles -Thumbprint $Thumbprint -Version $InstalledVersion
}
try {
    $uiTest = Start-Process (Resolve-Path $Installer).Path -ArgumentList '--privacy-ui-smoke-test' -PassThru
    if (-not $uiTest.WaitForExit(30000)) {
        Stop-Process -Id $uiTest.Id
        throw 'Installer privacy dialog test timed out.'
    }
    if ($uiTest.ExitCode -ne 0) { throw 'Installer privacy dialog did not preserve both choices.' }
    $process = Start-Process (Resolve-Path $Installer).Path -ArgumentList '--silent' -PassThru
    if (-not $process.WaitForExit(60000)) {
        Stop-Process -Id $process.Id
        throw 'Installer timed out.'
    }
    if ($process.ExitCode -ne 0) { throw "Installer exited with $($process.ExitCode)." }
    for ($i = 0; $i -lt 100 -and -not (Test-Path $exe); $i++) { Start-Sleep -Milliseconds 200 }
    if (-not (Test-Path $exe)) { throw 'Per-user installation did not create the expected application.' }
    if ($null -ne (Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue)) {
        throw 'A fresh installation enabled Windows startup.'
    }
    Run-App -AppArguments @('--isolated-ui-startup-smoke-test')
    Run-App -AppArguments @('--enable-startup-smoke-test')
    if ((Get-ItemProperty -Path $runKey -Name $runName).$runName -ne $startupCommand) {
        throw 'Windows startup did not target the stable installed executable.'
    }
    Start-Sleep -Seconds 3
    New-Item -ItemType Directory -Path $settingsRoot -Force | Out-Null
    # Verify an existing non-default game port survives an upgrade.
    Set-Content $settings '{"game_port":29420,"mfd_port":29421,"endpoint":"","interval_seconds":5,"fields":[],"automatic_update_checks":false,"include_preview_updates":false}'
    $clear = [Text.Encoding]::UTF8.GetBytes('synthetic-installer-smoke-key')
    [IO.File]::WriteAllBytes($key, [Security.Cryptography.ProtectedData]::Protect(
        $clear, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
    $settingsHash = (Get-FileHash $settings).Hash
    $keyHash = (Get-FileHash $key).Hash
    $baseline = [Diagnostics.FileVersionInfo]::GetVersionInfo($dll).FileVersion
    Verify-InstalledSignatures -InstalledVersion $Version
    Run-App -AppArguments @('--smoke-test')
    Run-App -AppArguments @('--disable-startup-smoke-test')
    if ($null -ne (Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue)) {
        throw 'Disabling Windows startup did not remove the entry.'
    }
    Run-App -AppArguments @('--enable-startup-smoke-test')
    $baseVersion = [version]$Version.Split('-')[0]
    $next = "$($baseVersion.Major).$($baseVersion.Minor).$($baseVersion.Build + 1)"
    if ($feed.Length -eq 0) {
        Write-Output 'Building an unsigned stable-channel package only for local upgrade verification; it must not be published.'
        & "$PSScriptRoot/Pack.ps1" -Version $next -Channel win -PublishDirectory artifacts/upgrade-publish -OutputDirectory artifacts/upgrade-feed
        $feed = (Resolve-Path artifacts/upgrade-feed).Path
    }
    Run-App -AppArguments @('--download-update-smoke-test', $feed)
    Run-App -AppArguments @('--smoke-test')
    if ([Diagnostics.FileVersionInfo]::GetVersionInfo($dll).FileVersion -ne $baseline) {
        throw 'A downloaded update was installed on startup without approval.'
    }
    Run-App -AppArguments @('--apply-update-smoke-test', $feed)
    $expected = "$($baseVersion.Major).$($baseVersion.Minor).$($baseVersion.Build + 1).0"
    for ($i = 0; $i -lt 150; $i++) {
        if ((Test-Path $dll) -and [Diagnostics.FileVersionInfo]::GetVersionInfo($dll).FileVersion -eq $expected) { break }
        Start-Sleep -Milliseconds 200
    }
    if ([Diagnostics.FileVersionInfo]::GetVersionInfo($dll).FileVersion -ne $expected) { throw 'Approved update was not applied.' }
    Verify-InstalledSignatures -InstalledVersion $next
    Start-Sleep -Seconds 3
    Run-App -AppArguments @('--smoke-test')
    if ((Get-ItemProperty -Path $runKey -Name $runName).$runName -ne $startupCommand) {
        throw 'Windows startup did not survive the upgrade.'
    }
    if ((Get-FileHash $settings).Hash -ne $settingsHash -or (Get-FileHash $key).Hash -ne $keyHash) {
        throw 'Updating changed user configuration or the protected API key.'
    }
    Write-Output 'Verified per-user install, explicit update approval, upgrade, restart and preserved settings/key.'
    $verified = $true
} finally {
    try {
        if (-not $verified -and (Test-Path $root)) {
            Get-ChildItem $root -Filter '*.log' -Recurse | Select-Object -First 5 | ForEach-Object {
                Write-Output "Installer diagnostic log: $($_.FullName)"
                Get-Content $_.FullName -Tail 40
            }
        }
        Get-Process -Name VerseDataGateway -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $exe } |
            ForEach-Object { Stop-Process -Id $_.Id }
        $updater = Join-Path $root 'Update.exe'
        if (Test-Path $updater) {
            $process = Start-Process $updater -ArgumentList 'uninstall --silent' -PassThru
            if (-not $process.WaitForExit(60000)) {
                Stop-Process -Id $process.Id
                throw 'Uninstall timed out.'
            }
            if ($process.ExitCode -ne 0) { throw 'Uninstall failed.' }
        }
        if ($verified -and (-not (Test-Path $settings) -or -not (Test-Path $key) -or
            (Get-FileHash $settings).Hash -ne $settingsHash -or (Get-FileHash $key).Hash -ne $keyHash)) {
            throw 'Uninstall did not preserve user settings and the protected API key.'
        }
    } finally {
        $env:VDG_INSTALLER_TEST = $oldTestMode
        $startupEntry = Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
        if ($null -ne $startupEntry) {
            $startupRemainingAfterUninstall = $true
            if ($startupEntry.$runName -eq $startupCommand) {
                Remove-ItemProperty -Path $runKey -Name $runName
            }
        }
        if (Test-Path $settings) { Remove-Item -LiteralPath $settings }
        if (Test-Path $key) { Remove-Item -LiteralPath $key }
        if ((Test-Path $settingsRoot) -and @(Get-ChildItem -Force $settingsRoot).Count -eq 0) {
            Remove-Item -LiteralPath $settingsRoot
        }
    }
}
if (Test-Path $exe) { throw 'Uninstall left the installed application executable behind.' }
if ($startupRemainingAfterUninstall) {
    throw 'Uninstall left the Windows startup entry behind.'
}
Write-Output 'Verified uninstall.'
