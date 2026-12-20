param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Draft upload requires Windows signature verification.' }
$output = (Resolve-Path -LiteralPath $Directory).Path
$release = Get-Content -LiteralPath (Join-Path $output 'release.json') -Raw | ConvertFrom-Json
if ($release.Version -isnot [string] -or $release.Commit -isnot [string] -or
    $release.Thumbprint -isnot [string] -or
    $release.Version -notmatch '^\d+\.\d+\.\d+$' -or
    $release.Commit -notmatch '^[0-9a-f]{40}$' -or
    $release.Thumbprint -notmatch '^[0-9A-Fa-f]{40}$') {
    throw 'Invalid local release manifest.'
}
$installer = Join-Path $output 'installer'
& "$PSScriptRoot/Assert-Package.ps1" -Version $release.Version -Thumbprint $release.Thumbprint `
    -PublishDirectory (Join-Path $output 'publish') -OutputDirectory $installer
$checksums = @(Get-ChildItem -LiteralPath $installer -File |
    Where-Object Name -ne 'SHA256SUMS' | Sort-Object Name | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.Name)"
    })
$saved = @(Get-Content -LiteralPath (Join-Path $installer 'SHA256SUMS'))
if (($checksums -join "`n") -cne ($saved -join "`n")) { throw 'Release assets changed after checksum generation.' }
$notes = Join-Path $output 'release-notes.md'
if (-not (Test-Path -LiteralPath $notes -PathType Leaf)) { throw 'Release notes are missing.' }
$repository = 'zolij/verse-data-gateway'
$status = gh api "repos/$repository/compare/$($release.Commit)...main" --jq .status
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the source commit against the remote main branch.' }
if ($status -notin @('ahead', 'identical')) { throw 'The release commit must already be part of the remote main branch.' }
$tag = "v$($release.Version)"
$tags = @(gh api --paginate "repos/$repository/releases" --jq '.[].tag_name')
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect existing releases.' }
$refs = @(gh api "repos/$repository/git/matching-refs/tags/$tag" --jq '.[].ref')
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect existing tags.' }
if ($tags -contains $tag -or $refs -contains "refs/tags/$tag") { throw 'Version or tag already exists; nothing will be overwritten.' }
if ((Read-Host "Upload $tag to $repository as a draft? Type UPLOAD to confirm") -cne 'UPLOAD') {
    throw 'Draft upload was not approved; nothing was uploaded.'
}
$assets = @(Get-ChildItem -LiteralPath $installer -File | ForEach-Object FullName)
gh release create $tag @assets --repo $repository --target $release.Commit `
    --title "Verse Data Gateway $($release.Version)" --notes-file $notes --draft --latest=false
if ($LASTEXITCODE -ne 0) { throw 'Draft upload failed. Inspect GitHub before retrying; do not overwrite any existing release.' }
Write-Output 'Uploaded a draft only. Review all assets and notes, then explicitly publish it as a stable latest release.'
