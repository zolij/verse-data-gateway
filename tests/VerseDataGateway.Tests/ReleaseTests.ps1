$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$build = "$PSScriptRoot/../../build"

function Assert-Rejected([scriptblock]$Action, [string]$Message) {
    $rejected = $false
    try { & $Action | Out-Null }
    catch {
        if ($_.Exception.Message -notlike $Message) { throw }
        $rejected = $true
    }
    if (-not $rejected) { throw "Expected rejection: $Message" }
}

$workflow = Get-Content -LiteralPath "$PSScriptRoot/../../.github/workflows/release.yml" -Raw
$policy = [regex]::Match($workflow,
    '(?ms)      - name: Validate release policy before building\r?\n.*?        run: \|\r?\n(?<code>.*?)(?=      -)')
if (-not $policy.Success) { throw 'Could not locate the actual workflow release policy.' }
$code = $policy.Groups['code'].Value -replace '(?m)^          ', ''
$validate = [scriptblock]::Create($code)
$tags = @()
$ghCalls = 0
function gh {
    if ($args[0] -ne 'api') { throw 'A test attempted to publish a release.' }
    $script:ghCalls++
    $global:LASTEXITCODE = 0
    return $script:tags
}
$oldVersion = $env:RELEASE_VERSION
$oldRepository = $env:GITHUB_REPOSITORY
try {
    $env:GITHUB_REPOSITORY = 'example/test'
    foreach ($version in @('1.2.3', '1.2.3-preview', '1.2.3-beta.1', '1.2.3-preview.1-extra')) {
        $env:RELEASE_VERSION = $version
        Assert-Rejected $validate 'This workflow publishes unsigned previews only*'
    }
    if ($ghCalls -ne 0) { throw 'Rejected versions contacted GitHub before validation.' }
    $env:RELEASE_VERSION = '1.2.3-preview.4'
    & $validate
    if ($ghCalls -ne 1) { throw 'The valid preview did not check existing releases.' }
    $tags = @('v1.2.3-preview.4')
    Assert-Rejected $validate 'Release already exists*'
} finally {
    $env:RELEASE_VERSION = $oldVersion
    $env:GITHUB_REPOSITORY = $oldRepository
}

$temporary = Join-Path ([IO.Path]::GetTempPath()) ('vdg-release-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temporary | Out-Null
$gitState = [pscustomobject]@{ Dirty = @(' M README.md'); IgnoreChecks = 0 }
$gitExecutable = (Get-Command git -CommandType Application | Select-Object -First 1).Source
Set-Item -Path Function:\git -Value {
    if ($args[0] -eq 'check-ignore') {
        $gitState.IgnoreChecks++
        & $gitExecutable @args
        return
    }
    $global:LASTEXITCODE = 0
    if ($args[0] -eq 'status') { return $gitState.Dirty }
    if ($args[0] -eq 'rev-parse') { return ('a' * 40) }
    throw 'Unexpected git operation in a release test.'
}.GetNewClosure()
try {
    $probe = Join-Path $temporary 'mock-scope.ps1'
    [IO.File]::WriteAllText($probe, 'git status --porcelain')
    $probeResult = @(& $probe)
    if ($probeResult.Count -ne 1 -or $probeResult[0] -cne ' M README.md') {
        throw 'The git mock lost its state when invoked from another script.'
    }
    $gitState.Dirty = @()
    if (@(& $probe).Count -ne 0) { throw 'The nested git mock did not observe updated test state.' }
    $checkout = (Resolve-Path -LiteralPath "$build/..").Path
    $inside = Join-Path $checkout ('local-release-test-' + [guid]::NewGuid().ToString('N'))
    $ignored = Join-Path $checkout ('artifacts/releases/test-' + [guid]::NewGuid().ToString('N'))
    $ignoreProbe = Join-Path $temporary 'mock-ignore-scope.ps1'
    [IO.File]::WriteAllText($ignoreProbe, 'param($Directory); git check-ignore --quiet -- $Directory')
    & $ignoreProbe ($ignored + [IO.Path]::DirectorySeparatorChar)
    if ($LASTEXITCODE -ne 0) { throw 'An ignored output directory was not recognized.' }
    & $ignoreProbe ($inside + [IO.Path]::DirectorySeparatorChar)
    if ($LASTEXITCODE -ne 1) { throw 'An unignored output directory was not recognized.' }
    $output = Join-Path $temporary 'output'
    if ($IsWindows) {
        $gitState.Dirty = @(' M README.md')
        $location = (Get-Location).Path
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $output } `
            'Commit or remove source changes*'
        if ((Get-Location).Path -ne $location -or (Test-Path -LiteralPath $output)) {
            throw 'A rejected release changed the working location or created artifacts.'
        }
        $gitState.Dirty = @()
        New-Item -ItemType Directory -Path $output | Out-Null
        $marker = Join-Path $output 'existing-artifact'
        [IO.File]::WriteAllText($marker, 'keep')
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $output } `
            'Use a new output directory*'
        if ([IO.File]::ReadAllText($marker) -cne 'keep') { throw 'A rejected release overwrote an existing artifact.' }
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $inside } `
            'Release output inside the checkout must be Git-ignored*'
        if (Test-Path -LiteralPath $inside) { throw 'An unignored release output was created before rejection.' }
        function Get-Item {
            param($LiteralPath, $ErrorAction)
            throw 'Synthetic certificate preflight reached.'
        }
        $relativeIgnored = [IO.Path]::GetRelativePath($checkout, $ignored)
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $relativeIgnored } `
            'Synthetic certificate preflight reached.'
        $before = $gitState.IgnoreChecks
        $external = Join-Path $temporary 'external-release'
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $external } `
            'Synthetic certificate preflight reached.'
        $sibling = $checkout + '-release-test-' + [guid]::NewGuid().ToString('N')
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $sibling } `
            'Synthetic certificate preflight reached.'
        if ($gitState.IgnoreChecks -ne $before -or (Test-Path -LiteralPath $ignored) -or
            (Test-Path -LiteralPath $external) -or (Test-Path -LiteralPath $sibling)) {
            throw 'Ignored/external output preflight checked an external path or created artifacts.'
        }
        Remove-Item -LiteralPath Function:\Get-Item
        @{ Version = @('1.2.3'); Commit = ('a' * 40); Thumbprint = ('A' * 40) } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'release.json')
        $before = $ghCalls
        Assert-Rejected { & "$build/Publish-Draft.ps1" -Directory $output } 'Invalid local release manifest.'
        if ($ghCalls -ne $before) { throw 'An invalid draft contacted GitHub.' }
    } else {
        Assert-Rejected { & "$build/Release.ps1" -Version 1.2.3 -Thumbprint ('A' * 40) -OutputDirectory $output } `
            'Local signed releases require Windows.'
        if (Test-Path -LiteralPath $output) { throw 'An unsupported release created artifacts.' }
        Write-Output 'Windows dirty-source, output-preflight and draft-manifest cases were not run.'
    }
} finally {
    Remove-Item -LiteralPath $temporary -Recurse
}
Write-Output 'Verified actual preview release policy and local release guards without publishing.'
