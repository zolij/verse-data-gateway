$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot/../../build/Signing.ps1"

$exclusion = Get-PackSigningExclusion
foreach ($root in @('C:\build\publish\', '/tmp/publish/')) {
    foreach ($name in @('VerseDataGateway.exe', 'VerseDataGateway.dll', 'VerseDataGateway.Core.dll',
        'Squirrel.exe', 'Verse Data Gateway_ExecutionStub.exe')) {
        if (($root + $name) -match $exclusion) { throw "Excluded a project/generated signing target: $name" }
    }
    foreach ($name in @('Google.Protobuf.dll', 'Microsoft.AspNetCore.dll', 'Update.exe',
        'Other_ExecutionStub.exe', 'Other.dll', 'VerseDataGateway.dll.backup')) {
        if (($root + $name) -notmatch $exclusion) { throw "Would sign a third-party or unexpected file: $name" }
    }
}

foreach ($thumbprint in @('invalid', ('A' * 39), ('G' * 40), ('A' * 41))) {
    $rejected = $false
    try { Get-SigningArguments -Thumbprint $thumbprint | Out-Null }
    catch [System.Management.Automation.ParameterBindingException] { $rejected = $true }
    if (-not $rejected) { throw 'Invalid certificate thumbprint was accepted.' }
}
if ($IsWindows) {
    $unsigned = Join-Path ([IO.Path]::GetTempPath()) ('vdg-signing-test-' + [guid]::NewGuid().ToString('N') + '.exe')
    try {
        [IO.File]::WriteAllText($unsigned, 'synthetic unsigned signing test')
        $rejected = $false
        try { Assert-TrustedSignature -Path $unsigned -Thumbprint ('A' * 40) }
        catch { if ($_.Exception.Message -notlike 'Missing, invalid, unapproved*') { throw }; $rejected = $true }
        if (-not $rejected) { throw 'An unsigned file passed release signature verification.' }
    } finally {
        Remove-Item -LiteralPath $unsigned
    }
    function Get-Item {
        param($LiteralPath, $ErrorAction)
        return $script:certificate
    }
    $certificate = [pscustomobject]@{
        HasPrivateKey = $true
        NotBefore = (Get-Date).AddDays(-1)
        NotAfter = (Get-Date).AddDays(1)
        EnhancedKeyUsageList = @([pscustomobject]@{ Value = '1.3.6.1.5.5.7.3.3' })
    }
    Get-SigningArguments -Thumbprint ('A' * 40) | Out-Null
    foreach ($failure in @('private-key', 'expired', 'not-yet-valid', 'wrong-usage')) {
        $invalid = $certificate.PSObject.Copy()
        switch ($failure) {
            'private-key' { $invalid.HasPrivateKey = $false }
            'expired' { $invalid.NotAfter = (Get-Date).AddDays(-1) }
            'not-yet-valid' { $invalid.NotBefore = (Get-Date).AddDays(1) }
            'wrong-usage' { $invalid.EnhancedKeyUsageList = @() }
        }
        $script:certificate = $invalid
        $rejected = $false
        try { Get-SigningArguments -Thumbprint ('A' * 40) | Out-Null }
        catch { if ($_.Exception.Message -notlike 'The selected certificate must*') { throw }; $rejected = $true }
        if (-not $rejected) { throw "Accepted invalid certificate: $failure" }
        $script:certificate = $certificate = [pscustomobject]@{
            HasPrivateKey = $true
            NotBefore = (Get-Date).AddDays(-1)
            NotAfter = (Get-Date).AddDays(1)
            EnhancedKeyUsageList = @([pscustomobject]@{ Value = '1.3.6.1.5.5.7.3.3' })
        }
    }
    Remove-Item -LiteralPath Function:\Get-Item
} else {
    Write-Output 'Windows certificate preflight cases require Windows and were not run.'
}
Write-Output 'Verified signing exclusions and invalid thumbprints.'
