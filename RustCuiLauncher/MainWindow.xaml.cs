using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;

namespace RustCuiLauncher;

public partial class MainWindow : Window
{
    private const string DefaultRepo = "lumatones/Rust-Cui-Editor";
    private const string DefaultAssetPattern = ".zip";

    private readonly string _baseDir;
    private readonly string _appDir;
    private readonly string _configPath;
    private readonly string _versionPath;
    private readonly HttpClient _http;

    private LauncherConfig _config = new();
    private ReleaseInfo? _latestRelease;
    private bool _isBusy;

    private static readonly Brush DotReady = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#3ECF8E"));
    private static readonly Brush DotWarn = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F0B429"));
    private static readonly Brush DotError = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#EF4444"));
    private static readonly Brush DotBusy = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#CE422B"));

    private static readonly Brush TabActiveBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1C2029"));
    private static readonly Brush TabActiveFg = Brushes.White;
    private static readonly Brush TabIdleFg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#8E96A8"));

    public MainWindow()
    {
        InitializeComponent();

        _baseDir = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        _appDir = Path.Combine(_baseDir, "app");
        _configPath = Path.Combine(_baseDir, "launcher.config.json");
        _versionPath = Path.Combine(_appDir, "version.json");

        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(25) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("RustCuiStudio-Launcher/1.0");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");

        LoadState();

        Loaded += async (_, _) =>
        {
            if (_config.AutoCheckUpdates || !File.Exists(GetStudioExePath()))
            {
                await CheckForUpdatesAsync(autoInstall: true);
            }
        };
    }

    private void LoadState()
    {
        TxtInstallPath.Text = _baseDir;

        if (File.Exists(_configPath))
        {
            try
            {
                var loaded = JsonSerializer.Deserialize<LauncherConfig>(File.ReadAllText(_configPath), JsonOpts);
                if (loaded != null) _config = loaded;
            }
            catch
            {
                // Keep defaults on malformed config
            }
        }

        if (string.IsNullOrWhiteSpace(_config.GitHubRepo))
            _config.GitHubRepo = DefaultRepo;
        if (string.IsNullOrWhiteSpace(_config.AssetPattern))
            _config.AssetPattern = DefaultAssetPattern;

        if (!File.Exists(_configPath))
            SaveConfig();

        ChkAutoCheck.IsChecked = _config.AutoCheckUpdates;
        UpdateIdleProgressLabel();

        var vInfo = GetInstalledVersionInfo();
        TxtCurrentVersion.Text = $"v{NormalizeVerString(vInfo.Version)}";

        if (!File.Exists(GetStudioExePath()))
        {
            SetStatus("ТРЕБУЕТСЯ УСТАНОВКА", "Файлы приложения не найдены — проверяем наличие релиза для автоустановки...", DotWarn);
            BtnLaunch.IsEnabled = false;
        }
        else
        {
            SetStatus("ГОТОВО К ЗАПУСКУ", "Редактор интерфейсов и генератор Oxide C# / JSON готов к работе.", DotReady);
            BtnLaunch.IsEnabled = true;
        }
    }

    private void UpdateIdleProgressLabel()
    {
        TxtProgressDetail.Text = _config.AutoCheckUpdates
            ? "Автообновление включено"
            : "Автообновление отключено";
    }

    private void SetStatus(string header, string message, Brush dotBrush)
    {
        StatusDot.Fill = dotBrush;
        TxtStatusHeader.Text = header;
        TxtStatus.Text = message;
    }

    private string GetStudioExePath()
    {
        string inApp = Path.Combine(_appDir, "RustCuiStudio.exe");
        if (File.Exists(inApp)) return inApp;
        string beside = Path.Combine(_baseDir, "RustCuiStudio.exe");
        return File.Exists(beside) ? beside : inApp;
    }

    private VersionFile GetInstalledVersionInfo()
    {
        if (File.Exists(_versionPath))
        {
            try
            {
                var info = JsonSerializer.Deserialize<VersionFile>(File.ReadAllText(_versionPath), JsonOpts);
                if (info != null && !string.IsNullOrWhiteSpace(info.Version))
                    return info;
            }
            catch { }
        }
        return new VersionFile { Version = "1.0.0" };
    }

    private static string NormalizeGitHubRepo(string? raw)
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

    private void SaveConfig()
    {
        _config.GitHubRepo = NormalizeGitHubRepo(_config.GitHubRepo);
        _config.AssetPattern = string.IsNullOrWhiteSpace(_config.AssetPattern) ? DefaultAssetPattern : _config.AssetPattern.Trim();
        _config.AutoCheckUpdates = ChkAutoCheck.IsChecked == true;
        File.WriteAllText(_configPath, JsonSerializer.Serialize(_config, PrettyJsonOpts));
        UpdateIdleProgressLabel();
    }

    private async Task<HttpResponseMessage> FetchLatestReleaseResponseAsync(string repo)
    {
        var resp = await _http.GetAsync($"https://api.github.com/repos/{repo}/releases/latest");
        if (resp.StatusCode == HttpStatusCode.NotFound)
        {
            resp.Dispose();
            resp = await _http.GetAsync($"https://api.github.com/repos/{repo}/releases?per_page=1");
        }
        return resp;
    }

    private async Task CheckForUpdatesAsync(bool autoInstall)
    {
        if (_isBusy) return;

        string repo = NormalizeGitHubRepo(_config.GitHubRepo);
        string filter = string.IsNullOrWhiteSpace(_config.AssetPattern) ? DefaultAssetPattern : _config.AssetPattern.Trim();
        bool hasApp = File.Exists(GetStudioExePath());

        SetBusy(true, "ПРОВЕРКА ОБНОВЛЕНИЙ", "Проверяем наличие новых версий...");
        BtnUpdate.Visibility = Visibility.Collapsed;
        _latestRelease = null;

        ReleaseInfo? pendingUpdate = null;

        try
        {
            using var resp = await FetchLatestReleaseResponseAsync(repo);

            if (!resp.IsSuccessStatusCode)
            {
                if (resp.StatusCode == HttpStatusCode.NotFound && hasApp)
                {
                    SetStatus("ГОТОВО К ЗАПУСКУ", "Установлена актуальная локальная версия.", DotReady);
                }
                else
                {
                    SetStatus(
                        hasApp ? "ГОТОВО К ЗАПУСКУ" : "НЕТ ДОСТУПНЫХ РЕЛИЗОВ",
                        resp.StatusCode == HttpStatusCode.NotFound
                            ? "Релизы для загрузки пока не опубликованы."
                            : $"Не удалось проверить обновления ({(int)resp.StatusCode}).",
                        hasApp ? DotReady : DotWarn);
                }
                TxtLatestBadge.Text = "";
                return;
            }

            string json = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            JsonElement root = doc.RootElement;

            if (root.ValueKind == JsonValueKind.Array)
            {
                if (root.GetArrayLength() == 0)
                {
                    SetStatus(
                        hasApp ? "ГОТОВО К ЗАПУСКУ" : "НЕТ ДОСТУПНЫХ РЕЛИЗОВ",
                        hasApp ? "Установлена актуальная локальная версия." : "Релизы для загрузки пока не опубликованы.",
                        hasApp ? DotReady : DotWarn);
                    return;
                }
                root = root[0];
            }

            string tag = root.GetProperty("tag_name").GetString() ?? "1.0.0";
            string notes = root.TryGetProperty("body", out var bodyEl) ? (bodyEl.GetString() ?? "") : "";

            string? downloadUrl = null;
            string? assetName = null;
            long assetSize = 0;
            long assetId = 0;
            string? assetUpdatedAt = null;

            if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetsEl.EnumerateArray())
                {
                    string name = asset.GetProperty("name").GetString() ?? "";
                    string url = asset.GetProperty("browser_download_url").GetString() ?? "";
                    long sz = asset.TryGetProperty("size", out var szEl) ? szEl.GetInt64() : 0;
                    long id = asset.TryGetProperty("id", out var idEl) ? idEl.GetInt64() : 0;
                    string? updAt = asset.TryGetProperty("updated_at", out var updEl) ? updEl.GetString() : null;

                    if (name.Contains(filter, StringComparison.OrdinalIgnoreCase))
                    {
                        downloadUrl = url;
                        assetName = name;
                        assetSize = sz;
                        assetId = id;
                        assetUpdatedAt = updAt;
                        break;
                    }
                }
            }

            var installed = GetInstalledVersionInfo();
            string currentStr = NormalizeVerString(installed.Version);
            string latestStr = NormalizeVerString(tag);

            int verCmp = CompareVersions(latestStr, currentStr);
            bool assetRepublished = verCmp == 0
                && installed.ReleaseAssetId.HasValue
                && assetId > 0
                && (installed.ReleaseAssetId.Value != assetId
                    || !string.Equals(installed.AssetUpdatedAt, assetUpdatedAt, StringComparison.Ordinal));

            bool needsUpdate = !hasApp || verCmp > 0 || assetRepublished;

            TxtLatestBadge.Text = $"Последняя версия: v{latestStr}";
            TxtReleaseNotes.Text = string.IsNullOrWhiteSpace(notes)
                ? $"Релиз v{latestStr} ({assetName ?? "пакет обновления"})."
                : notes;

            if (needsUpdate && !string.IsNullOrEmpty(downloadUrl))
            {
                pendingUpdate = new ReleaseInfo(latestStr, downloadUrl, assetName ?? "update.zip", assetSize, assetId, assetUpdatedAt);
                _latestRelease = pendingUpdate;
                BtnUpdate.Content = hasApp ? $"Обновить до v{latestStr}" : $"Скачать v{latestStr}";
                BtnUpdate.Visibility = Visibility.Visible;
                BtnUpdate.IsEnabled = true;

                SetStatus(
                    hasApp ? "ДОСТУПНО ОБНОВЛЕНИЕ" : "УСТАНОВКА ПРИЛОЖЕНИЯ",
                    autoInstall
                        ? $"Найдена новая версия v{latestStr} — начинаем автоматическую загрузку..."
                        : $"Доступна версия v{latestStr} (установлена v{currentStr}).",
                    DotWarn);
            }
            else if (needsUpdate)
            {
                SetStatus("ОБНОВЛЕНИЕ НЕ НАЙДЕНО", $"В релизе v{latestStr} отсутствует архив приложения.", DotWarn);
            }
            else
            {
                SetStatus("АКТУАЛЬНАЯ ВЕРСИЯ", $"Установлена последняя версия v{currentStr}. Приложение готово к запуску.", DotReady);
            }
        }
        catch
        {
            SetStatus(
                hasApp ? "ОФЛАЙН РЕЖИМ" : "НЕТ ПОДКЛЮЧЕНИЯ",
                hasApp ? "Не удалось проверить обновления. Можно запустить установленную версию." : "Проверьте подключение к интернету для загрузки приложения.",
                hasApp ? DotReady : DotError);
        }
        finally
        {
            SetBusy(false);
        }

        if (pendingUpdate != null && autoInstall)
        {
            await DownloadAndApplyUpdateAsync();
        }
    }

    private async Task DownloadAndApplyUpdateAsync()
    {
        if (_isBusy || _latestRelease == null) return;

        SetBusy(true, "ЗАГРУЗКА ОБНОВЛЕНИЯ", $"Загрузка новой версии v{_latestRelease.Version}...");
        BtnUpdate.IsEnabled = false;
        BtnLaunch.IsEnabled = false;

        string tempDir = Path.Combine(Path.GetTempPath(), "RustCuiStudioUpdate_" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);

        try
        {
            string downloadPath = Path.Combine(tempDir, _latestRelease.AssetName);
            using (var resp = await _http.GetAsync(_latestRelease.DownloadUrl, HttpCompletionOption.ResponseHeadersRead))
            {
                resp.EnsureSuccessStatusCode();
                long totalBytes = resp.Content.Headers.ContentLength ?? _latestRelease.Size;
                await using var src = await resp.Content.ReadAsStreamAsync();
                await using var dst = File.Create(downloadPath);

                byte[] buffer = new byte[81920];
                long totalRead = 0;
                int read;
                while ((read = await src.ReadAsync(buffer)) > 0)
                {
                    await dst.WriteAsync(buffer.AsMemory(0, read));
                    totalRead += read;
                    if (totalBytes > 0)
                    {
                        double pct = (double)totalRead / totalBytes * 100.0;
                        ProgressBar.Value = Math.Min(100, pct);
                        TxtProgressDetail.Text = $"Загружено {totalRead / 1048576.0:F2} / {totalBytes / 1048576.0:F2} МБ ({pct:F0}%)";
                    }
                    else
                    {
                        ProgressBar.IsIndeterminate = true;
                        TxtProgressDetail.Text = $"Загружено {totalRead / 1048576.0:F2} МБ";
                    }
                }
            }

            ProgressBar.IsIndeterminate = false;
            ProgressBar.Value = 100;
            SetStatus("РАСПАКОВКА", "Обновление файлов приложения...", DotBusy);

            foreach (var proc in Process.GetProcessesByName("RustCuiStudio"))
            {
                try { proc.Kill(true); proc.WaitForExit(2000); } catch { }
            }

            Directory.CreateDirectory(_appDir);

            if (downloadPath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                string extractStage = Path.Combine(tempDir, "extracted");
                ZipFile.ExtractToDirectory(downloadPath, extractStage, overwriteFiles: true);

                string sourceAppDir = Directory.Exists(Path.Combine(extractStage, "app"))
                    ? Path.Combine(extractStage, "app")
                    : extractStage;

                CopyDirectoryOverwrite(sourceAppDir, _appDir);
            }
            else if (downloadPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                File.Copy(downloadPath, Path.Combine(_appDir, "RustCuiStudio.exe"), overwrite: true);
            }

            var vInfo = new VersionFile
            {
                Version = _latestRelease.Version,
                UpdatedAt = DateTime.UtcNow.ToString("O"),
                ReleaseAssetId = _latestRelease.AssetId,
                AssetUpdatedAt = _latestRelease.AssetUpdatedAt
            };
            File.WriteAllText(_versionPath, JsonSerializer.Serialize(vInfo, PrettyJsonOpts));

            TxtCurrentVersion.Text = $"v{_latestRelease.Version}";
            SetStatus("ОБНОВЛЕНИЕ УСТАНОВЛЕНО", $"Версия v{_latestRelease.Version} установлена и готова к запуску.", DotReady);
            UpdateIdleProgressLabel();
            ProgressBar.Value = 0;
            BtnUpdate.Visibility = Visibility.Collapsed;
            _latestRelease = null;
        }
        catch (Exception ex)
        {
            SetStatus("ОШИБКА ОБНОВЛЕНИЯ", ex.Message, DotError);
            ProgressBar.IsIndeterminate = false;
            ProgressBar.Value = 0;
            BtnUpdate.IsEnabled = _latestRelease != null;
        }
        finally
        {
            try { Directory.Delete(tempDir, true); } catch { }
            BtnLaunch.IsEnabled = File.Exists(GetStudioExePath());
            SetBusy(false);
        }
    }

    private static void CopyDirectoryOverwrite(string sourceDir, string targetDir)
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

    private void SetBusy(bool busy, string? header = null, string? status = null)
    {
        _isBusy = busy;
        BtnRefreshTop.IsEnabled = !busy;
        BtnSaveConfig.IsEnabled = !busy;
        if (header != null && status != null)
        {
            SetStatus(header, status, DotBusy);
        }
    }

    private static string NormalizeVerString(string raw)
        => raw.Trim().TrimStart('v', 'V').Split('-')[0];

    private static int CompareVersions(string a, string b)
    {
        if (Version.TryParse(a, out var va) && Version.TryParse(b, out var vb))
            return va.CompareTo(vb);
        return string.Compare(a, b, StringComparison.OrdinalIgnoreCase);
    }

    private void SwitchTab(bool showSettings)
    {
        PanelHome.Visibility = showSettings ? Visibility.Collapsed : Visibility.Visible;
        PanelSettings.Visibility = showSettings ? Visibility.Visible : Visibility.Collapsed;
        TxtSavedNotice.Visibility = Visibility.Collapsed;

        BtnTabHome.Background = showSettings ? Brushes.Transparent : TabActiveBg;
        BtnTabHome.Foreground = showSettings ? TabIdleFg : TabActiveFg;
        BtnTabSettings.Background = showSettings ? TabActiveBg : Brushes.Transparent;
        BtnTabSettings.Foreground = showSettings ? TabActiveFg : TabIdleFg;
    }

    private void BtnTabHome_Click(object sender, RoutedEventArgs e) => SwitchTab(false);
    private void BtnTabSettings_Click(object sender, RoutedEventArgs e) => SwitchTab(true);
    private void BtnMinimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();

    private async void BtnCheckUpdates_Click(object sender, RoutedEventArgs e)
    {
        await CheckForUpdatesAsync(autoInstall: _config.AutoCheckUpdates);
    }

    private async void BtnUpdate_Click(object sender, RoutedEventArgs e)
    {
        await DownloadAndApplyUpdateAsync();
    }

    private void BtnSaveConfig_Click(object sender, RoutedEventArgs e)
    {
        SaveConfig();
        TxtSavedNotice.Visibility = Visibility.Visible;
    }

    private void BtnOpenFolder_Click(object sender, RoutedEventArgs e)
    {
        Process.Start(new ProcessStartInfo("explorer.exe", $"\"{_baseDir}\"") { UseShellExecute = true });
    }

    private void BtnLaunch_Click(object sender, RoutedEventArgs e)
    {
        string exe = GetStudioExePath();
        if (!File.Exists(exe))
        {
            SetStatus("ФАЙЛ НЕ НАЙДЕН", $"Исполняемый файл не найден: {exe}", DotError);
            return;
        }

        Process.Start(new ProcessStartInfo(exe)
        {
            WorkingDirectory = Path.GetDirectoryName(exe) ?? _appDir,
            UseShellExecute = true
        });
        Application.Current.Shutdown(0);
    }

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };
    private static readonly JsonSerializerOptions PrettyJsonOpts = new() { WriteIndented = true };

    private sealed class LauncherConfig
    {
        public string GitHubRepo { get; set; } = DefaultRepo;
        public string AssetPattern { get; set; } = DefaultAssetPattern;
        public bool AutoCheckUpdates { get; set; } = true;
    }

    private sealed class VersionFile
    {
        public string Version { get; set; } = "1.0.0";
        public string? UpdatedAt { get; set; }
        public long? ReleaseAssetId { get; set; }
        public string? AssetUpdatedAt { get; set; }
    }

    private sealed record ReleaseInfo(string Version, string DownloadUrl, string AssetName, long Size, long AssetId, string? AssetUpdatedAt);
}
