using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using RustCuiLauncher.Services;

namespace RustCuiLauncher;

/// <summary>
/// The WebView2 launcher window: hosts the 3D motion design (launcher.html) and bridges
/// real launcher logic (launch Studio, recent projects, version/channel, update download
/// and launcher self-update) to it via <c>window.chrome.webview</c> messaging.
/// </summary>
public partial class LauncherWindow : Window
{
    private readonly string _baseDir;
    private readonly string _appDir;
    private readonly string _configPath;
    private readonly string _versionPath;
    private LauncherConfig _config;
    private readonly HttpClient _http = new();
    private string? _updateStatus;
    private ReleaseManifestClient.ReleaseInfo? _latestRelease;
    private bool _busy;

    private static readonly JsonSerializerOptions PrettyJsonOpts = new() { WriteIndented = true };

    public LauncherWindow()
    {
        InitializeComponent();

        _baseDir = App.OverrideBaseDir ?? AppContext.BaseDirectory;
        _appDir = Path.Combine(_baseDir, "app");
        _configPath = Path.Combine(_baseDir, "launcher.config.json");
        _versionPath = Path.Combine(_appDir, "version.json");
        _config = LauncherConfigStore.Load(_configPath);

        Log.Write($"Launcher (WebView2) started: baseDir={_baseDir}, installed=v{GetInstalledVersionInfo().Version}");
        Loaded += async (_, _) => await InitializeAsync();
    }

    private async Task InitializeAsync()
    {
        try
        {
            string profileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "RustCuiStudio", "LauncherWebView2");
            Directory.CreateDirectory(profileDir);
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null, profileDir);
            await WebView.EnsureCoreWebView2Async(env);

            var settings = WebView.CoreWebView2.Settings;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;

            WebView.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
            WebView.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (e.Uri != null && e.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    e.Cancel = true;
            };

            WebView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            WebView.CoreWebView2.NavigateToString(ReadEmbeddedHtml());

            _ = CheckUpdatesAsync();
        }
        catch (Exception ex)
        {
            Log.Write("Launcher WebView2 init failed: " + ex.Message);
            WebView.Visibility = Visibility.Collapsed;
            Fallback.Visibility = Visibility.Visible;
            Fallback.Text = "Не удалось запустить встроенный браузер (WebView2).\n" + ex.Message;
        }
    }

    // ── HTML → C# bridge ─────────────────────────────────────
    private void OnWebMessageReceived(object? sender, Microsoft.Web.WebView2.Core.CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var t)) return;
            string type = t.GetString() ?? "";

            switch (type)
            {
                case "ready":
                    PostState();
                    break;
                case "launch":
                case "newProject":
                    LaunchStudio(null);
                    break;
                case "openProject":
                    LaunchStudio(root.TryGetProperty("path", out var p) ? p.GetString() : null);
                    break;
                case "setChannel":
                    SetChannel(root.TryGetProperty("channel", out var c) ? (c.GetString() ?? "stable") : "stable");
                    break;
                case "update":
                    _ = DownloadAndApplyUpdateAsync();
                    break;
            }
        }
        catch (Exception ex)
        {
            Log.Write("Launcher web message failed: " + ex.Message);
        }
    }

    // ── C# → HTML ────────────────────────────────────────────
    private void PostJson(object payload)
    {
        try { WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(payload)); }
        catch (Exception ex) { Log.Write("PostJson failed: " + ex.Message); }
    }

    private void PostState()
    {
        try
        {
            var projects = LauncherConfigStore.GetRecentProjects(_baseDir)
                .Select(p => new { name = p.Name, path = p.Path, modified = FormatModified(p.Modified) })
                .ToList();

            bool updateAvailable = _latestRelease != null
                && Versioning.Compare(_latestRelease.Version, Versioning.Normalize(GetInstalledVersionInfo().Version)) > 0;

            PostJson(new
            {
                type = "state",
                version = GetInstalledVersionInfo().Version,
                channel = _config.UpdateChannel ?? "stable",
                updateStatus = _updateStatus ?? "Проверка обновлений…",
                updateAvailable,
                updateVersion = _latestRelease?.Version,
                busy = _busy,
                projects
            });
        }
        catch (Exception ex)
        {
            Log.Write("PostState failed: " + ex.Message);
        }
    }

    // ── actions ──────────────────────────────────────────────
    private UpdateService.VersionFile GetInstalledVersionInfo() =>
        UpdateService.GetInstalledVersionInfo(_appDir, _versionPath);

    private void LaunchStudio(string? projectPath)
    {
        string exe = UpdateService.GetStudioExePath(_baseDir, _appDir);
        if (!File.Exists(exe))
        {
            MessageBox.Show($"Исполняемый файл не найден:\n{exe}", "Rust CUI Studio",
                MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }

        var psi = new ProcessStartInfo(exe)
        {
            WorkingDirectory = Path.GetDirectoryName(exe) ?? _appDir,
            UseShellExecute = true
        };
        if (!string.IsNullOrWhiteSpace(projectPath))
            psi.Arguments = $"--open \"{projectPath}\"";

        try { Process.Start(psi); }
        catch (Exception ex) { Log.Write("Launch failed: " + ex.Message); }
        Application.Current.Shutdown(0);
    }

    private void SetChannel(string channel)
    {
        _config.UpdateChannel = string.Equals(channel, "beta", StringComparison.OrdinalIgnoreCase) ? "beta" : "stable";
        LauncherConfigStore.Save(_configPath, _config);
        _ = CheckUpdatesAsync();
    }

    // ── update check + download + self-update ────────────────
    private async Task CheckUpdatesAsync()
    {
        try
        {
            var release = await ReleaseManifestClient.FetchFromRepoManifestAsync(_http, _config.GitHubRepo, _config.UpdateChannel);
            _latestRelease = release;

            string installed = Versioning.Normalize(GetInstalledVersionInfo().Version);
            if (release == null)
            {
                _updateStatus = "Не удалось проверить обновления";
            }
            else if (Versioning.Compare(release.Version, installed) > 0)
            {
                _updateStatus = $"Доступно обновление v{release.Version}";
            }
            else
            {
                _updateStatus = $"Вы используете последнюю версию (v{installed})";
            }
        }
        catch
        {
            _updateStatus = "Не удалось проверить обновления";
        }
        finally
        {
            Dispatcher.Invoke(PostState);
        }
    }

    private async Task DownloadAndApplyUpdateAsync()
    {
        if (_busy || _latestRelease == null) return;
        _busy = true;
        Dispatcher.Invoke(PostState);

        string tempDir = Path.Combine(Path.GetTempPath(), "RustCuiStudioUpdate_" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        string downloadPath = Path.Combine(tempDir, _latestRelease.AssetName);

        try
        {
            await DownloadWithProgressAsync(_latestRelease.DownloadUrl, downloadPath, _latestRelease.Size);

            if (!string.IsNullOrWhiteSpace(_latestRelease.ZipSha256))
            {
                string? sha = ComputeFileSha256(downloadPath);
                if (sha == null || !string.Equals(sha, _latestRelease.ZipSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Контрольная сумма архива не совпала. Обновление отменено.");
            }

            PostJson(new { type = "progress", percent = 100, text = "Распаковка…" });

            string extractStage = Path.Combine(tempDir, "extracted");
            ZipFile.ExtractToDirectory(downloadPath, extractStage, overwriteFiles: true);
            string sourceAppDir = Directory.Exists(Path.Combine(extractStage, "app"))
                ? Path.Combine(extractStage, "app")
                : extractStage;

            UpdateService.KillRunningStudio();
            UpdateService.ApplyUpdateAtomically(_appDir, sourceAppDir);

            string? dllSha = ComputeFileSha256(Path.Combine(_appDir, "RustCuiStudio.dll"));
            var vInfo = new UpdateService.VersionFile
            {
                Version = _latestRelease.Version,
                UpdatedAt = DateTime.UtcNow.ToString("O"),
                AppSha256 = dllSha ?? _latestRelease.AppSha256
            };
            File.WriteAllText(_versionPath, JsonSerializer.Serialize(vInfo, PrettyJsonOpts));

            Log.Write($"Update v{_latestRelease.Version} installed");
            _updateStatus = $"Версия v{_latestRelease.Version} установлена";

            // Self-update the launcher stub (applies on next start).
            await SelfUpdateLauncherAsync(_latestRelease);

            _latestRelease = null;
        }
        catch (Exception ex)
        {
            Log.Write("Update failed: " + ex);
            _updateStatus = "Ошибка обновления: " + ex.Message;
        }
        finally
        {
            _busy = false;
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, true); } catch { }
            Dispatcher.Invoke(PostState);
        }
    }

    private async Task DownloadWithProgressAsync(string url, string dest, long totalBytes)
    {
        using var resp = await _http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
        resp.EnsureSuccessStatusCode();
        totalBytes = resp.Content.Headers.ContentLength ?? totalBytes;

        await using var src = await resp.Content.ReadAsStreamAsync();
        await using var dst = File.Create(dest);

        byte[] buffer = new byte[81920];
        long totalRead = 0;
        int read;
        while ((read = await src.ReadAsync(buffer)) > 0)
        {
            await dst.WriteAsync(buffer.AsMemory(0, read));
            totalRead += read;
            if (totalBytes > 0)
            {
                int pct = (int)Math.Min(100, (double)totalRead / totalBytes * 100.0);
                PostJson(new { type = "progress", percent = pct, text = $"Загружено {totalRead / 1048576.0:F1} / {totalBytes / 1048576.0:F1} МБ" });
            }
        }
    }

    private async Task SelfUpdateLauncherAsync(ReleaseManifestClient.ReleaseInfo release)
    {
        if (string.IsNullOrWhiteSpace(release.LauncherDownloadUrl)) return;

        string launcherVer = GetLauncherVersion();
        if (Versioning.Compare(release.Version, launcherVer) <= 0) return;

        string launcherPath = Path.Combine(_baseDir, "RustCuiLauncher.exe");
        if (!File.Exists(launcherPath)) return;

        // If the running process IS this file, it's locked and can't be replaced here.
        string? runningPath = Environment.ProcessPath;
        if (runningPath != null && string.Equals(Path.GetFullPath(runningPath), Path.GetFullPath(launcherPath), StringComparison.OrdinalIgnoreCase))
            return;

        string newPath = launcherPath + ".new";
        try
        {
            using var resp = await _http.GetAsync(release.LauncherDownloadUrl);
            resp.EnsureSuccessStatusCode();
            await using var src = await resp.Content.ReadAsStreamAsync();
            await using var dst = File.Create(newPath);
            await src.CopyToAsync(dst);

            if (!string.IsNullOrWhiteSpace(release.LauncherSha256))
            {
                string? sha = ComputeFileSha256(newPath);
                if (sha == null || !string.Equals(sha, release.LauncherSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Хеш лаунчера не совпал с манифестом.");
            }

            string backupPath = launcherPath + ".old";
            try { if (File.Exists(backupPath)) File.Delete(backupPath); } catch { }
            try { File.Move(launcherPath, backupPath); } catch { }
            File.Move(newPath, launcherPath);

            Log.Write($"Launcher self-updated to v{release.Version} (applies on next start)");
            PostJson(new { type = "restartRequired", text = "Лаунчер обновится после перезапуска" });
        }
        catch (Exception ex)
        {
            Log.Write("Launcher self-update failed: " + ex);
            try { if (File.Exists(newPath)) File.Delete(newPath); } catch { }
        }
    }

    private string GetLauncherVersion()
    {
        try
        {
            string? path = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(path))
            {
                var fvi = FileVersionInfo.GetVersionInfo(path);
                if (!string.IsNullOrWhiteSpace(fvi.FileVersion))
                    return Versioning.Normalize(fvi.FileVersion);
            }
        }
        catch { }
        return "0.0.0";
    }

    private static string? ComputeFileSha256(string path)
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

    private static string FormatModified(DateTime dt)
    {
        var diff = DateTime.Now - dt;
        if (diff.TotalMinutes < 1) return "только что";
        if (diff.TotalHours < 1) return $"{(int)diff.TotalMinutes} мин назад";
        if (diff.TotalDays < 1) return $"{(int)diff.TotalHours} ч назад";
        if (diff.TotalDays < 30) return $"{(int)diff.TotalDays} дн назад";
        return dt.ToString("dd MMM yyyy");
    }

    private static string ReadEmbeddedHtml()
    {
        var asm = Assembly.GetExecutingAssembly();
        using var stream = asm.GetManifestResourceStream("RustCuiLauncher.wwwroot.launcher.html");
        if (stream == null)
            return "<html><body style='background:#0B0C0F;color:#E7EAEE;font-family:Segoe UI;display:grid;place-items:center'><div>Не удалось загрузить интерфейс лаунчера.</div></body></html>";
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
