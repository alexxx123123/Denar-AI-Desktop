# Build-only: package licensed x64 Visual C++ redist files from Visual Studio.
param([Parameter(Mandatory = $true)][string]$AppRoot, [switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\..\resources\denar-updater\Verify-MicrosoftSignature.ps1')
$AppRoot = (Resolve-Path -LiteralPath $AppRoot).Path
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio installation locator is missing.' }
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if ($LASTEXITCODE -ne 0 -or !$vs) { throw 'Visual Studio C++ tools not found.' }
$vs = $vs | Select-Object -First 1
$redistRoot = Join-Path $vs 'VC\Redist\MSVC'
$versions = @(Get-ChildItem -LiteralPath $redistRoot -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } -Descending)
$crt = $null
$versionDir = $null
foreach ($version in $versions) {
    $x64 = Join-Path $version.FullName 'x64'
    if (!(Test-Path -LiteralPath $x64)) { continue }
    $crt = Get-ChildItem -LiteralPath $x64 -Directory -Filter 'Microsoft.VC*.CRT' | Select-Object -First 1
    if ($crt) { $versionDir = $version.FullName; break }
}
if (!$crt) { throw 'Licensed x64 app-local Visual C++ CRT files not found.' }
$runtime = @{}
# CRT and OpenMP are the redistributable runtime families, not Windows system DLLs.
$dirs = @($crt) + @(Get-ChildItem -LiteralPath $crt.Parent.FullName -Directory -Filter 'Microsoft.VC*.OpenMP')
foreach ($dir in $dirs) {
    foreach ($dll in Get-ChildItem -LiteralPath $dir.FullName -File -Filter '*.dll') {
        if ($runtime.ContainsKey($dll.Name)) { throw "Duplicate runtime DLL: $($dll.Name)" }
        $runtime[$dll.Name] = $dll.FullName
    }
}
foreach ($required in @('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')) {
    if (!$runtime.ContainsKey($required)) { throw "Missing redistributable $required" }
}
# Add only redistributable files. Validate the installer independently before shipping it.
function Confirm-MicrosoftSignature([string]$File) {
    $signature = Get-AuthenticodeSignature -LiteralPath $File
    if (!(Test-DenarMicrosoftSignature $signature)) {
        throw "Microsoft Authenticode verification failed: $File ($($signature.Status)); publisher: $($signature.SignerCertificate.Subject)"
    }
}
foreach ($file in $runtime.Values) { Confirm-MicrosoftSignature $file }
if ($VerifyOnly) {
    Write-Host "Verified $($runtime.Count) Microsoft CRT/OpenMP libraries from $versionDir"
    return
}

$tools = Join-Path $vs 'VC\Tools\MSVC'
$dumpbin = $null
foreach ($version in (Get-ChildItem -LiteralPath $tools -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } -Descending)) {
    $candidate = Join-Path $version.FullName 'bin\Hostx64\x64\dumpbin.exe'
    if (Test-Path -LiteralPath $candidate) { $dumpbin = $candidate; break }
}
if (!$dumpbin) { throw 'Visual Studio dumpbin.exe is missing.' }

# Snapshot the files before adding runtimes to avoid rescanning the copies.
$targets = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
[void]$targets.Add($AppRoot)
$nativeFiles = @(Get-ChildItem -LiteralPath $AppRoot -Recurse -File | Where-Object { $_.Extension -in '.node', '.dll', '.exe' })
$bindingFolder = Join-Path $AppRoot 'resources\app.asar.unpacked\node_modules\@node-rs\xxhash-win32-x64-msvc'
if (!(Test-Path -LiteralPath $bindingFolder)) { throw 'Packaged Windows xxhash binding folder missing.' }
$bindings = @(Get-ChildItem -LiteralPath $bindingFolder -File -Filter '*.node')
if ($bindings.Count -ne 1) { throw 'Expected exactly one Windows x64 xxhash native binding.' }
[void]$targets.Add($bindingFolder)
foreach ($file in $nativeFiles) {
    # Some resources include non-Windows binaries. Inspect only Portable Executable files.
    $stream = [IO.File]::OpenRead($file.FullName)
    $reader = [IO.BinaryReader]::new($stream)
    $isX64 = $false
    try {
        if ($stream.Length -ge 64 -and $reader.ReadUInt16() -eq 0x5A4D) {
            $stream.Position = 60
            $offset = $reader.ReadUInt32()
            if ($offset -le ($stream.Length - 6)) {
                $stream.Position = $offset
                $isX64 = ($reader.ReadUInt32() -eq 0x00004550 -and $reader.ReadUInt16() -eq 0x8664)
            }
        }
    } finally { $reader.Dispose() }
    if (!$isX64) { continue }
    $imports = & $dumpbin /nologo /dependents $file.FullName 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Cannot inspect PE dependencies: $($file.FullName)" }
    foreach ($line in $imports) {
        $name = "$line".Trim().ToLowerInvariant()
        if ($name -match '^(msvcp140[^ ]*|vcruntime140[^ ]*|concrt140[^ ]*|vcomp140[^ ]*|mfc140[^ ]*|vccorlib140[^ ]*)\.dll$') {
            if (!$runtime.ContainsKey($name)) { throw "Required app-local runtime $name is unavailable for $($file.Name)" }
            [void]$targets.Add($file.DirectoryName)
        }
    }
}
# Add a full, consistent CRT set to each importing folder: native DLL search may start
# beside the addon rather than the Electron executable.
foreach ($target in $targets) {
    foreach ($name in $runtime.Keys) {
        $dest = Join-Path $target $name
        if (Test-Path -LiteralPath $dest) {
            if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $runtime[$name] -Algorithm SHA256).Hash) { continue }
            # Replace only genuine Microsoft libraries, never downgrade them.
            Confirm-MicrosoftSignature $dest
            $existing = (Get-Item -LiteralPath $dest).VersionInfo
            $sourceInfo = (Get-Item -LiteralPath $runtime[$name]).VersionInfo
            $existingVersion = [version]::new($existing.FileMajorPart, $existing.FileMinorPart, $existing.FileBuildPart, $existing.FilePrivatePart)
            $sourceVersion = [version]::new($sourceInfo.FileMajorPart, $sourceInfo.FileMinorPart, $sourceInfo.FileBuildPart, $sourceInfo.FilePrivatePart)
            if ($existingVersion -gt $sourceVersion) { throw "Cannot downgrade newer Microsoft runtime: $dest" }
        }
        Copy-Item -LiteralPath $runtime[$name] -Destination $dest -Force
    }
}
$recovery = Join-Path $AppRoot 'resources\denar-updater'
$installer = Join-Path $recovery 'vc_redist.x64.exe'
$source = Get-ChildItem -LiteralPath $versionDir -Recurse -File -Filter 'vc_redist.x64.exe' | Select-Object -First 1
if ($source) {
    Copy-Item -LiteralPath $source.FullName -Destination $installer
} else {
    # Official Microsoft permalink, Authenticode checked before packaging and again before installation.
    Invoke-WebRequest -Uri 'https://aka.ms/vc14/vc_redist.x64.exe' -OutFile $installer -TimeoutSec 120
}
Confirm-MicrosoftSignature $installer
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\..\resources\denar-updater\Start Denar AI.cmd') -Destination $AppRoot
Write-Host "Bundled Visual C++ $([IO.Path]::GetFileName($versionDir)); $($runtime.Count) libraries in $($targets.Count) runtime directories."
Write-Host "Official signed fallback installer: $((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash)"
