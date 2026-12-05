using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;

namespace RustCuiStudio;

// The AES/HMAC keys are generated per build but embedded in the application. This is
// packaging obfuscation that discourages casual asset copying; it is not a secret that
// can resist a determined reverse engineer.
internal static class AssetVault
{
    public static IReadOnlyDictionary<string, byte[]>? LoadInMemory(Assembly assembly)
    {
#if DEBUG
        return null;
#else
        const string resourceName = "RustCuiStudio.wwwroot.vault";
        using Stream? stream = assembly.GetManifestResourceStream(resourceName);
        if (stream == null)
            throw new InvalidOperationException("Encrypted asset vault resource not found.");

        using var ms = new MemoryStream();
        stream.CopyTo(ms);
        byte[] blob = ms.ToArray();

        // Header: [4 magic "RCV1"][16 IV][32 HMAC-SHA256][ciphertext...]
        if (blob.Length <= 52 ||
            blob[0] != (byte)'R' || blob[1] != (byte)'C' ||
            blob[2] != (byte)'V' || blob[3] != (byte)'1')
        {
            throw new InvalidDataException("Invalid encrypted asset vault header.");
        }

        byte[] iv = new byte[16];
        byte[] expectedTag = new byte[32];
        Buffer.BlockCopy(blob, 4, iv, 0, 16);
        Buffer.BlockCopy(blob, 20, expectedTag, 0, 32);

        int cipherLen = blob.Length - 52;
        byte[] hmacKey = AssetVaultKey.GetHmacKey();
        byte[] aesKey = AssetVaultKey.GetAesKey();

        try
        {
            // Verify HMAC over (IV || Ciphertext)
            using (var hmac = new HMACSHA256(hmacKey))
            {
                byte[] ivAndCipher = new byte[16 + cipherLen];
                Buffer.BlockCopy(iv, 0, ivAndCipher, 0, 16);
                Buffer.BlockCopy(blob, 52, ivAndCipher, 16, cipherLen);
                byte[] actualTag = hmac.ComputeHash(ivAndCipher);
                if (!CryptographicOperations.FixedTimeEquals(expectedTag, actualTag))
                    throw new CryptographicException("Asset vault integrity verification failed.");
            }

            using var aes = Aes.Create();
            aes.KeySize = 256;
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = aesKey;
            aes.IV = iv;

            using var cipherStream = new MemoryStream(blob, 52, cipherLen, writable: false);
            using var decryptStream = new CryptoStream(cipherStream, aes.CreateDecryptor(), CryptoStreamMode.Read);
            using var zipMs = new MemoryStream();
            decryptStream.CopyTo(zipMs);
            zipMs.Position = 0;

            var assets = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            using var archive = new ZipArchive(zipMs, ZipArchiveMode.Read, leaveOpen: false);
            foreach (var entry in archive.Entries)
            {
                if (string.IsNullOrEmpty(entry.Name)) continue;
                string key = "/" + entry.FullName.Replace('\\', '/').TrimStart('/');
                using var entryStream = entry.Open();
                using var outMs = new MemoryStream();
                entryStream.CopyTo(outMs);
                assets[key] = outMs.ToArray();
            }

            return assets;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(aesKey);
            CryptographicOperations.ZeroMemory(hmacKey);
        }
#endif
    }
}
