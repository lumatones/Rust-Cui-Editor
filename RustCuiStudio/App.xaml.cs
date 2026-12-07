using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows;
using Microsoft.Win32;

namespace RustCuiStudio;

public partial class App : Application
{
    private HttpListener? _listener;
    private CancellationTokenSource? _cts;
    private int _port;
    private readonly Assembly _assembly = Assembly.GetExecutingAssembly();
    private IReadOnlyDictionary<string, byte[]>? _vaultAssets;
    private DateTime _lastHeartbeat = DateTime.UtcNow;
    private volatile bool _hasClientConnected;
    private string _sessionToken = string.Empty;
    private string? _openProjectPath;
    private string? _openProjectContent;
    private Process? _browserProcess;
    private StudioWindow? _studioWindow;
    private bool _fallbackTriggered;
    private const long MaxApiBodyBytes = 64L * 1024 * 1024;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        DispatcherUnhandledException += (_, unhandled) =>
            StudioLog.Write("Unhandled exception: " + unhandled.Exception);

        bool isSelfTest = e.Args.Any(a => a.Equals("--self-test", StringComparison.OrdinalIgnoreCase));

        ParseOpenArgument(e.Args);
        ToastService.Initialize();

        try
        {
            _vaultAssets = AssetVault.LoadInMemory(_assembly);

            if (isSelfTest)
            {
                byte[]? idx = GetStaticAsset("/index.html");
                byte[]? js = GetStaticAsset("/js/app.js");
                byte[]? items = GetStaticAsset("/data/rust-items.js");
                if (idx == null || idx.Length == 0 || js == null || js.Length == 0 || items == null || items.Length == 0)
                    throw new InvalidOperationException("Required UI assets failed self-test.");
                Environment.Exit(0);
                return;
            }

            _port = GetFreeTcpPort();
            _sessionToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            _cts = new CancellationTokenSource();
            _port = StartEmbeddedServer(_port, _cts.Token);

            string url = $"http://127.0.0.1:{_port}/index.html";
            StudioLog.Write($"Host started on 127.0.0.1:{_port} (pid {Environment.ProcessId})");
            LaunchAppWindow(url);
        }
        catch (Exception ex)
        {
            if (isSelfTest)
            {
                Console.Error.WriteLine(ex.ToString());
                Environment.Exit(1);
                return;
            }

            StudioLog.Write("Startup failed: " + ex);
            MessageBox.Show(
                $"Ошибка запуска Rust CUI Studio:\n{ex.Message}",
                "Rust CUI Studio",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            Shutdown(1);
        }
    }

    private static int GetFreeTcpPort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private void ParseOpenArgument(string[] args)
    {
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], "--open", StringComparison.OrdinalIgnoreCase))
            {
                string path = args[i + 1];
                try
                {
                    if (File.Exists(path))
                    {
                        _openProjectPath = path;
                        _openProjectContent = File.ReadAllText(path, Encoding.UTF8);
                    }
                    else
                    {
                        StudioLog.Write("--open target not found: " + path);
                    }
                }
                catch (Exception ex)
                {
                    StudioLog.Write("--open read failed: " + ex.Message);
                }
                break;
            }
        }
    }

    /// <summary>
    /// Binds the loopback listener, retrying on a fresh port if the initial one was
    /// claimed in the (narrow) TOCTOU window between picking a free port and starting.
    /// Returns the port that was actually bound.
    /// </summary>
    private int StartEmbeddedServer(int port, CancellationToken ct)
    {
        int currentPort = port;
        for (int attempt = 0; ; attempt++)
        {
            _listener = new HttpListener();
            _listener.Prefixes.Add($"http://127.0.0.1:{currentPort}/");
            try
            {
                _listener.Start();
                break;
            }
            catch (HttpListenerException) when (attempt < 5)
            {
                _listener.Close();
                currentPort = GetFreeTcpPort();
            }
        }

        Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    var ctx = await _listener.GetContextAsync();
                    _ = Task.Run(() => HandleRequestAsync(ctx), ct);
                }
                catch (HttpListenerException) when (ct.IsCancellationRequested)
                {
                    break;
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch
                {
                    // Ignore transient listener errors
                }
            }
        }, ct);

        return currentPort;
    }

    private static readonly HttpClient IconHttp = new() { Timeout = TimeSpan.FromSeconds(5) };
    private static readonly System.Text.RegularExpressions.Regex SafeIconNameRe = new(@"^[a-zA-Z0-9._-]+$", System.Text.RegularExpressions.RegexOptions.Compiled);

    private async Task HandleRequestAsync(HttpListenerContext ctx)
    {
        string path = ctx.Request.Url?.AbsolutePath ?? "/";
        if (path == "/") path = "/index.html";

        ctx.Response.AddHeader("Cache-Control", "no-store");
        AddSecurityHeaders(ctx.Response, path);

        if (path.StartsWith("/api/", StringComparison.Ordinal) && !IsAuthorizedApiRequest(ctx))
        {
            ctx.Response.StatusCode = 403;
            byte[] denied = Encoding.UTF8.GetBytes("Forbidden");
            ctx.Response.ContentType = "text/plain; charset=utf-8";
            ctx.Response.ContentLength64 = denied.Length;
            await ctx.Response.OutputStream.WriteAsync(denied);
            ctx.Response.Close();
            return;
        }

        try
        {
            if (path.StartsWith("/item-icon/", StringComparison.Ordinal) && path.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
            {
                string shortname = path.Substring("/item-icon/".Length, path.Length - "/item-icon/".Length - ".png".Length);
                await HandleItemIconAsync(ctx, shortname);
                return;
            }

            if (path == "/api/heartbeat")
            {
                _hasClientConnected = true;
                _lastHeartbeat = DateTime.UtcNow;
                await WriteJsonAsync(ctx.Response, new { ok = true });
                return;
            }

            if (path == "/api/dialog/save" && ctx.Request.HttpMethod == "POST")
            {
                string body = await ReadBodyAsync(ctx.Request);
                var req = JsonSerializer.Deserialize<SaveFileRequest>(body, JsonOptions);
                string? savedPath = await Dispatcher.InvokeAsync(() => ShowSaveDialog(req));
                await WriteJsonAsync(ctx.Response, new { saved = savedPath != null, path = savedPath });
                return;
            }

            if (path == "/api/dialog/open" && ctx.Request.HttpMethod == "POST")
            {
                string body = await ReadBodyAsync(ctx.Request);
                var req = JsonSerializer.Deserialize<OpenFileRequest>(body, JsonOptions);
                var result = await Dispatcher.InvokeAsync(() => ShowOpenDialog(req));
                await WriteJsonAsync(ctx.Response, result);
                return;
            }

            if (path == "/api/dialog/open-image" && ctx.Request.HttpMethod == "POST")
            {
                var result = await Dispatcher.InvokeAsync(ShowOpenImagesDialog);
                await WriteJsonAsync(ctx.Response, result);
                return;
            }

            if (path == "/api/clipboard" && ctx.Request.HttpMethod == "POST")
            {
                string body = await ReadBodyAsync(ctx.Request);
                var req = JsonSerializer.Deserialize<ClipboardRequest>(body, JsonOptions);
                await Dispatcher.InvokeAsync(() =>
                {
                    if (!string.IsNullOrEmpty(req?.Text))
                        Clipboard.SetText(req.Text);
                });
                await WriteJsonAsync(ctx.Response, new { ok = true });
                return;
            }

            if (path == "/api/exit" && ctx.Request.HttpMethod == "POST")
            {
                await WriteJsonAsync(ctx.Response, new { ok = true });
                _ = Dispatcher.BeginInvoke(() => Shutdown(0));
                return;
            }

            if (path == "/api/check-update")
            {
                await WriteJsonAsync(ctx.Response, await CheckForStudioUpdateAsync());
                return;
            }

            if (path == "/api/initial-project")
            {
                await WriteJsonAsync(ctx.Response, new
                {
                    hasProject = _openProjectContent != null,
                    fileName = _openProjectPath != null ? Path.GetFileName(_openProjectPath) : null,
                    content = _openProjectContent
                });
                return;
            }

            if (path == "/api/import/csharp" && ctx.Request.HttpMethod == "POST")
            {
                string source = await ReadBodyAsync(ctx.Request);
                string result = CSharpCuiImporter.Import(source);
                byte[] resultBytes = Encoding.UTF8.GetBytes(result);
                ctx.Response.ContentType = "application/json; charset=utf-8";
                ctx.Response.ContentLength64 = resultBytes.Length;
                await ctx.Response.OutputStream.WriteAsync(resultBytes);
                ctx.Response.Close();
                return;
            }

            if (path == "/api/codegen/validate" && ctx.Request.HttpMethod == "POST")
            {
                string source = await ReadBodyAsync(ctx.Request);
                string result = CodegenValidator.Validate(source);
                byte[] resultBytes = Encoding.UTF8.GetBytes(result);
                ctx.Response.ContentType = "application/json; charset=utf-8";
                ctx.Response.ContentLength64 = resultBytes.Length;
                await ctx.Response.OutputStream.WriteAsync(resultBytes);
                ctx.Response.Close();
                return;
            }

            if (path == "/api/apply-update" && ctx.Request.HttpMethod == "POST")
            {
                await WriteJsonAsync(ctx.Response, new { ok = true });
                _ = Dispatcher.BeginInvoke(LaunchUpdaterAndExit);
                return;
            }

            // Serve static files strictly from encrypted in-memory vault in Release (or dev embedded/disk in Debug)
            byte[]? bytes = GetStaticAsset(path);

            if (bytes == null)
            {
                ctx.Response.StatusCode = 404;
                byte[] notFound = Encoding.UTF8.GetBytes("Not Found");
                await ctx.Response.OutputStream.WriteAsync(notFound);
                ctx.Response.Close();
                return;
            }

            // Inject the per-session token into the entry page rather than passing it
            // in the launch URL (keeps it out of the process list and browser history).
            if (path == "/index.html")
            {
                string html = Encoding.UTF8.GetString(bytes);
                html = html.Replace("__SESSION_TOKEN__", _sessionToken);
                bytes = Encoding.UTF8.GetBytes(html);
            }

            ctx.Response.ContentType = GetContentType(path);
            ctx.Response.ContentLength64 = bytes.Length;
            await ctx.Response.OutputStream.WriteAsync(bytes);
            ctx.Response.Close();
        }
        catch (InvalidDataException)
        {
            try
            {
                ctx.Response.StatusCode = 413;
                byte[] tooLarge = Encoding.UTF8.GetBytes("Payload Too Large");
                await ctx.Response.OutputStream.WriteAsync(tooLarge);
                ctx.Response.Close();
            }
            catch
            {
                // Ignore response close errors
            }
        }
        catch (Exception ex)
        {
            StudioLog.Write($"Request {path} failed: {ex}");
            try
            {
                ctx.Response.StatusCode = 500;
                byte[] err = Encoding.UTF8.GetBytes(ex.Message);
                await ctx.Response.OutputStream.WriteAsync(err);
                ctx.Response.Close();
            }
            catch
            {
                // Ignore response close errors
            }
        }
    }

    private static async Task HandleItemIconAsync(HttpListenerContext ctx, string shortname)
    {
        if (string.IsNullOrWhiteSpace(shortname) || !SafeIconNameRe.IsMatch(shortname))
        {
            ctx.Response.StatusCode = 400;
            ctx.Response.Close();
            return;
        }

        string cacheDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "RustCuiStudio", "icon-cache");
        string cacheFile = Path.Combine(cacheDir, shortname + ".png");

        byte[]? bytes = null;
        if (File.Exists(cacheFile))
        {
            try
            {
                bytes = await File.ReadAllBytesAsync(cacheFile);
                if (bytes.Length == 0) bytes = null;
            }
            catch { bytes = null; }
        }

        if (bytes == null)
        {
            try
            {
                using var resp = await IconHttp.GetAsync($"https://czechrust.eu/img/textures2D/{Uri.EscapeDataString(shortname)}.png");
                if (resp.IsSuccessStatusCode)
                {
                    bytes = await resp.Content.ReadAsByteArrayAsync();
                    if (bytes.Length > 0)
                    {
                        Directory.CreateDirectory(cacheDir);
                        string tmp = cacheFile + ".tmp";
                        await File.WriteAllBytesAsync(tmp, bytes);
                        File.Move(tmp, cacheFile, overwrite: true);
                    }
                    else
                    {
                        bytes = null;
                    }
                }
            }
            catch { bytes = null; }
        }

        if (bytes == null)
        {
            ctx.Response.StatusCode = 404;
            ctx.Response.Close();
            return;
        }

        ctx.Response.StatusCode = 200;
        ctx.Response.ContentType = "image/png";
        ctx.Response.Headers["Cache-Control"] = "public, max-age=604800";
        ctx.Response.ContentLength64 = bytes.Length;
        await ctx.Response.OutputStream.WriteAsync(bytes);
        ctx.Response.Close();
    }

    private static void AddSecurityHeaders(HttpListenerResponse resp, string path)
    {
        resp.AddHeader("X-Content-Type-Options", "nosniff");
        resp.AddHeader("X-Frame-Options", "DENY");
        resp.AddHeader("Referrer-Policy", "no-referrer");
        if (path.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
        {
            resp.AddHeader("Content-Security-Policy",
                "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; " +
                "script-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; font-src 'self' data:; object-src 'none'; " +
                "base-uri 'none'; frame-ancestors 'none'");
        }
    }

    /// <summary>
    /// Only the page opened by this process may call the local API. Requests must carry the
    /// per-session token (so other local pages cannot forge them) and must not come from a
    /// foreign Origin (so websites cannot POST to the loopback port).
    /// </summary>
    private bool IsAuthorizedApiRequest(HttpListenerContext ctx)
    {
        string? origin = ctx.Request.Headers["Origin"];
        if (!string.IsNullOrEmpty(origin))
        {
            string expected = $"http://127.0.0.1:{_port}";
            if (!string.Equals(origin.TrimEnd('/'), expected, StringComparison.OrdinalIgnoreCase))
                return false;
        }

        string? token = ctx.Request.Headers["X-Session-Token"];
        if (string.IsNullOrEmpty(token) || string.IsNullOrEmpty(_sessionToken))
            return false;

        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(token),
            Encoding.UTF8.GetBytes(_sessionToken));
    }

    private static async Task<string> ReadBodyAsync(HttpListenerRequest request)
    {
        if (request.ContentLength64 > MaxApiBodyBytes)
            throw new InvalidDataException("Request body is too large.");

        using var buffer = new MemoryStream();
        byte[] chunk = new byte[81920];
        int read;
        while ((read = await request.InputStream.ReadAsync(chunk)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > MaxApiBodyBytes)
                throw new InvalidDataException("Request body is too large.");
        }

        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    private byte[]? GetStaticAsset(string urlPath)
    {
        if (_vaultAssets != null)
        {
            return _vaultAssets.TryGetValue(urlPath, out byte[]? data) ? data : null;
        }
#if DEBUG
        string relative = urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
        return TryReadEmbeddedResource(urlPath) ?? TryReadLocalFile(relative);
#else
        return null;
#endif
    }

    private byte[]? TryReadEmbeddedResource(string urlPath)
    {
        // Embedded resource names use dots for directory separators under root namespace
        string clean = urlPath.TrimStart('/').Replace('/', '.').Replace('\\', '.');
        string targetSuffix = $".wwwroot.{clean}";

        string? resName = _assembly
            .GetManifestResourceNames()
            .FirstOrDefault(n => n.Equals($"RustCuiStudio.wwwroot.{clean}", StringComparison.OrdinalIgnoreCase)
                              || n.EndsWith(targetSuffix, StringComparison.OrdinalIgnoreCase));

        if (resName == null) return null;

        using var stream = _assembly.GetManifestResourceStream(resName);
        if (stream == null) return null;
        using var ms = new MemoryStream();
        stream.CopyTo(ms);
        return ms.ToArray();
    }

    private static byte[]? TryReadLocalFile(string relative)
    {
        string baseDir = AppContext.BaseDirectory;
        string candidate = Path.Combine(baseDir, "wwwroot", relative);
        if (File.Exists(candidate)) return File.ReadAllBytes(candidate);
        return null;
    }

    private static string GetContentType(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".js" => "application/javascript; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" => "image/jpeg",
            ".jpeg" => "image/jpeg",
            ".cs" => "text/plain; charset=utf-8",
            ".ico" => "image/x-icon",
            ".ttf" => "font/ttf",
            ".woff" => "font/woff",
            ".woff2" => "font/woff2",
            _ => "application/octet-stream"
        };
    }

    private static string GetProjectsDir()
    {
        // Projects live next to the launcher (portable root), e.g. <portable>\Projects.
        string dir = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "Projects"));
        try { Directory.CreateDirectory(dir); } catch { }
        return dir;
    }

    private readonly Dictionary<string, string> _lastSavedPaths = new(StringComparer.OrdinalIgnoreCase);

    private string? ShowSaveDialog(SaveFileRequest? req)
    {
        string kind = (req?.DefaultFileName ?? "").EndsWith(".cs", StringComparison.OrdinalIgnoreCase) ? "cs" : "project";
        if (req?.SilentIfKnown == true
            && _lastSavedPaths.TryGetValue(kind, out string? knownPath)
            && !string.IsNullOrWhiteSpace(knownPath)
            && Directory.Exists(Path.GetDirectoryName(knownPath)))
        {
            File.WriteAllText(knownPath, req.Content ?? string.Empty, new UTF8Encoding(false));
            return knownPath;
        }

        string? initialDir = req?.InitialDirectory;
        if (string.IsNullOrWhiteSpace(initialDir) || !Directory.Exists(initialDir))
            initialDir = GetProjectsDir();

        var dlg = new SaveFileDialog
        {
            FileName = req?.DefaultFileName ?? "MyRustPluginUI",
            Filter = req?.Filter ?? "All Files (*.*)|*.*",
            Title = req?.Title ?? "Сохранить файл",
            InitialDirectory = initialDir
        };
        if (dlg.ShowDialog() == true)
        {
            File.WriteAllText(dlg.FileName, req?.Content ?? string.Empty, new UTF8Encoding(false));
            _lastSavedPaths[kind] = dlg.FileName;
            return dlg.FileName;
        }
        return null;
    }

    private static object ShowOpenImagesDialog()
    {
        var dlg = new OpenFileDialog
        {
            Filter = "Изображения (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif|All Files (*.*)|*.*",
            Title = "Импорт фотографий / картинок",
            Multiselect = true
        };
        if (dlg.ShowDialog() == true)
        {
            var files = new List<object>();
            foreach (var filePath in dlg.FileNames)
            {
                byte[] bytes = File.ReadAllBytes(filePath);
                string ext = Path.GetExtension(filePath).ToLowerInvariant().TrimStart('.');
                string mime = ext switch
                {
                    "jpg" or "jpeg" => "image/jpeg",
                    "webp" => "image/webp",
                    "gif" => "image/gif",
                    "bmp" => "image/bmp",
                    _ => "image/png"
                };
                string base64 = Convert.ToBase64String(bytes);
                string cleanKey = Path.GetFileNameWithoutExtension(filePath)
                    .ToLowerInvariant()
                    .Replace(' ', '_');
                files.Add(new
                {
                    fileName = Path.GetFileName(filePath),
                    key = cleanKey,
                    base64,
                    dataUrl = $"data:{mime};base64,{base64}"
                });
            }
            return new { opened = true, files };
        }
        return new { opened = false };
    }

    private static object ShowOpenDialog(OpenFileRequest? req)
    {
        var dlg = new OpenFileDialog
        {
            Filter = req?.Filter ?? "Project & CUI Files (*.rcui.json;*.json)|*.rcui.json;*.json|All Files (*.*)|*.*",
            Title = req?.Title ?? "Открыть файл",
            InitialDirectory = GetProjectsDir()
        };
        if (dlg.ShowDialog() == true)
        {
            string content = File.ReadAllText(dlg.FileName, Encoding.UTF8);
            return new { opened = true, path = dlg.FileName, fileName = Path.GetFileName(dlg.FileName), content };
        }
        return new { opened = false };
    }

    private void LaunchAppWindow(string url)
    {
        // Prefer the embedded WebView2 window; fall back to an external Chromium app
        // window if the WebView2 runtime is not installed.
        var window = new StudioWindow(url);
        _studioWindow = window;
        window.WebView2Unavailable += () =>
        {
            _fallbackTriggered = true;
            _studioWindow = null;
            window.Close();
            LaunchExternalBrowser(url);
        };
        window.FileDropped += (fileName, content) =>
        {
            _openProjectPath = fileName;
            _openProjectContent = content;
            window.ReloadProject();
        };
        window.Closed += (_, _) =>
        {
            if (_fallbackTriggered) return;
            _ = Dispatcher.BeginInvoke(() => Shutdown(0));
        };
        window.Show();
        StartHeartbeatMonitor();
    }

    private void LaunchExternalBrowser(string url)
    {
        string? browserPath = FindChromiumAppBrowser();
        if (browserPath != null)
        {
            string profileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "RustCuiStudio",
                "AppProfile");
            Directory.CreateDirectory(profileDir);

            var psi = new ProcessStartInfo
            {
                FileName = browserPath,
                Arguments = $"--app=\"{url}\" --user-data-dir=\"{profileDir}\" --start-maximized --no-first-run --no-default-browser-check --disable-features=msEdgeFirstRunExperience",
                UseShellExecute = false
            };

            var proc = Process.Start(psi);
            if (proc != null)
            {
                _browserProcess = proc;
                Task.Run(async () =>
                {
                    await proc.WaitForExitAsync();
                    await Task.Delay(1500);
                    if (!_hasClientConnected || (DateTime.UtcNow - _lastHeartbeat).TotalSeconds > 3.5)
                    {
                        _ = Dispatcher.BeginInvoke(() => Shutdown(0));
                        return;
                    }

                    while (!_cts!.IsCancellationRequested)
                    {
                        await Task.Delay(1500);
                        if ((DateTime.UtcNow - _lastHeartbeat).TotalSeconds > 5.0)
                        {
                            _ = Dispatcher.BeginInvoke(() => Shutdown(0));
                            break;
                        }
                    }
                });
                return;
            }
        }

        // Last resort: default browser.
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        StartHeartbeatMonitor();
    }

    private void StartHeartbeatMonitor()
    {
        Task.Run(async () =>
        {
            await Task.Delay(10000);
            while (!_cts!.IsCancellationRequested)
            {
                await Task.Delay(2000);
                if (_hasClientConnected && (DateTime.UtcNow - _lastHeartbeat).TotalSeconds > 6.0)
                {
                    _ = Dispatcher.BeginInvoke(() => Shutdown(0));
                    break;
                }
            }
        });
    }

    private static string? FindChromiumAppBrowser()
    {
        string[] candidates =
        [
            @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Google\Chrome\Application\chrome.exe",
            @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
        ];
        return candidates.FirstOrDefault(File.Exists);
    }

    private static async Task WriteJsonAsync(HttpListenerResponse resp, object payload)
    {
        string json = JsonSerializer.Serialize(payload, JsonOptions);
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        resp.ContentType = "application/json; charset=utf-8";
        resp.ContentLength64 = bytes.Length;
        await resp.OutputStream.WriteAsync(bytes);
        resp.Close();
    }

    private static string GetInstalledVersion()
    {
        try
        {
            string versionPath = Path.Combine(AppContext.BaseDirectory, "version.json");
            if (File.Exists(versionPath))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(versionPath));
                // The launcher writes "Version" (PascalCase) while build-release.ps1 writes
                // "version"; accept both so the installed version never reads as "0.0.0".
                if (doc.RootElement.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String)
                    return v.GetString() ?? "0.0.0";
                if (doc.RootElement.TryGetProperty("Version", out var v2) && v2.ValueKind == JsonValueKind.String)
                    return v2.GetString() ?? "0.0.0";
            }
        }
        catch { }

        // Fall back to the assembly version when version.json is missing (e.g. running
        // a raw Debug build or an install whose manifest was never written).
        try
        {
            string? exePath = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exePath))
            {
                var fvi = System.Diagnostics.FileVersionInfo.GetVersionInfo(exePath);
                if (!string.IsNullOrWhiteSpace(fvi.FileVersion) && fvi.FileVersion != "0.0.0.0")
                    return fvi.FileVersion.Trim().TrimStart('v', 'V').Split('-')[0];
            }
        }
        catch { }
        return "0.0.0";
    }

    private static string GetConfiguredRepo()
    {
        try
        {
            string configPath = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "launcher.config.json"));
            if (File.Exists(configPath))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(configPath));
                if (doc.RootElement.TryGetProperty("gitHubRepo", out var r) && r.ValueKind == JsonValueKind.String)
                    return (r.GetString() ?? "lumatones/Rust-Cui-Editor").Trim('/');
            }
        }
        catch { }
        return "lumatones/Rust-Cui-Editor";
    }

    private static int CompareVersions(string a, string b)
        => CompareNumericSegments(
            (a ?? "").Trim().TrimStart('v', 'V').Split('-')[0],
            (b ?? "").Trim().TrimStart('v', 'V').Split('-')[0]);

    /// <summary>
    /// Numeric fallback for version strings <see cref="System.Version"/> cannot parse
    /// (five-plus components or embedded suffixes). Compares each dot-separated segment's
    /// leading digits numerically so "1.10" still sorts after "1.9".
    /// </summary>
    private static int CompareNumericSegments(string a, string b)
    {
        int[] Segments(string s)
        {
            var list = new List<int>();
            foreach (string part in s.Split('.'))
            {
                int num = 0;
                int i = 0;
                while (i < part.Length && char.IsDigit(part[i])) { num = num * 10 + (part[i] - '0'); i++; }
                list.Add(num);
            }
            return list.ToArray();
        }

        int[] sa = Segments(a);
        int[] sb = Segments(b);
        int count = Math.Max(sa.Length, sb.Length);
        for (int i = 0; i < count; i++)
        {
            int x = i < sa.Length ? sa[i] : 0;
            int y = i < sb.Length ? sb[i] : 0;
            if (x != y) return x.CompareTo(y);
        }
        return 0;
    }

    private async Task<object> CheckForStudioUpdateAsync()
    {
        string installed = GetInstalledVersion();
        try
        {
            string repo = GetConfiguredRepo();
            string url = $"https://raw.githubusercontent.com/{repo}/main/updates/latest.json?t={DateTimeOffset.UtcNow.ToUnixTimeSeconds()}";
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
            using var resp = await http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return new { updateAvailable = false, installedVersion = installed };
            string json = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("version", out var v) || v.ValueKind != JsonValueKind.String)
                return new { updateAvailable = false, installedVersion = installed };
            string latest = v.GetString() ?? "0.0.0";
            bool updateAvailable = CompareVersions(latest, installed) > 0;
            if (updateAvailable) ToastService.ShowUpdateAvailable(latest, installed);
            return new { updateAvailable, installedVersion = installed, latestVersion = latest };
        }
        catch
        {
            return new { updateAvailable = false, installedVersion = installed };
        }
    }

    private void LaunchUpdaterAndExit()
    {
        try
        {
            string launcherPath = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "RustCuiLauncher.exe"));
            if (File.Exists(launcherPath))
            {
                Process.Start(new ProcessStartInfo(launcherPath)
                {
                    WorkingDirectory = Path.GetDirectoryName(launcherPath),
                    UseShellExecute = true
                });
            }
        }
        catch (Exception ex)
        {
            StudioLog.Write("Launch updater failed: " + ex);
        }
        CloseBrowserWindow();
        Shutdown(0);
    }

    /// <summary>Closes the Chromium --app window so the old editor doesn't linger after an update.</summary>
    private void CloseBrowserWindow()
    {
        try
        {
            if (_browserProcess != null && !_browserProcess.HasExited)
                _browserProcess.Kill(entireProcessTree: true);
        }
        catch (Exception ex)
        {
            StudioLog.Write("Close browser window failed: " + ex.Message);
        }

        // Close the embedded WebView2 window (if it is the active surface).
        _ = Dispatcher.BeginInvoke(() =>
        {
            try { _studioWindow?.Close(); } catch { }
        });
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _cts?.Cancel();
        try { _listener?.Stop(); } catch { }
        try { _listener?.Close(); } catch { }
        CloseBrowserWindow();
        base.OnExit(e);
    }

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private sealed record SaveFileRequest(string? DefaultFileName, string? Filter, string? Title, string? Content, string? InitialDirectory, bool SilentIfKnown = false);
    private sealed record OpenFileRequest(string? Filter, string? Title);
    private sealed record ClipboardRequest(string? Text);
}
