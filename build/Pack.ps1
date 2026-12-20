param(
    [Parameter(Mandatory)][string]$Version,
    [ValidateSet('preview', 'win')][string]$Channel = 'preview',
    [string]$PublishDirectory = 'artifacts/publish',
    [string]$OutputDirectory = 'artifacts/installer',
    [switch]$SkipPublish,
    [string]$Thumbprint = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Windows packaging must run on Windows.' }
if ($Version -notmatch '^\d+\.\d+\.\d+(-preview\.\d+)?$') { throw 'Use X.Y.Z or X.Y.Z-preview.N.' }
if (($Channel -eq 'preview') -ne $Version.Contains('-preview.')) {
    throw 'Preview versions and stable versions must use separate channels.'
}
. "$PSScriptRoot/Signing.ps1"
$signOptions = @()
if ($Thumbprint.Length -gt 0) {
    if ($Channel -ne 'win') { throw 'Local signed releases must use the stable channel.' }
    $signArguments = @(Get-SigningArguments -Thumbprint $Thumbprint)
    $signOptions = @('--signParams', ($signArguments -join ' '),
        '--signExclude', (Get-PackSigningExclusion))
}
dotnet tool restore
if ($LASTEXITCODE -ne 0) { throw 'Could not restore the pinned packager.' }
if (-not $SkipPublish) {
    dotnet publish src/VerseDataGateway.Windows -c Release -r win-x64 --self-contained true `
        -o $PublishDirectory "-p:Version=$Version" -p:RestoreLockedMode=true
    if ($LASTEXITCODE -ne 0) { throw 'Application publish failed.' }
}
$application = (Resolve-Path (Join-Path $PublishDirectory 'VerseDataGateway.exe')).Path
if ([Diagnostics.FileVersionInfo]::GetVersionInfo($application).ProductVersion.Split('+')[0] -ne $Version) {
    throw 'Published application version does not match the installer version.'
}
if ($Thumbprint.Length -gt 0) {
    $projectFiles = @('VerseDataGateway.exe', 'VerseDataGateway.dll', 'VerseDataGateway.Core.dll') |
        ForEach-Object { Join-Path $PublishDirectory $_ }
    Invoke-FileSigning -Paths $projectFiles -Thumbprint $Thumbprint
    & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $projectFiles -Thumbprint $Thumbprint -Version $Version
}
$marker = Join-Path $PublishDirectory 'UNSIGNED-PREVIEW.txt'
if ($Channel -eq 'preview') {
    Set-Content $marker 'UNSIGNED PREVIEW. This build has no trusted publisher signature. It is not a stable release.'
} elseif (Test-Path $marker) {
    Remove-Item -LiteralPath $marker
}
dotnet vpk pack --packId Spaceling.VerseDataGateway --packVersion $Version `
    --packDir $PublishDirectory --outputDir $OutputDirectory --channel $Channel --runtime win-x64 `
    --packTitle 'Verse Data Gateway' --packAuthors 'Verse Data Gateway contributors' `
    --mainExe VerseDataGateway.exe --instLocation PerUser --shortcuts StartMenuRoot `
    --noPortable --delta None --skip-updates @signOptions
if ($LASTEXITCODE -ne 0) { throw 'Installer packaging failed.' }
$setups = @(Get-ChildItem (Join-Path $OutputDirectory '*Setup.exe'))
if ($setups.Count -ne 1) { throw 'Expected exactly one Velopack installer.' }
if ($Thumbprint.Length -gt 0) {
    & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $setups[0].FullName -Thumbprint $Thumbprint -Version $Version
}
$outputPath = (Resolve-Path -LiteralPath $OutputDirectory).Path
$wrapperDirectory = Join-Path (Split-Path $outputPath -Parent) ((Split-Path $outputPath -Leaf) + '-wrapper')
dotnet publish src/VerseDataGateway.Installer -c Release -r win-x64 `
    -o $wrapperDirectory "-p:Version=$Version" "-p:InstallerPayload=$($setups[0].FullName)" `
    -p:RestoreLockedMode=true
if ($LASTEXITCODE -ne 0) { throw 'Installer wrapper publish failed.' }
Copy-Item (Join-Path $wrapperDirectory 'VerseDataGateway.Installer.exe') $setups[0].FullName -Force
if ($Thumbprint.Length -gt 0) {
    Invoke-FileSigning -Paths $setups[0].FullName -Thumbprint $Thumbprint
    & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $setups[0].FullName -Thumbprint $Thumbprint -Version $Version
}
if ($Channel -eq 'win') {
    Copy-Item (Join-Path $OutputDirectory 'releases.win.json') (Join-Path $OutputDirectory 'releases.preview.json') -Force
}
