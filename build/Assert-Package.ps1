param(
    [Parameter(Mandatory)][string]$PublishDirectory,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Signed package verification requires Windows.' }
. "$PSScriptRoot/Signing.ps1"
$setups = @(Get-ChildItem -LiteralPath $OutputDirectory -Filter '*Setup.exe' -File)
$packages = @(Get-ChildItem -LiteralPath $OutputDirectory -Filter '*-full.nupkg' -File)
if ($setups.Count -ne 1 -or $packages.Count -ne 1) {
    throw 'Expected exactly one final Setup and one full update package.'
}
& "$PSScriptRoot/Assert-Signatures.ps1" -Paths $setups[0].FullName -Thumbprint $Thumbprint -Version $Version
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('vdg-package-check-' + [guid]::NewGuid().ToString('N'))
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($packages[0].FullName, $temporary)
    foreach ($name in @('VerseDataGateway.exe', 'VerseDataGateway.dll', 'VerseDataGateway.Core.dll')) {
        $files = @(Get-ChildItem -LiteralPath $temporary -Recurse -Filter $name -File)
        if ($files.Count -ne 1) { throw "Expected exactly one packaged $name." }
        & "$PSScriptRoot/Assert-Signatures.ps1" -Paths $files[0].FullName -Thumbprint $Thumbprint -Version $Version
        if ((Get-FileHash -LiteralPath $files[0].FullName).Hash -ne
            (Get-FileHash -LiteralPath (Join-Path $PublishDirectory $name)).Hash) {
            throw "Packaging changed a signed project binary: $name"
        }
    }
    foreach ($name in @('Squirrel.exe', 'Verse Data Gateway_ExecutionStub.exe')) {
        $files = @(Get-ChildItem -LiteralPath $temporary -Recurse -Filter $name -File)
        if ($files.Count -ne 1) { throw "Expected exactly one packaged $name." }
        if ($name -eq 'Squirrel.exe') {
            Assert-TrustedSignature -Path $files[0].FullName
        } else {
            Assert-TrustedSignature -Path $files[0].FullName -Thumbprint $Thumbprint
        }
    }
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Recurse }
}
foreach ($channel in @('win', 'preview')) {
    $feed = Get-Content -LiteralPath (Join-Path $OutputDirectory "releases.$channel.json") -Raw | ConvertFrom-Json
    $assets = @($feed.Assets)
    if ($assets.Count -ne 1) { throw "Expected one full package in the $channel feed." }
    $asset = $assets[0]
    if ($asset.PackageId -ne 'Spaceling.VerseDataGateway' -or $asset.Version -ne $Version -or
        $asset.Type -notin @('Full', 1) -or $asset.FileName -ne $packages[0].Name -or
        $asset.Size -ne $packages[0].Length -or
        $asset.SHA1 -ne (Get-FileHash -LiteralPath $packages[0].FullName -Algorithm SHA1).Hash -or
        $asset.SHA256 -ne (Get-FileHash -LiteralPath $packages[0].FullName -Algorithm SHA256).Hash) {
        throw "The $channel feed does not describe the final full update package."
    }
}
Write-Output 'Verified signed installer, packaged binaries, generated launchers and both update feeds.'
