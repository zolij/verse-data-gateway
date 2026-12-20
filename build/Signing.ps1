function Get-SigningArguments {
    param([Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint)
    if (-not $IsWindows) { throw 'Authenticode signing requires Windows.' }
    $certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Thumbprint" -ErrorAction Stop
    if (-not $certificate.HasPrivateKey -or
        $certificate.NotBefore -gt (Get-Date) -or $certificate.NotAfter -le (Get-Date) -or
        -not ($certificate.EnhancedKeyUsageList | Where-Object { $_.Value -eq '1.3.6.1.5.5.7.3.3' })) {
        throw 'The selected certificate must be valid, support Code Signing and have private-key access. Sign in to SimplySign Desktop first.'
    }
    return @('/sha1', $Thumbprint, '/s', 'My', '/fd', 'SHA256',
        '/tr', 'http://time.certum.pl', '/td', 'SHA256')
}

function Get-SignTool {
    $tool = Get-Command signtool.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($null -ne $tool) { return $tool.Source }
    $sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
    if (Test-Path -LiteralPath $sdk) {
        $versions = Get-ChildItem -LiteralPath $sdk -Directory |
            Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
            Sort-Object { [version]$_.Name } -Descending
        foreach ($version in $versions) {
            $path = Join-Path $version.FullName 'x64/signtool.exe'
            if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
        }
    }
    throw 'Install the Windows SDK signing tools or add signtool.exe to PATH.'
}

function Invoke-FileSigning {
    param(
        [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string[]]$Paths,
        [Parameter(Mandatory)][string]$Thumbprint
    )
    $arguments = @(Get-SigningArguments -Thumbprint $Thumbprint)
    $files = @($Paths | ForEach-Object { (Resolve-Path -LiteralPath $_ -ErrorAction Stop).Path })
    & (Get-SignTool) sign @arguments @files
    if ($LASTEXITCODE -ne 0) {
        throw 'Signing or timestamping failed. Check the SimplySign session and retry after signing in; no unsigned fallback is allowed.'
    }
}

function Get-PackSigningExclusion {
    # Velopack also creates these launchers in its temporary package directory.
    return '(?i)[\\/](?!(?:VerseDataGateway\.exe|VerseDataGateway(?:\.Core)?\.dll|Squirrel\.exe|Verse Data Gateway_ExecutionStub\.exe)$)[^\\/]+$'
}

function Assert-TrustedSignature {
    param(
        [Parameter(Mandatory)][string]$Path,
        [string]$Thumbprint = ''
    )
    if (-not $IsWindows) { throw 'Authenticode verification requires Windows.' }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing signed file: $Path" }
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    if ($signature.Status -ne 'Valid' -or $null -eq $signature.TimeStamperCertificate -or
        ($Thumbprint.Length -gt 0 -and $signature.SignerCertificate.Thumbprint -ne $Thumbprint)) {
        throw "Missing, invalid, unapproved or untimestamped signature: $Path"
    }
}
