param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint,
    [string]$OutputDirectory = "artifacts/releases/$Version"
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Local signed releases require Windows.' }
. "$PSScriptRoot/Signing.ps1"
Push-Location "$PSScriptRoot/.."
try {
    $dirty = @(git status --porcelain --untracked-files=all)
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the source worktree.' }
    if ($dirty.Count -gt 0) { throw 'Commit or remove source changes before building a release.' }
    $commit = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[0-9a-f]{40}$') { throw 'Could not identify the source commit.' }
    if (Test-Path -LiteralPath $OutputDirectory) {
        throw 'Use a new output directory; release artifacts must not be overwritten.'
    }
    $outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
    $checkout = (Get-Location).ProviderPath
    if ($outputPath.StartsWith($checkout + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        git check-ignore --quiet -- ($outputPath + [IO.Path]::DirectorySeparatorChar)
        if ($LASTEXITCODE -eq 1) {
            throw 'Release output inside the checkout must be Git-ignored. Use artifacts/releases or a directory outside the checkout.'
        }
        if ($LASTEXITCODE -ne 0) { throw 'Could not validate whether the release output is Git-ignored.' }
    }
    $OutputDirectory = $outputPath
    Get-SigningArguments -Thumbprint $Thumbprint | Out-Null
    Get-SignTool | Out-Null
    dotnet restore tests/VerseDataGateway.Tests --locked-mode
    if ($LASTEXITCODE -ne 0) { throw 'Test restore failed.' }
    dotnet test tests/VerseDataGateway.Tests --no-restore -c Release
    if ($LASTEXITCODE -ne 0) { throw 'Release tests failed.' }
    New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
    $output = (Resolve-Path -LiteralPath $OutputDirectory).Path
    $publish = Join-Path $output 'publish'
    $installer = Join-Path $output 'installer'
    & "$PSScriptRoot/Pack.ps1" -Version $Version -Channel win -Thumbprint $Thumbprint `
        -PublishDirectory $publish -OutputDirectory $installer
    & "$PSScriptRoot/Assert-Package.ps1" -Version $Version -Thumbprint $Thumbprint `
        -PublishDirectory $publish -OutputDirectory $installer
    $currentCommit = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $currentCommit -ne $commit) {
        throw 'The source commit changed during the build; do not release these artifacts.'
    }
    $changes = @(git status --porcelain --untracked-files=all)
    if ($LASTEXITCODE -ne 0 -or $changes.Count -gt 0) {
        throw 'The source worktree changed during the build; do not release these artifacts.'
    }
    Get-ChildItem -LiteralPath $installer -File | Sort-Object Name | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.Name)"
    } | Set-Content -LiteralPath (Join-Path $installer 'SHA256SUMS')
    @{
        Version = $Version
        Commit = $commit
        Thumbprint = $Thumbprint.ToUpperInvariant()
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'release.json')
    @"
Signed stable release $Version.
Built locally from commit $commit with Certum SimplySign. Signing does not guarantee SmartScreen reputation or bypass Windows security policies.

Windows 11 x64, self-contained, per-user installation without administrator privileges.
Download the Setup.exe asset. The other assets are the complete managed-update feed.
Automatic checks only notify; downloading and installation each require approval.
Collection starts after restart only when automatic collection is enabled. Bring your own WSS receiver.
Use at your own risk. Provided AS IS; authors and contributors disclaim liability to the fullest extent permitted by law.
Independent community project, not affiliated with Cloud Imperium Games.

Installation and privacy: https://github.com/zolij/verse-data-gateway/blob/main/docs/INSTALLATION.md
Disclaimer: https://github.com/zolij/verse-data-gateway/blob/main/docs/DISCLAIMER.md
Local signing: https://github.com/zolij/verse-data-gateway/blob/main/docs/SIGNING.md
"@ | Set-Content -LiteralPath (Join-Path $output 'release-notes.md')
    Write-Output "Verified local release artifacts: $installer"
    Write-Output 'Nothing was uploaded or published. Test installation on a clean Windows profile before the separate Publish-Draft.ps1 step.'
} finally {
    Pop-Location
}
