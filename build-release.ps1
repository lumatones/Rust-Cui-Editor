param(
    [string]$Version = "",
    [string]$GitHubRepo = "lumatones/Rust-Cui-Editor",
    [string]$Notes = "",
    [string]$SignThumbprint = ""
)

$GitHubRepo = ($GitHubRepo -replace '^https?://github\.com/', '' -replace '\.git$', '').Trim('/')

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Authenticode signing (optional). Provide a code-signing certificate thumbprint from
# the user's certificate store to sign the shipped exes. Skipped silently when empty.
function Invoke-SignFile([string]$Path) {
    if (-not $SignThumbprint) { return }
    if (-not (Test-Path $Path)) { return }
    $cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object { $_.Thumbprint -eq $SignThumbprint } | Select-Object -First 1
    if (-not $cert) {
        Write-Host "  ! Signing cert with thumbprint $SignThumbprint not found — skipping signature for $(Split-Path -Leaf $Path)" -ForegroundColor DarkYellow
        return
    }
    Set-AuthenticodeSignature -FilePath $Path -Certificate $cert -HashAlgorithm SHA256 | Out-Null
    Write-Host "  Signed $(Split-Path -Leaf $Path)" -ForegroundColor DarkGray
}
Set-Location $root

# Single source of truth for the version: explicit -Version, otherwise updates/latest.json
$manifestPath = Join-Path $root "updates\latest.json"
$existingManifest = $null
if (Test-Path $manifestPath) {
    try { $existingManifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
}
if (-not $Version -and $existingManifest) { $Version = $existingManifest.version }
if (-not $Version) { $Version = "1.0.0" }

# Keep hand-written release notes when the same version is rebuilt (e.g. in CI)
if (-not $Notes -and $existingManifest -and $existingManifest.version -eq $Version -and $existingManifest.notes) {
    $Notes = $existingManifest.notes
}
if (-not $Notes) {
    $Notes = "Rust CUI Studio v$Version (Portable): зашифрованный vault ресурсов, автообновление и полный редактор CUI."
}
Write-Host "Building v$Version" -ForegroundColor DarkGray

Write-Host "=== 0. Bundling editor JS (esbuild) ===" -ForegroundColor Cyan
if (Test-Path "RustCuiStudio\tests\package.json") {
    Push-Location "RustCuiStudio\tests"
    try {
        npm ci | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
        npm run build:js
        if ($LASTEXITCODE -ne 0) { throw "esbuild bundle failed" }
    }
    finally {
        Pop-Location
    }
}

Write-Host "=== 1. Building RustCuiStudio v$Version ===" -ForegroundColor Cyan
dotnet build "RustCuiStudio\RustCuiStudio.csproj" -c Release -p:Version=$Version
if ($LASTEXITCODE -ne 0) { throw "RustCuiStudio build failed" }
if (Test-Path "RustCuiStudio\dist") { Remove-Item "RustCuiStudio\dist" -Recurse -Force }
dotnet publish "RustCuiStudio\RustCuiStudio.csproj" -c Release --no-restore -p:Version=$Version -o "RustCuiStudio\dist"
if ($LASTEXITCODE -ne 0) { throw "RustCuiStudio publish failed" }

Write-Host "=== 2. Building RustCuiLauncher v$Version ===" -ForegroundColor Cyan
dotnet build "RustCuiLauncher\RustCuiLauncher.csproj" -c Release -p:Version=$Version
if ($LASTEXITCODE -ne 0) { throw "RustCuiLauncher build failed" }
if (Test-Path "RustCuiLauncher\dist") { Remove-Item "RustCuiLauncher\dist" -Recurse -Force }
dotnet publish "RustCuiLauncher\RustCuiLauncher.csproj" -c Release --no-restore -p:Version=$Version -o "RustCuiLauncher\dist"
if ($LASTEXITCODE -ne 0) { throw "RustCuiLauncher publish failed" }

Write-Host "=== 3. Assembling Portable Package & Single-File Launcher EXE ===" -ForegroundColor Cyan
$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# 4.8 compiler not found at $csc" }

# Fail fast on a broken payload instead of publishing it
function Invoke-SelfTest([string]$Exe, [string]$Name) {
    $proc = Start-Process -FilePath $Exe -ArgumentList "--self-test" -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw "$Name self-test failed (exit $($proc.ExitCode))" }
    Write-Host "  $Name self-test OK" -ForegroundColor DarkGray
}

$releaseDir = Join-Path $root "Release"
$portableDir = Join-Path $releaseDir "Portable"
$appDir = Join-Path $portableDir "app"

if (Test-Path $portableDir) { Remove-Item $portableDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $appDir | Out-Null

# Remove pdbs from launcher dist and package standalone single-file RustCuiLauncher.exe
Get-ChildItem -Path "RustCuiLauncher\dist" -Filter "*.pdb" -Recurse | Remove-Item -Force
$launcherHostZip = Join-Path $root "RustCuiInstaller\launcher-host.zip"
if (Test-Path $launcherHostZip) { Remove-Item $launcherHostZip -Force }
Compress-Archive -Path "RustCuiLauncher\dist\*" -DestinationPath $launcherHostZip -CompressionLevel Optimal

$standaloneLauncherExe = Join-Path $releaseDir "RustCuiLauncher.exe"
if (Test-Path $standaloneLauncherExe) { Remove-Item $standaloneLauncherExe -Force }

& $csc /nologo /target:winexe /optimize+ `
    /r:System.dll `
    /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll `
    /r:System.IO.Compression.FileSystem.dll `
    /win32icon:"RustCuiLauncher\Icon.ico" `
    /resource:"$launcherHostZip,launcher-host.zip" `
    /out:"$standaloneLauncherExe" `
    "RustCuiInstaller\LauncherStub.cs"
if ($LASTEXITCODE -ne 0) { throw "Standalone RustCuiLauncher.exe compilation failed" }

Copy-Item $standaloneLauncherExe (Join-Path $portableDir "RustCuiLauncher.exe") -Force
Copy-Item -Path "RustCuiStudio\dist\*" -Destination $appDir -Recurse -Force
Get-ChildItem -Path $portableDir -Filter "*.pdb" -Recurse | Remove-Item -Force

$appDllPath = Join-Path $appDir "RustCuiStudio.dll"
$appSha256 = (Get-FileHash -Path $appDllPath -Algorithm SHA256).Hash.ToLowerInvariant()
$builtAt = (Get-Date).ToUniversalTime().ToString("O")

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# Write version.json & launcher.config.json (without UTF-8 BOM)
$verJson = @{
    version = $Version
    updatedAt = $builtAt
    appSha256 = $appSha256
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $appDir "version.json"), $verJson, $utf8NoBom)

$cfgJson = @{
    gitHubRepo = $GitHubRepo
    assetPattern = ".zip"
    autoCheckUpdates = $true
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $portableDir "launcher.config.json"), $cfgJson, $utf8NoBom)

# Create GitHub Release ZIP & Installer payload.zip
$zipName = "RustCuiStudio-Portable-v$Version.zip"
$zipPath = Join-Path $releaseDir $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path "$portableDir\*" -DestinationPath $zipPath -CompressionLevel Optimal

$payloadZip = Join-Path $root "RustCuiInstaller\payload.zip"
Copy-Item $zipPath $payloadZip -Force

Write-Host "=== 3b. Self-tests ===" -ForegroundColor Cyan
Invoke-SelfTest (Join-Path $root "RustCuiStudio\dist\RustCuiStudio.exe") "RustCuiStudio"
Invoke-SelfTest (Join-Path $root "RustCuiLauncher\dist\RustCuiLauncher.exe") "RustCuiLauncher"

Write-Host "=== 4. Building Single-File Portable Installer Setup EXE ===" -ForegroundColor Cyan

$setupExeName = "RustCuiStudio-Portable-Setup-v$Version.exe"
$setupExePath = Join-Path $releaseDir $setupExeName
if (Test-Path $setupExePath) { Remove-Item $setupExePath -Force }

# WPF assemblies live in a subfolder of the .NET Framework 4.8 reference dir.
$wpfDir = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\WPF"

& $csc /nologo /target:winexe /optimize+ `
    /r:System.dll `
    /r:System.Drawing.dll `
    /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll `
    /r:System.IO.Compression.FileSystem.dll `
    /r:WindowsBase.dll `
    /r:PresentationCore.dll `
    /r:PresentationFramework.dll `
    /r:System.Xaml.dll `
    /lib:"$wpfDir" `
    /win32icon:"RustCuiStudio\Icon.ico" `
    /resource:"$payloadZip,payload.zip" `
    /out:"$setupExePath" `
    "RustCuiInstaller\PortableSetup.cs"
if ($LASTEXITCODE -ne 0) { throw "PortableSetup compilation failed" }

Invoke-SelfTest $setupExePath "RustCuiStudio-Portable-Setup"

# Authenticode signing (no-op unless -SignThumbprint is provided)
if ($SignThumbprint) {
    Write-Host "=== 4b. Signing binaries ===" -ForegroundColor Cyan
    Invoke-SignFile (Join-Path $root "RustCuiStudio\dist\RustCuiStudio.exe")
    Invoke-SignFile (Join-Path $root "RustCuiLauncher\dist\RustCuiLauncher.exe")
    Invoke-SignFile $standaloneLauncherExe
    Invoke-SignFile $setupExePath
}

# Sync updates/ folder in repo root so launcher & users have standalone Launcher.exe, Setup.exe, ZIP, and latest.json
$updatesDir = Join-Path $root "updates"
if (Test-Path $updatesDir) { Remove-Item $updatesDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $updatesDir | Out-Null

Copy-Item $standaloneLauncherExe (Join-Path $updatesDir "RustCuiLauncher.exe") -Force
Copy-Item $zipPath (Join-Path $updatesDir $zipName) -Force
Copy-Item $setupExePath (Join-Path $updatesDir $setupExeName) -Force

$zipSize = (Get-Item $zipPath).Length
$zipSha256 = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$launcherSha256 = (Get-FileHash -Path $standaloneLauncherExe -Algorithm SHA256).Hash.ToLowerInvariant()
$latestJson = @{
    version = $Version
    updatedAt = $builtAt
    appSha256 = $appSha256
    zipSha256 = $zipSha256
    size = $zipSize
    assetName = $zipName
    downloadUrl = "https://raw.githubusercontent.com/$GitHubRepo/main/updates/$zipName"
    launcherSha256 = $launcherSha256
    launcherDownloadUrl = "https://raw.githubusercontent.com/$GitHubRepo/main/updates/RustCuiLauncher.exe"
    notes = $Notes
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $updatesDir "latest.json"), $latestJson, $utf8NoBom)

# Clean old temporary artifacts if present
Remove-Item "$releaseDir\InstallerFiles" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "$releaseDir\SingleSetupTest" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "$releaseDir\setup.sed" -Force -ErrorAction SilentlyContinue

Write-Host "=== Done! ===" -ForegroundColor Green
Get-ChildItem $releaseDir | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize
Write-Host "=== updates/ (GitHub Repo Auto-Update Files) ===" -ForegroundColor Cyan
Get-ChildItem $updatesDir | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize

Write-Host ""
Write-Host "DONE!" -ForegroundColor Green
Write-Host "  Portable Folder    : $portableDir"
Write-Host "  GitHub Release ZIP : $zipPath"
Write-Host "  Portable Setup EXE : $(Join-Path $releaseDir $setupExeName)"
