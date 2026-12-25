param(
    [Parameter(Mandatory=$true)][string]$ZipPath,
    [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $root = [IO.Path]::GetFullPath($Destination).TrimEnd('\') + '\'
    $archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
        [long]$total = 0
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName.Replace('\','/')
            $relative = $name.TrimEnd('/')
            if (!$relative -or $name.StartsWith('/') -or $name.Contains(':')) { throw 'Invalid archive path.' }
            foreach ($part in $relative.Split('/')) {
                if (!$part -or $part -eq '.' -or $part -eq '..' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '[<>:"|?*\x00-\x1f]' -or $part -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') { throw 'Unsafe archive path.' }
            }
            $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root,$relative.Replace('/','\')))
            if (!$target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { throw 'Archive path escaped destination.' }
            if (!$seen.Add($target)) { throw 'Duplicate archive path.' }
            if ((($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000 -or ($entry.ExternalAttributes -band 0x400)) { throw 'Archive contains a symbolic link or reparse point.' }
            $total += $entry.Length
            if ($total -gt 12GB) { throw 'Archive exceeds extraction size limit.' }
        }
    } finally { $archive.Dispose() }
    # Windows 10/11 built-in tar supports ZIP archives.
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tar) {
        & $tar.Source -xf $ZipPath -C $Destination
        if ($LASTEXITCODE -ne 0) { throw 'Windows tar extraction failed.' }
    } else {
        [IO.Compression.ZipFile]::ExtractToDirectory($ZipPath,$Destination)
    }
    exit 0
} catch {
    Write-Error $_.Exception.Message
    exit 1
}
