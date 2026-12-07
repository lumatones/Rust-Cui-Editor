using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace RustCuiLauncher;

/// <summary>
/// Fetches and parses <c>updates/latest.json</c> / <c>updates/beta.json</c> manifests
/// and GitHub release changelogs for the launcher.
/// </summary>
public static class ReleaseManifestClient
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    internal sealed class UpdateManifest
    {
        public string Version { get; set; } = "1.0.0";
        public string? UpdatedAt { get; set; }
        public string? AppSha256 { get; set; }
        public long Size { get; set; }
        public string? ZipSha256 { get; set; }
        public string? AssetName { get; set; }
        public string? DownloadUrl { get; set; }
        public string? Notes { get; set; }
        public string? LauncherSha256 { get; set; }
        public string? LauncherDownloadUrl { get; set; }
        public string? Signature { get; set; }
    }

    public sealed record ReleaseInfo(
        string Version,
        string DownloadUrl,
        string AssetName,
        long Size,
        long AssetId,
        string? AssetUpdatedAt,
        string? AppSha256,
        string? ZipSha256,
        string Notes,
        string? LauncherSha256 = null,
        string? LauncherDownloadUrl = null);

    /// <summary>
    /// Parses a manifest JSON string into a <see cref="ReleaseInfo"/>.
    /// When <paramref name="publicKeyPem"/> is provided, the manifest's <c>signature</c>
    /// (base64 ECDSA-SHA256 over <c>version|zipSha256|appSha256|downloadUrl</c>) must verify.
    /// </summary>
    public static ReleaseInfo? ParseManifest(string json, string? publicKeyPem = null)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        var m = JsonSerializer.Deserialize<UpdateManifest>(json, JsonOpts);
        if (m == null || string.IsNullOrWhiteSpace(m.DownloadUrl)) return null;

        string ver = Versioning.Normalize(string.IsNullOrWhiteSpace(m.Version) ? "1.0.0" : m.Version);
        if (!string.IsNullOrWhiteSpace(publicKeyPem))
        {
            if (string.IsNullOrWhiteSpace(m.Signature)) return null;
            if (!VerifySignature(BuildCanonicalPayload(ver, m.ZipSha256, m.AppSha256, m.DownloadUrl), m.Signature, publicKeyPem))
                return null;
        }

        string assetName = string.IsNullOrWhiteSpace(m.AssetName) ? $"RustCuiStudio-Portable-v{ver}.zip" : m.AssetName;
        return new ReleaseInfo(ver, m.DownloadUrl, assetName, m.Size, 0, m.UpdatedAt, m.AppSha256, m.ZipSha256, m.Notes ?? "", m.LauncherSha256, m.LauncherDownloadUrl);
    }

    public static string BuildCanonicalPayload(string version, string? zipSha256, string? appSha256, string downloadUrl) =>
        $"{version}|{zipSha256 ?? ""}|{appSha256 ?? ""}|{downloadUrl}";

    internal static bool VerifySignature(string payload, string signatureBase64, string publicKeyPem)
    {
        try
        {
            byte[] sig = Convert.FromBase64String(signatureBase64);
            byte[] data = Encoding.UTF8.GetBytes(payload);
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportFromPem(publicKeyPem);
            return ecdsa.VerifyData(data, sig, HashAlgorithmName.SHA256);
        }
        catch
        {
            return false;
        }
    }

    internal static async Task<ReleaseInfo?> FetchFromRepoManifestAsync(HttpClient http, string repo, string? updateChannel)
    {
        try
        {
            string channel = string.Equals(updateChannel, "beta", StringComparison.OrdinalIgnoreCase) ? "beta" : "latest";
            long ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            string url = $"https://raw.githubusercontent.com/{repo}/main/updates/{channel}.json?t={ts}";
            using var resp = await http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            string json = await resp.Content.ReadAsStringAsync();
            return ParseManifest(json);
        }
        catch
        {
            return null;
        }
    }

    internal static async Task<List<(string Tag, string Notes)>> FetchChangelogAsync(HttpClient http, string repo, int count = 5)
    {
        var list = new List<(string, string)>();
        try
        {
            using var resp = await http.GetAsync($"https://api.github.com/repos/{repo}/releases?per_page={count}");
            if (!resp.IsSuccessStatusCode) return list;
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                string tag = el.TryGetProperty("tag_name", out var t) ? (t.GetString() ?? "") : "";
                string notes = el.TryGetProperty("body", out var b) ? (b.GetString() ?? "") : "";
                list.Add((tag.TrimStart('v', 'V'), notes));
            }
        }
        catch { }
        return list;
    }
}
