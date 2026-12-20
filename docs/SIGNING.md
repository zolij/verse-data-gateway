# Local code signing and releases

## Release policy

Stable `X.Y.Z` releases must be signed and verified locally before publication.
The GitHub **Release installer** workflow accepts only `X.Y.Z-preview.N` and
publishes **UNSIGNED PREVIEW** prereleases, never latest. CI has no signing
certificate, OTP secret or signing-account access. No self-hosted runner is required.

This procedure supports local signing; it does not claim that a certificate
has already been activated or that a signed release exists. Until setup and
real Windows verification succeed, only unsigned previews can be published.
Read each release's notes for its actual signing status. See
[Windows trust and warnings](INSTALLATION.md#windows-trust-and-warnings):
signing does not guarantee SmartScreen reputation or override security policies.

## One-time setup

Use [Certum Open Source Code Signing in the Cloud](https://shop.certum.eu/open-source-code-signing-on-simplysign.html).
It does not require a physical card or reader. The private key remains in
Certum's cloud HSM, not in a downloadable PFX or this repository.

The [issuance requirements](https://support.certum.eu/en/code-signing-required-documents/)
include identity verification and a publicly identifiable open-source project.
This tier is for individuals; the certificate includes their name with
**Open Source Developer**. Commercial software distribution can cause
revocation. Verify eligibility, validity, renewal cost and current terms before
ordering; purchase does not guarantee issuance.

On the Windows machine used to sign:

1. Activate the certificate and install the SimplySign mobile application on
   your phone and SimplySign Desktop on Windows, following the
   [official installation guide](https://support.certum.eu/en/installation-of-the-simplysign-applications/).
2. Install PowerShell 7, the repository's pinned .NET SDK and the Windows SDK
   signing tools. The script uses `signtool.exe` from PATH or the newest installed
   Windows SDK's x64 tools.
3. Sign in to SimplySign Desktop using the phone-generated code, under the same
   Windows account that runs the release script. Do not export the OTP seed,
   store it on GitHub, or pass PINs/OTPs to scripts.
4. Locate your certificate:

   ```powershell
   Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
       Select-Object Subject, Thumbprint, NotAfter, HasPrivateKey
   ```

   Select the intended certificate's 40-hex-character SHA-1 thumbprint, not an
   arbitrary first certificate. This selects its identity; files are signed
   using SHA256. First prove signing and RFC3161 timestamping on a test binary
   using Certum's [SignTool instructions](https://support.certum.eu/en/signing-the-code-using-tools-like-signtool-and-jarsigner-instruction/).

Protect the machine and review the source before signing. A logged-in SimplySign
session grants signing access to processes running under your account.
Close the session after use. No code should automate or capture this login.

## Build a signed stable release

From a clean, reviewed checkout, in PowerShell 7:

```powershell
$thumbprint = '<your 40-hex-character certificate thumbprint>'
./build/Release.ps1 -Version 0.2.0 -Thumbprint $thumbprint
```

Replace the placeholder and use a new version. The script runs the .NET tests,
builds a self-contained Windows x64 application and verifies signing and
packaging. It refuses dirty source, source changes during the build or an existing output directory. An explicit
`-OutputDirectory` can select another new directory, but it must be outside
the checkout or Git-ignored (for example, beneath `artifacts/`). An unignored
directory inside the checkout is rejected before building or signing, because
its generated files would otherwise invalidate the clean-source check.

The pipeline signs project binaries first, then uses Velopack signing for its
generated updater/launcher and inner Setup, embeds that signed Setup in the
privacy-notice wrapper, and finally signs the outer Setup. Every new signature
uses SHA256 and an RFC3161 timestamp from `http://time.certum.pl`.
The file allowlist excludes unrelated third-party DLLs/EXEs; existing trusted
upstream signatures are preserved.

Verification checks Windows trust, timestamps, the selected publisher,
project product/version metadata, unchanged signed project files inside the
full update package and both update feeds. The package is never modified
after feed checksums are generated. Final installer hashes go into `SHA256SUMS`.
An expired session, signing failure or failed verification stops the build;
there is no unsigned stable fallback.

Outputs are under `artifacts/releases/0.2.0`: `installer/` contains the complete
release assets; `publish/` supports package verification; `release.json` records
the source commit/version/thumbprint; `release-notes.md` supplies the notes.
**This command uploads nothing and creates no GitHub release.**

## Verify installation and upgrade

Before uploading, exercise install, restart, download/installation approval,
upgrade, settings/DPAPI preservation and uninstall on a clean Windows test
profile. Do not run the installer test over a real installation: it refuses
existing application files, settings or startup registration.

To test a signed upgrade, build the next patch version locally too, then use:

```powershell
./build/Release.ps1 -Version 0.2.1 -Thumbprint $thumbprint
./build/Test-Installer.ps1 `
    -Installer (Get-ChildItem artifacts/releases/0.2.0/installer/*Setup.exe).FullName `
    -Version 0.2.0 -Thumbprint $thumbprint `
    -UpgradeFeed artifacts/releases/0.2.1/installer
```

Copy the complete local output directories to the clean test machine if needed;
verification uses public signatures, not the signing key. The test upgrade must
not be uploaded as part of the earlier release. CI keeps its synthetic unsigned
upgrade test, which is not a substitute for real signed Windows verification.

## Upload a draft, then publish separately

First ensure the source commit is on the remote `main` branch. Push/merge is a
separate maintainer action, not a side effect of the release scripts.
Authenticate the GitHub CLI locally with appropriate repository permissions.

```powershell
./build/Publish-Draft.ps1 -Directory artifacts/releases/0.2.0
```

This re-verifies package signatures, feed hashes and `SHA256SUMS`, checks the
recorded commit is part of remote `main`, rejects existing release versions/tags,
and asks you to type **UPLOAD**. It uploads all installer/feed assets to a
**draft only**, targeting the recorded commit. It cannot publish publicly or
overwrite a release.

Review the draft, all assets and notes on GitHub. Then explicitly publish as a
stable release, not a prerelease, and mark it latest. Do not edit the packages
after verification or reuse a version. A failed partial upload requires manual
inspection; the script will not clobber an existing draft on retry.

## Privacy

SimplySign contacts Certum for authentication and signing operations under its
service terms. These release scripts do not supply gameplay data, receiver
settings, API keys or usage records to the signing service. Public certificate
identity is visible in signed files. GitHub hosts the release/update assets.

Application network activity and controls remain described in
[installation](INSTALLATION.md) and [usage statistics](USAGE-STATISTICS.md).
Hosting providers' policies: [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)
and [Cloudflare](https://www.cloudflare.com/privacypolicy/).

Velopack may write local installer/updater diagnostic logs and package caches
containing versions, paths and errors. They are separate from game telemetry;
the updater receives no gameplay values and does not create a gameplay archive.
