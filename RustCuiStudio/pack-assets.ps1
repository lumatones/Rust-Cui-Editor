param(
    [Parameter(Mandatory = $true)][string]$WwwRootDir,
    [Parameter(Mandatory = $true)][string]$VaultPath,
    [Parameter(Mandatory = $true)][string]$KeyCsPath
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression

$wwwFull = [System.IO.Path]::GetFullPath($WwwRootDir).TrimEnd('\', '/')
if (-not (Test-Path $wwwFull)) {
    throw "wwwroot directory not found: $wwwFull"
}

$vaultDir = Split-Path -Parent $VaultPath
$keyDir = Split-Path -Parent $KeyCsPath
if (-not (Test-Path $vaultDir)) { New-Item -ItemType Directory -Force -Path $vaultDir | Out-Null }
if (-not (Test-Path $keyDir)) { New-Item -ItemType Directory -Force -Path $keyDir | Out-Null }

# 1. Pack all wwwroot files into an in-memory ZIP archive
$zipMs = New-Object System.IO.MemoryStream
$archive = New-Object System.IO.Compression.ZipArchive($zipMs, [System.IO.Compression.ZipArchiveMode]::Create, $true)
try {
    $files = Get-ChildItem -Path $wwwFull -Recurse -File | Sort-Object FullName
    foreach ($f in $files) {
        $rel = $f.FullName.Substring($wwwFull.Length + 1).Replace('\', '/')
        $entry = $archive.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
        $es = $entry.Open()
        try {
            $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
            $es.Write($bytes, 0, $bytes.Length)
        }
        finally {
            $es.Dispose()
        }
    }
}
finally {
    $archive.Dispose()
}
$plainZip = $zipMs.ToArray()
$zipMs.Dispose()

# 2. Generate random per-build AES-256 key, HMAC-SHA256 key, IV, and XOR masks.
#    The key is embedded in the binary, so this is obfuscation/packaging, not a secret.
$rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
$aesKey = New-Object byte[] 32
$hmacKey = New-Object byte[] 32
$iv = New-Object byte[] 16
$aesMask = New-Object byte[] 32
$hmacMask = New-Object byte[] 32
$rng.GetBytes($aesKey)
$rng.GetBytes($hmacKey)
$rng.GetBytes($iv)
$rng.GetBytes($aesMask)
$rng.GetBytes($hmacMask)
$rng.Dispose()

# 3. Encrypt ZIP payload with AES-256-CBC and authenticate (IV || Ciphertext) with HMAC-SHA256
$aes = [System.Security.Cryptography.Aes]::Create()
$aes.KeySize = 256
$aes.Mode = [System.Security.Cryptography.CipherMode]::CBC
$aes.Padding = [System.Security.Cryptography.PaddingMode]::PKCS7
$aes.Key = $aesKey
$aes.IV = $iv

$encMs = New-Object System.IO.MemoryStream
$cs = New-Object System.Security.Cryptography.CryptoStream($encMs, $aes.CreateEncryptor(), [System.Security.Cryptography.CryptoStreamMode]::Write)
$cs.Write($plainZip, 0, $plainZip.Length)
$cs.FlushFinalBlock()
$cs.Dispose()
$cipher = $encMs.ToArray()
$encMs.Dispose()
$aes.Dispose()

$hmac = New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key = $hmacKey
$ivAndCipher = New-Object byte[] ($iv.Length + $cipher.Length)
[System.Buffer]::BlockCopy($iv, 0, $ivAndCipher, 0, $iv.Length)
[System.Buffer]::BlockCopy($cipher, 0, $ivAndCipher, $iv.Length, $cipher.Length)
$tag = $hmac.ComputeHash($ivAndCipher)
$hmac.Dispose()

# Final vault layout: [4 bytes magic "RCV1"][16 bytes IV][32 bytes HMAC-SHA256][ciphertext...]
$magic = [System.Text.Encoding]::ASCII.GetBytes("RCV1")
$vaultFs = [System.IO.File]::Create($VaultPath)
try {
    $vaultFs.Write($magic, 0, 4)
    $vaultFs.Write($iv, 0, 16)
    $vaultFs.Write($tag, 0, 32)
    $vaultFs.Write($cipher, 0, $cipher.Length)
}
finally {
    $vaultFs.Dispose()
}

# 4. Generate obfuscated C# key class using XOR split masks
function Format-ByteArray([byte[]]$arr) {
    return ($arr | ForEach-Object { "0x{0:X2}" -f $_ }) -join ", "
}

$aesObf = New-Object byte[] 32
$hmacObf = New-Object byte[] 32
for ($i = 0; $i -lt 32; $i++) {
    $aesObf[$i] = $aesKey[$i] -bxor $aesMask[$i]
    $hmacObf[$i] = $hmacKey[$i] -bxor $hmacMask[$i]
}

$csContent = @"
// Auto-generated per Release build by pack-assets.ps1
namespace RustCuiStudio;

internal static class AssetVaultKey
{
    private static readonly byte[] _a1 = new byte[] { $(Format-ByteArray $aesObf) };
    private static readonly byte[] _a2 = new byte[] { $(Format-ByteArray $aesMask) };
    private static readonly byte[] _h1 = new byte[] { $(Format-ByteArray $hmacObf) };
    private static readonly byte[] _h2 = new byte[] { $(Format-ByteArray $hmacMask) };

    public static byte[] GetAesKey()
    {
        var k = new byte[32];
        for (int i = 0; i < 32; i++) k[i] = (byte)(_a1[i] ^ _a2[i]);
        return k;
    }

    public static byte[] GetHmacKey()
    {
        var k = new byte[32];
        for (int i = 0; i < 32; i++) k[i] = (byte)(_h1[i] ^ _h2[i]);
        return k;
    }
}
"@

[System.IO.File]::WriteAllText($KeyCsPath, $csContent, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Packed encrypted wwwroot.vault ($($cipher.Length) bytes encrypted from $($plainZip.Length) bytes zip)."
