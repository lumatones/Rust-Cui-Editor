using System.IO;
using System.Text.Json;

namespace RustCuiLauncher.Services;

public sealed class LauncherConfig
{
    public string GitHubRepo { get; set; } = LauncherConfigStore.DefaultRepo;
    public string AssetPattern { get; set; } = LauncherConfigStore.DefaultAssetPattern;
    public bool AutoCheckUpdates { get; set; } = true;
    public string UpdateChannel { get; set; } = "stable";
}

/// <summary>Loads, normalizes, and persists <c>launcher.config.json</c> plus recent project discovery.</summary>
public static class LauncherConfigStore
{
    public const string DefaultRepo = "lumatones/Rust-Cui-Editor";
    public const string DefaultAssetPattern = ".zip";

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };
    private static readonly JsonSerializerOptions PrettyJsonOpts = new() { WriteIndented = true };

    public static LauncherConfig Load(string configPath)
    {
        var config = new LauncherConfig();
        if (File.Exists(configPath))
        {
            try
            {
                var loaded = JsonSerializer.Deserialize<LauncherConfig>(File.ReadAllText(configPath), JsonOpts);
                if (loaded != null) config = loaded;
            }
            catch (Exception ex)
            {
                Log.Write("Config load failed: " + ex.Message);
            }
        }

        if (string.IsNullOrWhiteSpace(config.GitHubRepo))
            config.GitHubRepo = DefaultRepo;
        if (string.IsNullOrWhiteSpace(config.AssetPattern))
            config.AssetPattern = DefaultAssetPattern;

        if (!File.Exists(configPath))
            Save(configPath, config);

        return config;
    }

    public static void Save(string configPath, LauncherConfig config)
    {
        config.GitHubRepo = NormalizeGitHubRepo(config.GitHubRepo);
        config.AssetPattern = string.IsNullOrWhiteSpace(config.AssetPattern) ? DefaultAssetPattern : config.AssetPattern.Trim();
        File.WriteAllText(configPath, JsonSerializer.Serialize(config, PrettyJsonOpts));
    }

    public static string NormalizeGitHubRepo(string? raw)
    {
        string val = (raw ?? DefaultRepo).Trim();
        if (val.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase))
            val = val["https://github.com/".Length..];
        else if (val.StartsWith("http://github.com/", StringComparison.OrdinalIgnoreCase))
            val = val["http://github.com/".Length..];
        if (val.EndsWith(".git", StringComparison.OrdinalIgnoreCase))
            val = val[..^4];
        val = val.Trim('/');
        return string.IsNullOrWhiteSpace(val) ? DefaultRepo : val;
    }

    public static string GetProjectsDir(string baseDir)
    {
        string dir = Path.Combine(baseDir, "Projects");
        try { Directory.CreateDirectory(dir); } catch { }
        return dir;
    }

    public static List<(string Path, string Name, DateTime Modified)> GetRecentProjects(string baseDir, int limit = 5)
    {
        var result = new List<(string Path, string Name, DateTime Modified)>();
        string dir = GetProjectsDir(baseDir);
        if (!Directory.Exists(dir)) return result;
        foreach (string file in Directory.GetFiles(dir, "*.rcui.json", SearchOption.AllDirectories))
        {
            result.Add((file, Path.GetFileNameWithoutExtension(file), File.GetLastWriteTime(file)));
        }
        result.Sort((a, b) => b.Modified.CompareTo(a.Modified));
        return result.Take(limit).ToList();
    }
}
