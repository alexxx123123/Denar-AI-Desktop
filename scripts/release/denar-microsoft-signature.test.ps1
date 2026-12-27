# Run under both Windows PowerShell 5.1 and PowerShell 7 before building.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\..\resources\denar-updater\Verify-MicrosoftSignature.ps1')
function New-TestSignature([string]$Status, [string]$Subject) {
    return [pscustomobject]@{
        Status = $Status
        SignerCertificate = [pscustomobject]@{
            SubjectName = [System.Security.Cryptography.X509Certificates.X500DistinguishedName]::new($Subject)
        }
    }
}
$cases = @(
    @{ Name='Windows signer'; Status='Valid'; Subject='CN=Microsoft Windows, O=Microsoft Corporation, C=US'; Expected=$true },
    @{ Name='Corporation signer'; Status='Valid'; Subject='CN=Microsoft Corporation, O=Microsoft Corporation, C=US'; Expected=$true },
    @{ Name='Invalid signature'; Status='HashMismatch'; Subject='CN=Microsoft Windows, O=Microsoft Corporation, C=US'; Expected=$false },
    @{ Name='Untrusted chain'; Status='NotTrusted'; Subject='CN=Microsoft Corporation, O=Microsoft Corporation, C=US'; Expected=$false },
    @{ Name='Imitator'; Status='Valid'; Subject='CN=Microsoft Corporation, O=Other Corporation, C=US'; Expected=$false },
    @{ Name='Similar organization'; Status='Valid'; Subject='CN=Microsoft Windows, O=Microsoft Corporation LLC, C=US'; Expected=$false },
    @{ Name='Missing organization'; Status='Valid'; Subject='CN=Microsoft Corporation, C=US'; Expected=$false }
)
foreach ($case in $cases) {
    if ((Test-DenarMicrosoftSignature (New-TestSignature $case.Status $case.Subject)) -ne $case.Expected) { throw "Publisher regression: $($case.Name)" }
    Write-Host "PASS: $($case.Name)"
}
if (Test-DenarMicrosoftSignature ([pscustomobject]@{Status='Valid'; SignerCertificate=$null})) { throw 'Missing signer was accepted.' }
Write-Host 'PASS: missing signer rejected'
