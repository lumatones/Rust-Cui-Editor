using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;
using System.Windows;
using RustCuiLauncher.Services;

namespace RustCuiLauncher;

/// <summary>
/// The new WebView2-based launcher window: hosts the 3D motion design (launcher.html)
/// and bridges real launcher logic (launch Studio, recent projects, version/channel,
/// update check) to it via <c>window.chrome.webview</c> messaging.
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
            }
        }
        catch (Exception ex)
        {
            Log.Write("Launcher web message failed: " + ex.Message);
        }
    }

    // ── C# → HTML ────────────────────────────────────────────
    private void PostState()
    {
        try
        {
            var projects = LauncherConfigStore.GetRecentProjects(_baseDir)
                .Select(p => new { name = p.Name, path = p.Path, modified = FormatModified(p.Modified) })
                .ToList();

            var state = new
            {
                type = "state",
                version = GetInstalledVersionInfo().Version,
                channel = _config.UpdateChannel ?? "stable",
                updateStatus = _updateStatus ?? "Проверка обновлений…",
                projects
            };
            WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(state));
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

    private async Task CheckUpdatesAsync()
    {
        try
        {
            var release = await ReleaseManifestClient.FetchFromRepoManifestAsync(_http, _config.GitHubRepo, _config.UpdateChannel);
            if (release == null)
            {
                _updateStatus = "Не удалось проверить обновления";
                return;
            }

            string installed = Versioning.Normalize(GetInstalledVersionInfo().Version);
            string latest = Versioning.Normalize(release.Version);
            if (Versioning.Compare(latest, installed) > 0)
                _updateStatus = $"Доступно обновление v{release.Version}";
            else
                _updateStatus = $"Вы используете последнюю версию (v{installed})";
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
