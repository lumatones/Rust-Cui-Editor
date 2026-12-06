using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;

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
    private CancellationTokenSource? _downloadCts;

    private static readonly Brush DotReady = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#4CAF63"));
    private static readonly Brush DotWarn = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F0B429"));
    private static readonly Brush DotError = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#EF4444"));
    private static readonly Brush DotBusy = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#D4553F"));

    private static readonly Brush TabActiveBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1A1D22"));
    private static readonly Brush TabActiveFg = Brushes.White;
    private static readonly Brush TabIdleFg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#8E96A8"));

    public MainWindow()
    {
        InitializeComponent();
        PreviewKeyDown += MainWindow_PreviewKeyDown;

        _baseDir = (App.OverrideBaseDir ?? AppContext.BaseDirectory)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        _appDir = Path.Combine(_baseDir, "app");
        _configPath = Path.Combine(_baseDir, "launcher.config.json");
        _versionPath = Path.Combine(_appDir, "version.json");

        // Register the toast AUMID shortcut against the portable launcher stub (not the
        // extracted host), so Start-menu toasts launch the real launcher.
        ToastService.Initialize(Path.Combine(_baseDir, "RustCuiLauncher.exe"));

        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(25) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("RustCuiStudio-Launcher/1.0");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");

        LoadState();
        Log.Write($"Launcher started: baseDir={_baseDir}, installed=v{GetInstalledVersionInfo().Version}");

        BtnUpdate.IsVisibleChanged += (_, _) =>
        {
            if (BtnUpdate.IsVisible) AnimateElementIn(BtnUpdate, 10, 220);
        };
        TxtSavedNotice.IsVisibleChanged += (_, _) =>
        {
            if (TxtSavedNotice.IsVisible) AnimateElementIn(TxtSavedNotice, 4, 180);
        };

        Loaded += async (_, _) =>
        {
            PlayLoadMotion();
            EnsureDesktopShortcut();
            UpdateRollbackButton();
            RefreshRecentProjects();
            _ = LoadChangelogAsync();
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
            catch (Exception ex)
            {
                // Keep defaults on malformed config
                Log.Write("Config load failed: " + ex.Message);
            }
        }

        if (string.IsNullOrWhiteSpace(_config.GitHubRepo))
            _config.GitHubRepo = DefaultRepo;
        if (string.IsNullOrWhiteSpace(_config.AssetPattern))
            _config.AssetPattern = DefaultAssetPattern;

        if (!File.Exists(_configPath))
            SaveConfig();

        ChkAutoCheck.IsChecked = _config.AutoCheckUpdates;
        ChkBeta.IsChecked = string.Equals(_config.UpdateChannel, "beta", StringComparison.OrdinalIgnoreCase);
        UpdateIdleProgressLabel();

        var vInfo = GetInstalledVersionInfo();
        TxtCurrentVersion.Text = $"v{Versioning.Normalize(vInfo.Version)}";
        TxtReleaseNotes.Text =
            $"Rust CUI Studio v{Versioning.Normalize(vInfo.Version)} — редактор CUI, codegen и portable-обновления.\n\n" +
            "• Figma-style canvas: слои, снапы, инспектор\n" +
            "• Oxide / Carbon export и импорт .cs";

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
            ? "Автообновление включено · SHA-256 · атомарный откат"
            : "Автообновление отключено · ручная проверка";
    }

    private void SetStatus(string header, string message, Brush dotBrush)
    {
        StatusDot.Fill = dotBrush;
        TxtStatusHeader.Text = header;
        TxtStatus.Text = message;
        AnimateElementIn(TxtStatusHeader, 3, 130);
        AnimateElementIn(TxtStatus, 4, 160);
    }

    // ── Motion helpers ────────────────────────────────────────────────────
    // Animations are short and functional: entrance, state change and busy pulse.
    // Respect the Windows "show animations" accessibility setting.
    private static bool MotionEnabled => SystemParameters.ClientAreaAnimation;

    private static DoubleAnimation Motion(double from, double to, int durationMs, int delayMs = 0, bool ease = true)
    {
        return new DoubleAnimation(from, to, new Duration(TimeSpan.FromMilliseconds(durationMs)))
        {
            BeginTime = TimeSpan.FromMilliseconds(delayMs),
            EasingFunction = ease ? new CubicEase { EasingMode = EasingMode.EaseOut } : null
        };
    }

    private static void AnimateElementIn(FrameworkElement element, double offsetY = 8, int durationMs = 180, int delayMs = 0)
    {
        if (!MotionEnabled) return;
        if (element.RenderTransform is not TranslateTransform)
            element.RenderTransform = new TranslateTransform();
        var transform = (TranslateTransform)element.RenderTransform;
        element.Opacity = 0;
        transform.Y = offsetY;
        element.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, durationMs, delayMs));
        transform.BeginAnimation(TranslateTransform.YProperty, Motion(offsetY, 0, durationMs, delayMs));
    }

    private void PlayLoadMotion()
    {
        if (!MotionEnabled)
        {
            RootSurface.Opacity = 1;
            RootTranslate.Y = 0;
            return;
        }

        RootSurface.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, 360));
        RootTranslate.BeginAnimation(TranslateTransform.YProperty, Motion(12, 0, 360));
        AnimateElementIn(HeroIdentity, 10, 460, 60);
        AnimateElementIn(LowerDeck, 14, 460, 220);
        AnimateElementIn(CommandDock, 18, 460, 320);
    }

    private void AnimatePanelIn(FrameworkElement panel, TranslateTransform transform)
    {
        if (!MotionEnabled)
        {
            panel.Opacity = 1;
            transform.X = 0;
            return;
        }
        panel.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, 180));
        transform.BeginAnimation(TranslateTransform.XProperty, Motion(10, 0, 180));
    }

    private void SetStatusPulse(bool busy)
    {
        if (!MotionEnabled)
        {
            StatusDotScale.ScaleX = 1;
            StatusDotScale.ScaleY = 1;
            StatusDot.Opacity = 1;
            return;
        }

        if (busy)
        {
            var scale = new DoubleAnimation(0.82, 1.18, new Duration(TimeSpan.FromMilliseconds(850)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            var opacity = new DoubleAnimation(0.45, 1, new Duration(TimeSpan.FromMilliseconds(850)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever
            };
            StatusDotScale.BeginAnimation(ScaleTransform.ScaleXProperty, scale);
            StatusDotScale.BeginAnimation(ScaleTransform.ScaleYProperty, scale);
            StatusDot.BeginAnimation(UIElement.OpacityProperty, opacity);
        }
        else
        {
            StatusDotScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
            StatusDotScale.BeginAnimation(ScaleTransform.ScaleYProperty, null);
            StatusDot.BeginAnimation(UIElement.OpacityProperty, null);
            StatusDotScale.ScaleX = 1;
            StatusDotScale.ScaleY = 1;
            StatusDot.Opacity = 1;
        }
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
        VersionFile? parsed = null;
        if (File.Exists(_versionPath))
        {
            try
            {
                parsed = JsonSerializer.Deserialize<VersionFile>(File.ReadAllText(_versionPath), JsonOpts);
            }
            catch { }
        }

        var result = parsed ?? new VersionFile { Version = "1.0.0" };
        if (string.IsNullOrWhiteSpace(result.Version))
            result.Version = "1.0.0";

        if (string.IsNullOrWhiteSpace(result.AppSha256))
        {
            string dllPath = Path.Combine(_appDir, "RustCuiStudio.dll");
            if (File.Exists(dllPath))
                result.AppSha256 = ComputeFileSha256(dllPath);
        }
        return result;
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
        _config.UpdateChannel = ChkBeta.IsChecked == true ? "beta" : "stable";
        File.WriteAllText(_configPath, JsonSerializer.Serialize(_config, PrettyJsonOpts));
        UpdateIdleProgressLabel();
    }

    private async Task<ReleaseInfo?> FetchFromReleasesAsync(string repo, string filter)
    {
        try
        {
            using var resp1 = await _http.GetAsync($"https://api.github.com/repos/{repo}/releases/latest");
            HttpResponseMessage resp = resp1;
            if (resp1.StatusCode == HttpStatusCode.NotFound)
            {
                resp = await _http.GetAsync($"https://api.github.com/repos/{repo}/releases?per_page=1");
            }
            using (resp)
            {
                if (!resp.IsSuccessStatusCode) return null;

                string json = await resp.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(json);
                JsonElement root = doc.RootElement;
                if (root.ValueKind == JsonValueKind.Array)
                {
                    if (root.GetArrayLength() == 0) return null;
                    root = root[0];
                }

                string tag = root.GetProperty("tag_name").GetString() ?? "1.0.0";
                string notes = root.TryGetProperty("body", out var bodyEl) ? (bodyEl.GetString() ?? "") : "";

                if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var asset in assetsEl.EnumerateArray())
                    {
                        string name = asset.GetProperty("name").GetString() ?? "";
                        string url = asset.GetProperty("browser_download_url").GetString() ?? "";
                        long sz = asset.TryGetProperty("size", out var szEl) ? szEl.GetInt64() : 0;
                        long id = asset.TryGetProperty("id", out var idEl) ? idEl.GetInt64() : 0;
                        string? updAt = asset.TryGetProperty("updated_at", out var updEl) ? updEl.GetString() : null;

                        if (name.Contains(filter, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(url))
                        {
                            return new ReleaseInfo(Versioning.Normalize(tag), url, name, sz, id, updAt, null, null, notes);
                        }
                    }
                }
            }
        }
        catch { }
        return null;
    }

    private async Task<ReleaseInfo?> FetchFromRepoManifestAsync(string repo)
    {
        try
        {
            string channel = string.Equals(_config.UpdateChannel, "beta", StringComparison.OrdinalIgnoreCase) ? "beta" : "latest";
            long ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            string url = $"https://raw.githubusercontent.com/{repo}/main/updates/{channel}.json?t={ts}";
            using var resp = await _http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            string json = await resp.Content.ReadAsStringAsync();
            var m = JsonSerializer.Deserialize<UpdateManifest>(json, JsonOpts);
            if (m == null || string.IsNullOrWhiteSpace(m.DownloadUrl)) return null;

            string ver = Versioning.Normalize(string.IsNullOrWhiteSpace(m.Version) ? "1.0.0" : m.Version);
            string assetName = string.IsNullOrWhiteSpace(m.AssetName) ? $"RustCuiStudio-Portable-v{ver}.zip" : m.AssetName;
            return new ReleaseInfo(ver, m.DownloadUrl, assetName, m.Size, 0, m.UpdatedAt, m.AppSha256, m.ZipSha256, m.Notes ?? "", m.LauncherSha256, m.LauncherDownloadUrl);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Fetches the last N release tags + bodies for the changelog view.</summary>
    private async Task<List<(string Tag, string Notes)>> FetchChangelogAsync(int count = 5)
    {
        var list = new List<(string, string)>();
        try
        {
            string repo = NormalizeGitHubRepo(_config.GitHubRepo);
            using var resp = await _http.GetAsync($"https://api.github.com/repos/{repo}/releases?per_page={count}");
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

    private async Task LoadChangelogAsync()
    {
        var releases = await FetchChangelogAsync(5);
        TxtChangelog.Text = releases.Count == 0
            ? "Не удалось загрузить историю версий."
            : string.Join("\n\n", releases.Select(r =>
                $"v{r.Tag}\n{string.Join("\n", (r.Notes ?? "").Split('\n').Take(6))}"));
    }

    private async Task CheckForUpdatesAsync(bool autoInstall)
    {
        if (_isBusy) return;

        string repo = NormalizeGitHubRepo(_config.GitHubRepo);
        string filter = string.IsNullOrWhiteSpace(_config.AssetPattern) ? DefaultAssetPattern : _config.AssetPattern.Trim();
        bool hasApp = File.Exists(GetStudioExePath());

        SetBusy(true, "ПРОВЕРКА ОБНОВЛЕНИЙ", "Проверяем наличие обновлений...");
        BtnUpdate.Visibility = Visibility.Collapsed;
        _latestRelease = null;

        ReleaseInfo? pendingUpdate = null;

        try
        {
            var relTask = FetchFromReleasesAsync(repo, filter);
            var manifestTask = FetchFromRepoManifestAsync(repo);
            await Task.WhenAll(relTask, manifestTask);

            ReleaseInfo? fromRel = relTask.Result;
            ReleaseInfo? fromManifest = manifestTask.Result;

            ReleaseInfo? candidate = fromRel;
            if (candidate == null)
            {
                candidate = fromManifest;
            }
            else if (fromManifest != null && Versioning.Compare(fromManifest.Version, candidate.Version) > 0)
            {
                candidate = fromManifest;
            }

            if (candidate == null)
            {
                SetStatus(
                    hasApp ? "ГОТОВО К ЗАПУСКУ" : "НЕТ ДОСТУПНЫХ РЕЛИЗОВ",
                    hasApp ? "Установлена актуальная локальная версия." : "Не удалось найти сборку приложения в репозитории.",
                    hasApp ? DotReady : DotWarn);
                TxtLatestBadge.Text = "";
                return;
            }

            // Prefer the curated notes from latest.json when both sources describe
            // the same version; GitHub release bodies may be generic.
            if (fromManifest != null
                && Versioning.Compare(fromManifest.Version, candidate.Version) == 0
                && !string.IsNullOrWhiteSpace(fromManifest.Notes))
            {
                candidate = candidate with { Notes = fromManifest.Notes };
            }

            var installed = GetInstalledVersionInfo();
            string currentStr = Versioning.Normalize(installed.Version);
            int verCmp = Versioning.Compare(candidate.Version, currentStr);

            // Only the version drives the update decision — the same version means no
            // re-download. (Hash / asset-metadata comparison proved too fragile: local
            // dev builds and GitHub re-uploads produce different bytes/timestamps for
            // the same release, causing perpetual "update available" loops. SHA-256 is
            // still verified during download for integrity.)
            bool needsUpdate = !hasApp || verCmp > 0;

            Log.Write($"Candidate v{candidate.Version} ({candidate.AssetName}, assetId={candidate.AssetId}), installed v{currentStr}, needsUpdate={needsUpdate}");
            TxtLatestBadge.Text = $"Последняя версия: v{candidate.Version}";
            var notesText = string.IsNullOrWhiteSpace(candidate.Notes)
                ? $"Релиз v{candidate.Version} ({candidate.AssetName})."
                : candidate.Notes;
            TxtReleaseNotes.Text = notesText;
            AnimateElementIn(TxtReleaseNotes, 4, 180);

            if (needsUpdate)
            {
                pendingUpdate = candidate;
                _latestRelease = pendingUpdate;
                BtnUpdate.Content = hasApp ? $"Обновить до v{candidate.Version}" : $"Скачать v{candidate.Version}";
                BtnUpdate.Visibility = Visibility.Visible;
                BtnUpdate.IsEnabled = true;

                if (!autoInstall)
                    ToastService.ShowUpdateAvailable(candidate.Version, currentStr);

                SetStatus(
                    hasApp ? "ДОСТУПНО ОБНОВЛЕНИЕ" : "УСТАНОВКА ПРИЛОЖЕНИЯ",
                    autoInstall
                        ? $"Найдена версия v{candidate.Version} — начинаем автоматическую загрузку..."
                        : $"Доступна версия v{candidate.Version} (установлена v{currentStr}).",
                    DotWarn);
            }
            else
            {
                SetStatus("АКТУАЛЬНАЯ ВЕРСИЯ", $"Установлена последняя версия v{currentStr}. Приложение готово к запуску.", DotReady);
            }

            // Self-update the launcher stub (same version as Studio, but the stub may lag behind).
            await UpdateLauncherIfNeededAsync(candidate);
        }
        catch (Exception ex)
        {
            Log.Write("Update check failed: " + ex);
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

        SetBusy(true, "ЗАГРУЗКА ОБНОВЛЕНИЯ", $"Загрузка версии v{_latestRelease.Version}...");
        Log.Write($"Downloading v{_latestRelease.Version} from {_latestRelease.DownloadUrl}");
        BtnUpdate.IsEnabled = false;
        BtnLaunch.IsEnabled = false;
        BtnCancel.Visibility = Visibility.Visible;
        BtnCancel.IsEnabled = true;

        _downloadCts = new CancellationTokenSource();
        CancellationToken token = _downloadCts.Token;

        string tempDir = Path.Combine(Path.GetTempPath(), "RustCuiStudioUpdate_" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);

        try
        {
            string downloadPath = Path.Combine(tempDir, _latestRelease.AssetName);
            using (var resp = await _http.GetAsync(_latestRelease.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, token))
            {
                resp.EnsureSuccessStatusCode();
                long totalBytes = resp.Content.Headers.ContentLength ?? _latestRelease.Size;
                await using var src = await resp.Content.ReadAsStreamAsync(token);
                await using var dst = File.Create(downloadPath);

                byte[] buffer = new byte[81920];
                long totalRead = 0;
                int read;
                var stopwatch = System.Diagnostics.Stopwatch.StartNew();
                while ((read = await src.ReadAsync(buffer, token)) > 0)
                {
                    await dst.WriteAsync(buffer.AsMemory(0, read), token);
                    totalRead += read;
                    if (totalBytes > 0)
                    {
                        double pct = (double)totalRead / totalBytes * 100.0;
                        double mb = totalRead / 1048576.0;
                        double totalMb = totalBytes / 1048576.0;
                        double speed = stopwatch.Elapsed.TotalSeconds > 0.5 ? (totalRead / 1048576.0) / stopwatch.Elapsed.TotalSeconds : 0;
                        string eta = speed > 0 && totalBytes > totalRead
                            ? $" · осталось ~{TimeSpan.FromSeconds((totalBytes - totalRead) / (speed * 1048576.0)):m\\:ss}"
                            : "";
                        ProgressBar.Value = Math.Min(100, pct);
                        ProgressBar.IsIndeterminate = false;
                        TxtProgressDetail.Text = $"Загружено {mb:F2} / {totalMb:F2} МБ ({pct:F0}%) · {speed:F1} МБ/с{eta}";
                    }
                    else
                    {
                        ProgressBar.IsIndeterminate = true;
                        TxtProgressDetail.Text = $"Загружено {totalRead / 1048576.0:F2} МБ";
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(_latestRelease.ZipSha256))
            {
                string? downloadSha = ComputeFileSha256(downloadPath);
                if (!string.Equals(downloadSha, _latestRelease.ZipSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Контрольная сумма загруженного архива не совпала с манифестом. Обновление отменено.");
            }

            ProgressBar.IsIndeterminate = false;
            ProgressBar.Value = 100;
            SetStatus("РАСПАКОВКА", "Обновление файлов приложения...", DotBusy);

            if (downloadPath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                string extractStage = Path.Combine(tempDir, "extracted");
                ZipFile.ExtractToDirectory(downloadPath, extractStage, overwriteFiles: true);

                string sourceAppDir = Directory.Exists(Path.Combine(extractStage, "app"))
                    ? Path.Combine(extractStage, "app")
                    : extractStage;

                // Verify the payload before it can replace a working install.
                if (!string.IsNullOrWhiteSpace(_latestRelease.AppSha256))
                {
                    string? stagedDllSha = ComputeFileSha256(Path.Combine(sourceAppDir, "RustCuiStudio.dll"));
                    if (stagedDllSha == null || !string.Equals(stagedDllSha, _latestRelease.AppSha256, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Хеш RustCuiStudio.dll не совпал с манифестом. Обновление отменено.");
                }

                KillRunningStudio();
                ApplyUpdateAtomically(sourceAppDir);
            }
            else if (downloadPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                KillRunningStudio();
                Directory.CreateDirectory(_appDir);
                File.Copy(downloadPath, Path.Combine(_appDir, "RustCuiStudio.exe"), overwrite: true);
            }

            string? actualDllSha = ComputeFileSha256(Path.Combine(_appDir, "RustCuiStudio.dll"));
            var vInfo = new VersionFile
            {
                Version = _latestRelease.Version,
                UpdatedAt = DateTime.UtcNow.ToString("O"),
                AppSha256 = actualDllSha ?? _latestRelease.AppSha256,
                ReleaseAssetId = _latestRelease.AssetId > 0 ? _latestRelease.AssetId : null,
                AssetUpdatedAt = _latestRelease.AssetUpdatedAt
            };
            File.WriteAllText(_versionPath, JsonSerializer.Serialize(vInfo, PrettyJsonOpts));

            TxtCurrentVersion.Text = $"v{_latestRelease.Version}";
            AnimateElementIn(TxtCurrentVersion, 4, 160);
            Log.Write($"Update v{_latestRelease.Version} installed successfully");
            SetStatus("ОБНОВЛЕНИЕ УСТАНОВЛЕНО", $"Версия v{_latestRelease.Version} установлена и готова к запуску.", DotReady);
            UpdateIdleProgressLabel();
            UpdateRollbackButton();
            ProgressBar.Value = 0;
            BtnUpdate.Visibility = Visibility.Collapsed;
            _latestRelease = null;
        }
        catch (OperationCanceledException)
        {
            Log.Write("Update download cancelled by user");
            SetStatus("ЗАГРУЗКА ОТМЕНЕНА", "Загрузка обновления прервана. Установлена текущая версия.", DotWarn);
            ProgressBar.IsIndeterminate = false;
            ProgressBar.Value = 0;
            BtnUpdate.IsEnabled = _latestRelease != null;
        }
        catch (Exception ex)
        {
            Log.Write("Update failed: " + ex);
            SetStatus("ОШИБКА ОБНОВЛЕНИЯ", ex.Message, DotError);
            ProgressBar.IsIndeterminate = false;
            ProgressBar.Value = 0;
            BtnUpdate.IsEnabled = _latestRelease != null;
        }
        finally
        {
            try { Directory.Delete(tempDir, true); } catch { }
            BtnLaunch.IsEnabled = File.Exists(GetStudioExePath());
            BtnCancel.Visibility = Visibility.Collapsed;
            _downloadCts?.Dispose();
            _downloadCts = null;
            SetBusy(false);
        }
    }

    private void BtnCancel_Click(object sender, RoutedEventArgs e)
    {
        _downloadCts?.Cancel();
        BtnCancel.IsEnabled = false;
    }

    private static string GetLauncherVersion()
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

    /// <summary>
    /// Replaces the standalone RustCuiLauncher.exe stub with a newer published launcher,
    /// so users don't have to re-download it manually. The running host can't replace
    /// itself, so the new version takes effect on the next launch (the stub re-extracts
    /// its embedded host).
    /// </summary>
    private async Task UpdateLauncherIfNeededAsync(ReleaseInfo candidate)
    {
        if (string.IsNullOrWhiteSpace(candidate.LauncherDownloadUrl)) return;

        string launcherVer = GetLauncherVersion();
        if (Versioning.Compare(candidate.Version, launcherVer) <= 0) return; // already current

        string launcherPath = Path.Combine(_baseDir, "RustCuiLauncher.exe");
        if (!File.Exists(launcherPath)) return;

        // If the running process IS this file, it's locked and can't be replaced here.
        string? runningPath = Environment.ProcessPath;
        if (runningPath != null && string.Equals(Path.GetFullPath(runningPath), Path.GetFullPath(launcherPath), StringComparison.OrdinalIgnoreCase))
            return;

        Log.Write($"Launcher self-update available: v{launcherVer} -> v{candidate.Version}");
        string newPath = launcherPath + ".new";
        try
        {
            using (var resp = await _http.GetAsync(candidate.LauncherDownloadUrl))
            {
                resp.EnsureSuccessStatusCode();
                await using var src = await resp.Content.ReadAsStreamAsync();
                await using var dst = File.Create(newPath);
                await src.CopyToAsync(dst);
            }

            if (!string.IsNullOrWhiteSpace(candidate.LauncherSha256))
            {
                string? sha = ComputeFileSha256(newPath);
                if (sha == null || !string.Equals(sha, candidate.LauncherSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Хеш лаунчера не совпал с манифестом.");
            }

            string backupPath = launcherPath + ".old";
            try { if (File.Exists(backupPath)) File.Delete(backupPath); } catch { }
            try { File.Move(launcherPath, backupPath); } catch { }
            File.Move(newPath, launcherPath);

            Log.Write($"Launcher updated to v{candidate.Version} (applies on next start)");
        }
        catch (Exception ex)
        {
            Log.Write("Launcher self-update failed: " + ex);
            try { if (File.Exists(newPath)) File.Delete(newPath); } catch { }
        }
    }

    private static void KillRunningStudio()
    {
        foreach (var proc in Process.GetProcessesByName("RustCuiStudio"))
        {
            try { proc.Kill(true); proc.WaitForExit(2000); } catch { }
        }
    }

    /// <summary>
    /// Stages the new payload next to the live install and swaps directories, so an
    /// interrupted update leaves the previous working version in place.
    /// </summary>
    private void ApplyUpdateAtomically(string sourceAppDir)
    {
        string newDir = _appDir + ".new";
        string backupDir = _appDir + ".bak";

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

            if (Directory.Exists(_appDir))
            {
                Directory.Move(_appDir, backupDir);
                movedOld = true;
            }

            Directory.Move(newDir, _appDir);
        }
        catch
        {
            if (movedOld && !Directory.Exists(_appDir) && Directory.Exists(backupDir))
            {
                try { Directory.Move(backupDir, _appDir); } catch { }
            }
            try { if (Directory.Exists(newDir)) Directory.Delete(newDir, true); } catch { }
            throw;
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
        SetStatusPulse(busy);
        if (header != null && status != null)
        {
            SetStatus(header, status, DotBusy);
        }
    }

    private void SwitchTab(bool showSettings)
    {
        PanelHome.Visibility = showSettings ? Visibility.Collapsed : Visibility.Visible;
        PanelSettings.Visibility = showSettings ? Visibility.Visible : Visibility.Collapsed;
        TxtSavedNotice.Visibility = Visibility.Collapsed;

        if (showSettings) AnimatePanelIn(PanelSettings, SettingsTranslate);
        else AnimatePanelIn(PanelHome, HomeTranslate);

        BtnTabHome.Background = showSettings ? Brushes.Transparent : TabActiveBg;
        BtnTabHome.Foreground = showSettings ? TabIdleFg : TabActiveFg;
        BtnTabSettings.Background = showSettings ? TabActiveBg : Brushes.Transparent;
        BtnTabSettings.Foreground = showSettings ? TabActiveFg : TabIdleFg;
    }

    private void BtnTabHome_Click(object sender, RoutedEventArgs e) => SwitchTab(false);
    private void BtnTabSettings_Click(object sender, RoutedEventArgs e) => SwitchTab(true);
    private void BtnMinimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();

    private void MainWindow_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            if (PanelSettings.Visibility == Visibility.Visible) SwitchTab(false);
            else Close();
            e.Handled = true;
            return;
        }

        if (e.Key == Key.F5)
        {
            if (BtnRefreshTop.IsEnabled)
            {
                BtnCheckUpdates_Click(BtnRefreshTop, new RoutedEventArgs());
                e.Handled = true;
            }
            return;
        }

        if (e.Key == Key.Enter && BtnLaunch.IsEnabled && !_isBusy)
        {
            // Let focused controls handle Enter themselves; otherwise launch.
            if (Keyboard.FocusedElement is Button || Keyboard.FocusedElement is CheckBox) return;
            BtnLaunch_Click(BtnLaunch, new RoutedEventArgs());
            e.Handled = true;
        }
    }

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

    private void BtnOpenLog_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Log.Write("Log opened from settings");
            Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{Log.FilePath}\"")
            {
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Не удалось открыть лог: {ex.Message}\n{Log.FilePath}", "Rust CUI Studio");
        }
    }

    private void BtnOpenFolder_Click(object sender, RoutedEventArgs e)
    {
        Process.Start(new ProcessStartInfo("explorer.exe", $"\"{_baseDir}\"") { UseShellExecute = true });
    }

    /// <summary>
    /// Verifies the installed app's key files and SHA-256 against the published manifest,
    /// re-downloading the current version if anything is missing or corrupt.
    /// </summary>
    private async void BtnRepair_Click(object sender, RoutedEventArgs e)
    {
        if (_isBusy) return;
        SetBusy(true, "ПРОВЕРКА", "Проверяем целостность установленных файлов...");

        try
        {
            string exe = GetStudioExePath();
            string dll = Path.Combine(_appDir, "RustCuiStudio.dll");
            bool missing = !File.Exists(exe) || !File.Exists(dll);

            string? installedSha = missing ? null : ComputeFileSha256(dll);
            var manifest = await FetchFromRepoManifestAsync(NormalizeGitHubRepo(_config.GitHubRepo));
            bool hashMismatch = manifest != null
                && !string.IsNullOrWhiteSpace(manifest.AppSha256)
                && !string.Equals(installedSha, manifest.AppSha256, StringComparison.OrdinalIgnoreCase);

            if (!missing && !hashMismatch)
            {
                SetStatus("ФАЙЛЫ В ПОРЯДКЕ", "Проверка SHA-256 пройдена — установка не повреждена.", DotReady);
                return;
            }

            string reason = missing ? "файлы приложения отсутствуют" : "хеш RustCuiStudio.dll не совпадает с манифестом";
            Log.Write($"Repair triggered: {reason}");
            SetStatus("ТРЕБУЕТСЯ ВОССТАНОВЛЕНИЕ", $"Обнаружена проблема ({reason}) — перекачиваем актуальную версию...", DotWarn);

            _latestRelease = manifest ?? await FetchFromReleasesAsync(NormalizeGitHubRepo(_config.GitHubRepo), _config.AssetPattern);
            if (_latestRelease == null)
            {
                SetStatus("НЕ УДАЛОСЬ", "Не удалось получить манифест релиза для восстановления.", DotError);
                return;
            }
            await DownloadAndApplyUpdateAsync();
        }
        catch (Exception ex)
        {
            Log.Write("Repair failed: " + ex);
            SetStatus("ОШИБКА ПРОВЕРКИ", ex.Message, DotError);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private void BtnCollectDiagnostics_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            string outDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string zipPath = Path.Combine(outDir, $"RustCuiStudio-Diagnostics-{DateTime.Now:yyyyMMdd-HHmmss}.zip");

            var dlg = new Microsoft.Win32.SaveFileDialog
            {
                FileName = Path.GetFileName(zipPath),
                Filter = "ZIP-архив (*.zip)|*.zip",
                Title = "Сохранить диагностический архив",
                InitialDirectory = outDir
            };
            if (dlg.ShowDialog() != true) return;
            zipPath = dlg.FileName;

            using var fs = new FileStream(zipPath, FileMode.Create);
            using var zip = new ZipArchive(fs, ZipArchiveMode.Create);
            AddDiagnosticFile(zip, Log.FilePath, "launcher.log");
            AddDiagnosticFile(zip, Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "RustCuiStudio", "logs", "studio.log"), "studio.log");
            AddDiagnosticFile(zip, _versionPath, "version.json");
            AddDiagnosticFile(zip, _configPath, "launcher.config.json");

            Log.Write("Diagnostics archive written: " + zipPath);
            SetStatus("ОТЧЁТ СОБРАН", $"Архив сохранён: {Path.GetFileName(zipPath)}", DotReady);
        }
        catch (Exception ex)
        {
            Log.Write("Diagnostics collection failed: " + ex);
            MessageBox.Show($"Не удалось собрать отчёт:\n{ex.Message}", "Rust CUI Studio");
        }
    }

    private static void AddDiagnosticFile(ZipArchive zip, string path, string entryName)
    {
        if (!File.Exists(path)) return;
        ZipArchiveEntry entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        using var src = File.OpenRead(path);
        using var dst = entry.Open();
        src.CopyTo(dst);
    }

    /// <summary>Reads the version of the previous install kept in app.bak (if any).</summary>
    private string? GetBackupVersion()
    {
        string backupVersionPath = Path.Combine(_appDir + ".bak", "version.json");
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

    private void UpdateRollbackButton()
    {
        string? backup = GetBackupVersion();
        BtnRollback.IsEnabled = backup != null;
        TxtRollbackInfo.Text = backup != null
            ? $"Доступна предыдущая версия: v{backup}"
            : "Резервная копия предыдущей версии отсутствует.";
    }

    private async void BtnRollback_Click(object sender, RoutedEventArgs e)
    {
        string backupDir = _appDir + ".bak";
        if (_isBusy) return;
        if (!Directory.Exists(backupDir))
        {
            SetStatus("НЕТ РЕЗЕРВНОЙ КОПИИ", "Предыдущая версия не найдена.", DotWarn);
            return;
        }

        SetBusy(true, "ОТКАТ", "Восстанавливаем предыдущую версию...");
        try
        {
            KillRunningStudio();
            string tmp = _appDir + ".rollback";
            try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch { }

            if (Directory.Exists(_appDir)) Directory.Move(_appDir, tmp);
            Directory.Move(backupDir, _appDir);
            try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch { }

            Log.Write("Rollback completed from app.bak");
            UpdateRollbackButton();
            var vInfo = GetInstalledVersionInfo();
            TxtCurrentVersion.Text = $"v{Versioning.Normalize(vInfo.Version)}";
            SetStatus("ОТКАТ ВЫПОЛНЕН", $"Восстановлена версия v{Versioning.Normalize(vInfo.Version)}.", DotReady);
        }
        catch (Exception ex)
        {
            Log.Write("Rollback failed: " + ex);
            SetStatus("ОШИБКА ОТКАТА", ex.Message, DotError);
        }
        finally
        {
            SetBusy(false);
        }
    }

    // ── Recent projects ─────────────────────────────────────────────────
    private string GetProjectsDir()
    {
        string dir = Path.Combine(_baseDir, "Projects");
        try { Directory.CreateDirectory(dir); } catch { }
        return dir;
    }

    private List<(string Path, string Name, DateTime Modified)> GetRecentProjects()
    {
        var result = new List<(string Path, string Name, DateTime Modified)>();
        string dir = GetProjectsDir();
        if (!Directory.Exists(dir)) return result;
        foreach (string file in Directory.GetFiles(dir, "*.rcui.json", SearchOption.AllDirectories))
        {
            result.Add((file, Path.GetFileNameWithoutExtension(file), File.GetLastWriteTime(file)));
        }
        result.Sort((a, b) => b.Modified.CompareTo(a.Modified));
        return result.Take(5).ToList();
    }

    private void RefreshRecentProjects()
    {
        RecentProjectsPanel.Children.Clear();
        var projects = GetRecentProjects();
        if (projects.Count == 0)
        {
            RecentProjectsPanel.Children.Add(new TextBlock
            {
                Text = "Сохранённых проектов пока нет",
                FontSize = 11.5,
                Foreground = (Brush)FindResource("TextDimBrush")
            });
            return;
        }

        foreach (var p in projects)
        {
            var btn = new Button
            {
                Content = p.Name,
                Style = (Style)FindResource("SecondaryBtn"),
                Height = 30,
                Padding = new Thickness(12, 0, 12, 0),
                FontSize = 11.5,
                HorizontalAlignment = HorizontalAlignment.Left,
                ToolTip = p.Path
            };
            btn.Click += (_, _) => LaunchStudioWithProject(p.Path);
            RecentProjectsPanel.Children.Add(btn);
        }
    }

    private void LaunchStudioWithProject(string projectPath)
    {
        string exe = GetStudioExePath();
        if (!File.Exists(exe))
        {
            SetStatus("ФАЙЛ НЕ НАЙДЕН", $"Исполняемый файл не найден: {exe}", DotError);
            return;
        }
        Process.Start(new ProcessStartInfo(exe)
        {
            Arguments = $"--open \"{projectPath}\"",
            WorkingDirectory = Path.GetDirectoryName(exe) ?? _appDir,
            UseShellExecute = true
        });
        Application.Current.Shutdown(0);
    }

    /// <summary>
    /// Creates a desktop shortcut to the standalone launcher on first run, so users can
    /// launch the app from the desktop without navigating to its folder.
    /// </summary>
    private void EnsureDesktopShortcut()
    {
        try
        {
            string launcherExe = Path.Combine(_baseDir, "RustCuiLauncher.exe");
            if (!File.Exists(launcherExe)) return;

            // Skip when running the host directly (e.g. Debug) — there's no standalone stub.
            string? runningPath = Environment.ProcessPath;
            if (runningPath != null && string.Equals(Path.GetFullPath(runningPath), Path.GetFullPath(launcherExe), StringComparison.OrdinalIgnoreCase))
                return;

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string lnkPath = Path.Combine(desktop, "Rust CUI Studio.lnk");

            Type? shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType)!;
            object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath })!;
            Type scType = shortcut.GetType();
            // Read the current target so we don't clobber a shortcut the user re-pointed manually.
            string currentTarget = (string?)scType.InvokeMember("TargetPath", BindingFlags.GetProperty, null, shortcut, null) ?? "";
            if (File.Exists(lnkPath) && !string.IsNullOrEmpty(currentTarget) && !string.Equals(currentTarget, launcherExe, StringComparison.OrdinalIgnoreCase))
            {
                return; // user redirected it — leave it alone
            }

            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { launcherExe });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { _baseDir });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Rust CUI Studio Launcher" });
            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { launcherExe + ",0" });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);

            Log.Write("Desktop shortcut refreshed: " + lnkPath);
        }
        catch (Exception ex)
        {
            Log.Write("Desktop shortcut creation failed: " + ex);
        }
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
        public string UpdateChannel { get; set; } = "stable";
    }

    private sealed class VersionFile
    {
        public string Version { get; set; } = "1.0.0";
        public string? UpdatedAt { get; set; }
        public string? AppSha256 { get; set; }
        public long? ReleaseAssetId { get; set; }
        public string? AssetUpdatedAt { get; set; }
    }

    private sealed class UpdateManifest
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
    }

    private sealed record ReleaseInfo(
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
}
