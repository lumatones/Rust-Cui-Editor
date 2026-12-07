using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

namespace RustCuiLauncher.Services;

/// <summary>Version file inspection, atomic app/ directory swaps, rollback, and diagnostic archive creation.</summary>
internal static class UpdateService
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    internal sealed class VersionFile
    {
        public string Version { get; set; } = "1.0.0";
        public string? UpdatedAt { get; set; }
        public string? AppSha256 { get; set; }
        public long? ReleaseAssetId { get; set; }
        public string? AssetUpdatedAt { get; set; }
    }

    public static string GetStudioExePath(string baseDir, string appDir)
    {
        string inApp = Path.Combine(appDir, "RustCuiStudio.exe");
        if (File.Exists(inApp)) return inApp;
        string beside = Path.Combine(baseDir, "RustCuiStudio.exe");
        return File.Exists(beside) ? beside : inApp;
    }

    public static VersionFile GetInstalledVersionInfo(string appDir, string versionPath)
    {
        VersionFile? parsed = null;
        if (File.Exists(versionPath))
        {
            try
            {
                parsed = JsonSerializer.Deserialize<VersionFile>(File.ReadAllText(versionPath), JsonOpts);
            }
            catch { }
        }

        var result = parsed ?? new VersionFile { Version = "1.0.0" };
        if (string.IsNullOrWhiteSpace(result.Version))
            result.Version = "1.0.0";

        if (string.IsNullOrWhiteSpace(result.AppSha256))
        {
            string dllPath = Path.Combine(appDir, "RustCuiStudio.dll");
            if (File.Exists(dllPath))
                result.AppSha256 = ComputeFileSha256(dllPath);
        }
        return result;
    }

    public static string? ComputeFileSha256(string path)
    {
        try
        {
            using var fs = File.OpenRead(path);
            byte[] hash = SHA256.HashData(fs);
            return Convert.ToHexString(hash).ToLowerInvariant();
        }
        catch
        {
            return null;
        }
    }

    public static void KillRunningStudio()
    {
        foreach (var proc in Process.GetProcessesByName("RustCuiStudio"))
        {
            try { proc.Kill(true); proc.WaitForExit(2000); } catch { }
        }
    }

    public static void ApplyUpdateAtomically(string appDir, string sourceAppDir)
    {
        string newDir = appDir + ".new";
        string backupDir = appDir + ".bak";

        if (Directory.Exists(newDir))
        {
            try { Directory.Delete(newDir, true); } catch { }
        }
        CopyDirectoryOverwrite(sourceAppDir, newDir);

        bool movedOld = false;
        try
        {
            if (Directory.Exists(backupDir))
            {
                try { Directory.Delete(backupDir, true); } catch { }
            }

            if (Directory.Exists(appDir))
            {
                Directory.Move(appDir, backupDir);
                movedOld = true;
            }

            Directory.Move(newDir, appDir);
        }
        catch
        {
            if (movedOld && !Directory.Exists(appDir) && Directory.Exists(backupDir))
            {
                try { Directory.Move(backupDir, appDir); } catch { }
            }
            try { if (Directory.Exists(newDir)) Directory.Delete(newDir, true); } catch { }
            throw;
        }
    }

    public static void CopyDirectoryOverwrite(string sourceDir, string targetDir)
    {
        Directory.CreateDirectory(targetDir);
        foreach (string file in Directory.GetFiles(sourceDir))
        {
            string name = Path.GetFileName(file);
            if (name.Equals("RustCuiLauncher.exe", StringComparison.OrdinalIgnoreCase)
                || name.Equals("launcher.config.json", StringComparison.OrdinalIgnoreCase))
                continue;
            File.Copy(file, Path.Combine(targetDir, name), overwrite: true);
        }
        foreach (string dir in Directory.GetDirectories(sourceDir))
        {
            string name = Path.GetFileName(dir);
            CopyDirectoryOverwrite(dir, Path.Combine(targetDir, name));
        }
    }

    public static string? GetBackupVersion(string appDir)
    {
        string backupVersionPath = Path.Combine(appDir + ".bak", "version.json");
        if (!File.Exists(backupVersionPath)) return null;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(backupVersionPath));
            if (doc.RootElement.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String)
                return v.GetString();
            if (doc.RootElement.TryGetProperty("Version", out var v2) && v2.ValueKind == JsonValueKind.String)
                return v2.GetString();
        }
        catch { }
        return null;
    }

    public static void RollbackFromBackup(string appDir)
    {
        string backupDir = appDir + ".bak";
        KillRunningStudio();
        string tmp = appDir + ".rollback";
        try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch { }

        if (Directory.Exists(appDir)) Directory.Move(appDir, tmp);
        Directory.Move(backupDir, appDir);
        try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch { }
    }

    public static void CreateDiagnosticZip(string zipPath, string versionPath, string configPath)
    {
        using var fs = new FileStream(zipPath, FileMode.Create);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Create);
        AddDiagnosticFile(zip, Log.FilePath, "launcher.log");
        AddDiagnosticFile(zip, Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "RustCuiStudio", "logs", "studio.log"), "studio.log");
        AddDiagnosticFile(zip, versionPath, "version.json");
        AddDiagnosticFile(zip, configPath, "launcher.config.json");
    }

    private static void AddDiagnosticFile(ZipArchive zip, string path, string entryName)
    {
        if (!File.Exists(path)) return;
        ZipArchiveEntry entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        using var src = File.OpenRead(path);
        using var dst = entry.Open();
        src.CopyTo(dst);
    }
}
