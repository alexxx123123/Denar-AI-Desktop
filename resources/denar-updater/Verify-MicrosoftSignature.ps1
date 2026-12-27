# Verify the Windows Authenticode trust result AND the certificate's publisher organization.
# Microsoft uses multiple common names (including Microsoft Windows) for its signed components.
function Test-DenarMicrosoftSignature($Signature) {
    if (!$Signature -or $Signature.Status -ne 'Valid' -or !$Signature.SignerCertificate) { return $false }
    try {
        $subject = $Signature.SignerCertificate.SubjectName.Decode([System.Security.Cryptography.X509Certificates.X500DistinguishedNameFlags]::UseNewLines)
        $organizations = @($subject -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^O\s*=' })
        return ($organizations.Count -eq 1 -and $organizations[0] -match '^O\s*=\s*(?:Microsoft Corporation|"Microsoft Corporation")$')
    } catch { return $false }
}
