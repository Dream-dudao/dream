param([switch]$SelfContained, [switch]$Arm64)

# ASCII-only output: avoids mojibake under Windows PowerShell 5.1 (UTF-8 without BOM).
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $rid = if ($Arm64) { 'win-arm64' } else { 'win-x64' }
    $flags = @(
        '-c', 'Release',
        '-r', $rid,
        "--self-contained:$($SelfContained.IsPresent.ToString().ToLower())",
        '-p:PublishSingleFile=true',
        '-p:IncludeNativeLibrariesForSelfExtract=true'
    )
    Write-Host "dotnet publish $($flags -join ' ')"
    dotnet publish @flags
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish FAILED: $LASTEXITCODE" }
    Write-Host ""
    Write-Host "Output: bin\Release\net8.0-windows10.0.19041.0\$rid\publish\DucaoNative.exe"
    Write-Host "IMPORTANT: keep site.html next to the .exe (11MB offline site)."
}
finally {
    Pop-Location
}
