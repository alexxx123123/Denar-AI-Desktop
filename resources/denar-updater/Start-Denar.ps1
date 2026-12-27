# Optional one-click recovery; normal Denar AI.exe launch uses app-local CRT files.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Verify-MicrosoftSignature.ps1')
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$exe = Join-Path $root 'Denar AI.exe'
$probe = Join-Path $PSScriptRoot 'native-check.cjs'
$installer = Join-Path $PSScriptRoot 'vc_redist.x64.exe'
$logDir = Join-Path $env:LOCALAPPDATA 'DenarAI-Prebuilt'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'native-startup.log'
$stderr = Join-Path $logDir 'native-startup.error.log'

function Test-DenarNative {
    $oldRun = $env:ELECTRON_RUN_AS_NODE
    $oldAsar = $env:ELECTRON_NO_ASAR
    $oldOptions = $env:NODE_OPTIONS
    try {
        $env:ELECTRON_RUN_AS_NODE = '1'
        Remove-Item Env:ELECTRON_NO_ASAR, Env:NODE_OPTIONS -ErrorAction SilentlyContinue
        $proc = Start-Process -FilePath $exe -WorkingDirectory $root -ArgumentList ('"' + $probe + '"') -RedirectStandardOutput $log -RedirectStandardError $stderr -NoNewWindow -PassThru
        $null = $proc.Handle
        if (!$proc.WaitForExit(60000)) {
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            return $false
        }
        $proc.Refresh()
        return ($proc.ExitCode -eq 0 -and (Test-Path -LiteralPath $log) -and [bool](Select-String -LiteralPath $log -SimpleMatch 'DENAR_NATIVE_CHECK_OK' -Quiet))
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $oldRun
        $env:ELECTRON_NO_ASAR = $oldAsar
        $env:NODE_OPTIONS = $oldOptions
    }
}

function Test-SharedRuntimeCurrent {
    # Only repair after a failed probe and an absent/older shared runtime.
    $key = 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64'
    $runtime = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
    $local = Join-Path $root 'vcruntime140.dll'
    if (!$runtime -or $runtime.Installed -ne 1 -or !(Test-Path -LiteralPath $local)) { return $false }
    try {
        $installed = [version]("$($runtime.Version)".TrimStart([char[]]@('v','V')))
        $info = (Get-Item -LiteralPath $local).VersionInfo
        $needed = [version]::new($info.FileMajorPart, $info.FileMinorPart, $info.FileBuildPart, $info.FilePrivatePart)
        return ($installed -ge $needed -and (Test-Path -LiteralPath (Join-Path $env:WINDIR 'System32\vcruntime140_1.dll')) -and (Test-Path -LiteralPath (Join-Path $env:WINDIR 'System32\msvcp140.dll')))
    } catch { return $false }
}

try {
    if (!(Test-Path -LiteralPath $exe) -or !(Test-Path -LiteralPath $probe)) { throw 'Incomplete extraction. Extract the entire official Denar ZIP again.' }
    Write-Host 'Checking Denar native dependencies...'
    if (!(Test-DenarNative)) {
        if (Test-SharedRuntimeCurrent) { throw 'Native check failed although the shared Visual C++ runtime is current. Do not reinstall it unnecessarily.' }
        $signature = Get-AuthenticodeSignature -LiteralPath $installer
        if (!(Test-DenarMicrosoftSignature $signature)) {
            throw "Bundled Microsoft installer did not pass signature verification ($($signature.Status)); publisher: $($signature.SignerCertificate.Subject). No installation attempted."
        }
        Write-Host 'A required runtime may be missing or outdated. Windows may ask for administrator approval.'
        $repair = Start-Process -FilePath $installer -ArgumentList '/install','/passive','/norestart' -Verb RunAs -Wait -PassThru
        if ($repair.ExitCode -notin 0, 1638, 3010) { throw "Microsoft runtime setup returned $($repair.ExitCode)." }
        if (!(Test-DenarNative)) {
            if ($repair.ExitCode -eq 3010) { throw 'Microsoft runtime setup requested a restart. Restart Windows and launch Denar again.' }
            throw 'Native check still failed after runtime setup. No further installation attempted.'
        }
    }
    Write-Host 'Dependencies ready. Opening Denar AI...'
    # No Node-only flags may leak into the normal GUI process.
    Remove-Item Env:ELECTRON_RUN_AS_NODE, Env:ELECTRON_NO_ASAR, Env:NODE_OPTIONS -ErrorAction SilentlyContinue
    Start-Process -FilePath $exe -WorkingDirectory $root
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host "Diagnostic: $log"
    Write-Host "Errors: $stderr"
    exit 1
}
