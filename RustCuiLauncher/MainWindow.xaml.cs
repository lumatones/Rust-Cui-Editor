using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Threading;
using ShapePath = System.Windows.Shapes.Path;
using WpfEllipse = System.Windows.Shapes.Ellipse;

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
    private const double HeroBaseTiltX = 6;
    private const double HeroBaseTiltY = 18;
    // 3D hero rotation fields removed — replaced by the 2D reactor core scene.
    private Canvas? _infectionLayer;
    private readonly List<UIElement> _infectionArt = new();
    private readonly Random _rng = new(0x5EED);
    private bool _infectionActive;
    private WpfEllipse? _infectionFront;
    private DispatcherTimer? _infectionTimer;
    private CancellationTokenSource? _glitchCts;

    private static readonly Brush DotReady = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#3ECF8E"));
    private static readonly Brush DotWarn = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F0B429"));
    private static readonly Brush DotError = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#EF4444"));
    private static readonly Brush DotBusy = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#CE422B"));

    private static readonly Brush TabActiveBg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#232C39"));
    private static readonly Brush TabActiveFg = Brushes.White;
    private static readonly Brush TabIdleFg = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#8E96A8"));

    public MainWindow()
    {
        InitializeComponent();
        InitializeHero2D();
        PreviewKeyDown += MainWindow_PreviewKeyDown;

        _baseDir = (App.OverrideBaseDir ?? AppContext.BaseDirectory)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        _appDir = Path.Combine(_baseDir, "app");
        _configPath = Path.Combine(_baseDir, "launcher.config.json");
        _versionPath = Path.Combine(_appDir, "version.json");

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
            InitAmbient();
            InitScan();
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
        UpdateIdleProgressLabel();

        var vInfo = GetInstalledVersionInfo();
        TxtCurrentVersion.Text = $"v{NormalizeVerString(vInfo.Version)}";
        TxtReleaseNotes.Text =
            $"Rust CUI Studio v{NormalizeVerString(vInfo.Version)} — редактор CUI, codegen и portable-обновления.\n\n" +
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
        GlitchText(TxtStatusHeader, header);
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
        HeroGlow.BeginAnimation(UIElement.OpacityProperty, Motion(0.05, 0.5, 700, 80));
        HeroVisual.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, 520, 120));
        HeroVisualScale.BeginAnimation(ScaleTransform.ScaleXProperty, Motion(0.92, 1, 520, 120));
        HeroVisualScale.BeginAnimation(ScaleTransform.ScaleYProperty, Motion(0.92, 1, 520, 120));
        HeroVisualTranslate.BeginAnimation(TranslateTransform.YProperty, Motion(10, 0, 420, 120));
        AnimateElementIn(HeroIdentity, 10, 460, 60);
        AnimateElementIn(LowerDeck, 14, 460, 220);
        AnimateElementIn(CommandDock, 18, 460, 320);

        var warmDriftX = new DoubleAnimation(-26, 22, new Duration(TimeSpan.FromSeconds(13)))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        var warmDriftY = new DoubleAnimation(-12, 16, new Duration(TimeSpan.FromSeconds(16)))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        var coolDriftX = new DoubleAnimation(20, -24, new Duration(TimeSpan.FromSeconds(17)))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        var coolDriftY = new DoubleAnimation(14, -12, new Duration(TimeSpan.FromSeconds(14)))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        AuroraWarmTranslate.BeginAnimation(TranslateTransform.XProperty, warmDriftX);
        AuroraWarmTranslate.BeginAnimation(TranslateTransform.YProperty, warmDriftY);
        AuroraCoolTranslate.BeginAnimation(TranslateTransform.XProperty, coolDriftX);
        AuroraCoolTranslate.BeginAnimation(TranslateTransform.YProperty, coolDriftY);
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

    // ── Contamination ("infection") visuals ───────────────────────────
    // While the launcher is busy a procedural contamination spreads
    // across the window — glowing veins, drifting spores, a toxic light
    // that floods the 3D hero and a glitching status readout. When the
    // work finishes the infection cleanses itself away.

    private static Duration Ms(double milliseconds) => new(TimeSpan.FromMilliseconds(milliseconds));

    private void StartInfection()
    {
        if (!MotionEnabled || _infectionActive) return;
        _infectionLayer ??= InfectionLayer;
        if (_infectionLayer is null || ActualWidth < 50 || ActualHeight < 50) return;

        ClearInfectionArt();
        _infectionActive = true;

        var origin = GetInfectionOrigin();
        SpawnVeinCluster(origin);
        CreateInfectionFront(origin);

        _infectionLayer.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, 380, 60));



        InfectProgressBar(true);

        if (ScanLayer is not null)
            ScanLayer.BeginAnimation(UIElement.OpacityProperty, Motion(0.1, 0.32, 450));

        _infectionTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(70) };
        _infectionTimer.Tick += (_, _) => UpdateInfectionFront();
        _infectionTimer.Start();
    }

    private void StopInfection()
    {
        if (!_infectionActive) return;
        _infectionActive = false;
        _infectionTimer?.Stop();
        _infectionTimer = null;

        if (_infectionLayer is not null)
        {
            _infectionLayer.BeginAnimation(UIElement.OpacityProperty, Motion(1, 0, 620));
            var cleanup = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(680) };
            cleanup.Tick += (s, _) =>
            {
                cleanup.Stop();
                ClearInfectionArt();
            };
            cleanup.Start();
        }



        InfectProgressBar(false);

        if (ScanLayer is not null)
            ScanLayer.BeginAnimation(UIElement.OpacityProperty, Motion(0.32, 0.1, 600));
    }

    private void ClearInfectionArt()
    {
        if (_infectionLayer is null) return;
        foreach (var art in _infectionArt)
            _infectionLayer.Children.Remove(art);
        _infectionArt.Clear();
        _infectionFront = null;
    }

    private Point GetInfectionOrigin()
    {
        if (ProgressBar is not null && _infectionLayer is not null && ProgressBar.ActualWidth > 0)
        {
            try
            {
                return ProgressBar.TranslatePoint(
                    new Point(ProgressBar.ActualWidth * 0.5, ProgressBar.ActualHeight * 0.5),
                    _infectionLayer);
            }
            catch { }
        }
        return new Point(ActualWidth * 0.4, ActualHeight - 120);
    }

    private void SpawnVeinCluster(Point origin)
    {
        if (_infectionLayer is null) return;
        int primary = 11 + _rng.Next(3);
        for (int i = 0; i < primary; i++)
        {
            double angle = (360.0 / primary) * i + (_rng.NextDouble() * 36 - 18);
            SpawnVein(origin, angle, 0, _rng.Next(360));
        }

        for (int i = 0; i < 8; i++)
        {
            double a = _rng.NextDouble() * Math.PI * 2;
            double dist = 16 + _rng.NextDouble() * 84;
            SpawnSpore(new Point(origin.X + Math.Cos(a) * dist, origin.Y + Math.Sin(a) * dist), _rng.Next(520));
        }

        SpawnNode(origin, 9, 0);
    }

    private void SpawnVein(Point start, double angleDegrees, int depth, int delay)
    {
        if (_infectionLayer is null || depth > 2) return;

        var figure = new PathFigure { StartPoint = start };
        double direction = angleDegrees * Math.PI / 180.0;
        var current = start;
        double chord = 0;
        int segments = 3 + _rng.Next(3);

        for (int seg = 0; seg < segments; seg++)
        {
            double length = (34 + _rng.NextDouble() * 62) * (depth == 0 ? 1.0 : depth == 1 ? 0.7 : 0.5);
            direction += (_rng.NextDouble() - 0.5) * 1.05;
            var end = new Point(
                current.X + Math.Cos(direction) * length,
                current.Y + Math.Sin(direction) * length);

            var mid = new Point((current.X + end.X) / 2, (current.Y + end.Y) / 2);
            double perp = direction + Math.PI / 2;
            double bend = (_rng.NextDouble() - 0.5) * length * 0.85;
            var control = new Point(mid.X + Math.Cos(perp) * bend, mid.Y + Math.Sin(perp) * bend);

            figure.Segments.Add(new QuadraticBezierSegment(control, end, true));
            chord += length;
            current = end;

            if (_rng.NextDouble() < 0.45)
                SpawnSpore(end, delay + 240 + _rng.Next(500));

            if (depth < 2 && _rng.NextDouble() < 0.42)
            {
                double branch = direction * 180.0 / Math.PI + (_rng.NextDouble() * 64 - 32);
                SpawnVein(end, branch, depth + 1, delay + 180 + _rng.Next(420));
            }
        }

        var geometry = new PathGeometry();
        geometry.Figures.Add(figure);
        double pathLength = chord * 1.3 + 6;

        double thickness = Math.Max(1.1, 3.4 - depth * 0.9);
        var growth = Ms(480 + chord * 3.0);
        var beginAt = TimeSpan.FromMilliseconds(delay);

        var glow = new ShapePath
        {
            Data = geometry,
            Stroke = new SolidColorBrush(Color.FromArgb(90, 0x9B, 0xFF, 0x3D)),
            StrokeThickness = thickness * 4.0,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeDashArray = new DoubleCollection { pathLength, pathLength },
            StrokeDashOffset = pathLength
        };
        glow.BeginAnimation(ShapePath.StrokeDashOffsetProperty,
            new DoubleAnimation(pathLength, 0, growth)
            { BeginTime = beginAt, EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });

        var core = new ShapePath
        {
            Data = geometry,
            Stroke = new SolidColorBrush(Color.FromRgb(0xC8, 0xFF, 0x6E)),
            StrokeThickness = thickness,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeDashArray = new DoubleCollection { pathLength, pathLength },
            StrokeDashOffset = pathLength
        };
        core.BeginAnimation(ShapePath.StrokeDashOffsetProperty,
            new DoubleAnimation(pathLength, 0, growth)
            { BeginTime = beginAt, EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });

        _infectionLayer.Children.Add(glow);
        _infectionLayer.Children.Add(core);
        _infectionArt.Add(glow);
        _infectionArt.Add(core);

        if (depth <= 1)
            SpawnNode(current, 3.5 + _rng.Next(4), delay + 480);
    }

    private void SpawnSpore(Point position, int delay)
    {
        if (_infectionLayer is null) return;
        double size = 2.2 + _rng.NextDouble() * 3.4;
        double left = position.X - size / 2;
        double top = position.Y - size / 2;

        var spore = new WpfEllipse
        {
            Width = size,
            Height = size,
            Fill = new SolidColorBrush(Color.FromArgb(215, 0xB4, 0xFF, 0x54)),
            Opacity = 0
        };
        Canvas.SetLeft(spore, left);
        Canvas.SetTop(spore, top);
        spore.RenderTransformOrigin = new Point(0.5, 0.5);
        spore.RenderTransform = new ScaleTransform();
        var scale = (ScaleTransform)spore.RenderTransform;

        spore.BeginAnimation(UIElement.OpacityProperty,
            new DoubleAnimation(0, 0.85, Ms(400)) { BeginTime = TimeSpan.FromMilliseconds(delay) });

        var pulse = new DoubleAnimation(0.5, 1.3, Ms(700 + _rng.Next(500)))
        {
            BeginTime = TimeSpan.FromMilliseconds(delay),
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        scale.BeginAnimation(ScaleTransform.ScaleXProperty, pulse);
        scale.BeginAnimation(ScaleTransform.ScaleYProperty, pulse);

        spore.BeginAnimation(Canvas.TopProperty,
            new DoubleAnimation(top, top - 12 - _rng.NextDouble() * 10, TimeSpan.FromSeconds(2 + _rng.NextDouble() * 2))
            {
                BeginTime = TimeSpan.FromMilliseconds(delay),
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever
            });

        _infectionLayer.Children.Add(spore);
        _infectionArt.Add(spore);
    }

    private void SpawnNode(Point position, double size, int delay)
    {
        if (_infectionLayer is null) return;

        var fill = new RadialGradientBrush
        {
            GradientOrigin = new Point(0.5, 0.5),
            Center = new Point(0.5, 0.5),
            RadiusX = 0.5,
            RadiusY = 0.5
        };
        fill.GradientStops.Add(new GradientStop(Color.FromRgb(0xE0, 0xFF, 0xB0), 0));
        fill.GradientStops.Add(new GradientStop(Color.FromArgb(170, 0x9B, 0xFF, 0x3D), 0.4));
        fill.GradientStops.Add(new GradientStop(Color.FromArgb(0, 0x9B, 0xFF, 0x3D), 1));

        var node = new WpfEllipse { Width = size, Height = size, Fill = fill, Opacity = 0 };
        Canvas.SetLeft(node, position.X - size / 2);
        Canvas.SetTop(node, position.Y - size / 2);
        node.RenderTransformOrigin = new Point(0.5, 0.5);
        node.RenderTransform = new ScaleTransform();
        var scale = (ScaleTransform)node.RenderTransform;

        node.BeginAnimation(UIElement.OpacityProperty,
            new DoubleAnimation(0, 0.95, Ms(320)) { BeginTime = TimeSpan.FromMilliseconds(Math.Max(0, delay)) });

        var pulse = new DoubleAnimation(0.7, 1.5, Ms(600 + _rng.Next(400)))
        {
            BeginTime = TimeSpan.FromMilliseconds(Math.Max(0, delay)),
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        scale.BeginAnimation(ScaleTransform.ScaleXProperty, pulse);
        scale.BeginAnimation(ScaleTransform.ScaleYProperty, pulse);

        _infectionLayer.Children.Add(node);
        _infectionArt.Add(node);
    }

    private void CreateInfectionFront(Point origin)
    {
        if (_infectionLayer is null) return;
        const double size = 120;

        var fill = new RadialGradientBrush
        {
            GradientOrigin = new Point(0.5, 0.5),
            Center = new Point(0.5, 0.5),
            RadiusX = 0.5,
            RadiusY = 0.5
        };
        fill.GradientStops.Add(new GradientStop(Color.FromArgb(120, 0xB4, 0xFF, 0x54), 0));
        fill.GradientStops.Add(new GradientStop(Color.FromArgb(60, 0x9B, 0xFF, 0x3D), 0.4));
        fill.GradientStops.Add(new GradientStop(Color.FromArgb(0, 0x9B, 0xFF, 0x3D), 1));

        var front = new WpfEllipse { Width = size, Height = size, Fill = fill, Opacity = 0.8 };
        Canvas.SetLeft(front, origin.X - size / 2);
        Canvas.SetTop(front, origin.Y - size / 2);
        front.RenderTransformOrigin = new Point(0.5, 0.5);
        front.RenderTransform = new ScaleTransform();
        var scale = (ScaleTransform)front.RenderTransform;
        var pulse = new DoubleAnimation(0.85, 1.2, Ms(900))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        scale.BeginAnimation(ScaleTransform.ScaleXProperty, pulse);
        scale.BeginAnimation(ScaleTransform.ScaleYProperty, pulse);

        _infectionLayer.Children.Add(front);
        _infectionArt.Add(front);
        _infectionFront = front;
    }

    private void UpdateInfectionFront()
    {
        if (_infectionFront is null || _infectionLayer is null || ProgressBar is null) return;
        if (ProgressBar.ActualWidth <= 0) return;
        try
        {
            double ratio = ProgressBar.IsIndeterminate ? 0.5 : Math.Clamp(ProgressBar.Value / 100.0, 0, 1);
            var p = ProgressBar.TranslatePoint(
                new Point(ProgressBar.ActualWidth * ratio, ProgressBar.ActualHeight * 0.5),
                _infectionLayer);
            Canvas.SetLeft(_infectionFront, p.X - _infectionFront.Width / 2);
            Canvas.SetTop(_infectionFront, p.Y - _infectionFront.Height / 2);
        }
        catch { }
    }

    private void InfectProgressBar(bool infect)
    {
        if (ProgressBar is null) return;
        var brush = new SolidColorBrush(infect ? Color.FromRgb(0xCE, 0x42, 0x2B) : Color.FromRgb(0x9B, 0xFF, 0x3D));
        ProgressBar.Foreground = brush;
        brush.BeginAnimation(SolidColorBrush.ColorProperty,
            new ColorAnimation(
                infect ? Color.FromRgb(0x9B, 0xFF, 0x3D) : Color.FromRgb(0xCE, 0x42, 0x2B),
                Ms(infect ? 550 : 750)));
    }

    private void InfectCore(bool infect)
    {
        if (_coreGlowBrush is null || _coreBodyBrush is null) return;
        var glow0 = infect ? Color.FromRgb(155, 255, 61) : Color.FromRgb(255, 155, 124);
        var glow1 = infect ? Color.FromArgb(180, 122, 232, 42) : Color.FromArgb(180, 240, 113, 79);
        var glow2 = infect ? Color.FromArgb(60, 60, 200, 30) : Color.FromArgb(60, 199, 67, 43);
        var body0 = infect ? Color.FromRgb(200, 255, 140) : Color.FromRgb(255, 176, 148);
        var body1 = infect ? Color.FromRgb(122, 232, 42) : Color.FromRgb(199, 67, 43);
        var body2 = infect ? Color.FromRgb(60, 160, 30) : Color.FromRgb(142, 42, 31);
        var dur = Ms(infect ? 600 : 750);

        _coreGlowBrush.GradientStops[0].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(glow0, dur));
        _coreGlowBrush.GradientStops[1].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(glow1, dur));
        _coreGlowBrush.GradientStops[2].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(glow2, dur));
        _coreBodyBrush.GradientStops[0].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(body0, dur));
        _coreBodyBrush.GradientStops[1].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(body1, dur));
        _coreBodyBrush.GradientStops[2].BeginAnimation(GradientStop.ColorProperty, new ColorAnimation(body2, dur));

        if (_coreGlow?.Effect is DropShadowEffect shadow)
        {
            shadow.BeginAnimation(DropShadowEffect.ColorProperty,
                new ColorAnimation(
                    infect ? Color.FromRgb(122, 232, 42) : Color.FromRgb(240, 113, 79), dur));
        }
    }

    private void GlitchText(TextBlock target, string finalText, int stepMs = 22)
    {
        if (target is null) return;
        if (!MotionEnabled || string.IsNullOrEmpty(finalText)) { target.Text = finalText; return; }

        _glitchCts?.Cancel();
        _glitchCts = new CancellationTokenSource();
        var token = _glitchCts.Token;
        const string pool = "ΔΓΨΛΣΞ#%&@$*01<>[]";

        Task.Run(async () =>
        {
            try
            {
                const int steps = 12;
                for (int step = 1; step <= steps; step++)
                {
                    token.ThrowIfCancellationRequested();
                    var sb = new StringBuilder(finalText.Length);
                    int reveal = finalText.Length * step / steps;
                    for (int i = 0; i < finalText.Length; i++)
                        sb.Append(i < reveal ? finalText[i] : pool[_rng.Next(pool.Length)]);
                    var snapshot = sb.ToString();
                    await Dispatcher.InvokeAsync(() => target.Text = snapshot);
                    await Task.Delay(stepMs, token);
                }
                await Dispatcher.InvokeAsync(() => target.Text = finalText);
            }
            catch (OperationCanceledException) { }
        }, token);
    }

    private void InitAmbient()
    {
        var layer = AmbientLayer;
        if (layer is null) return;
        layer.Children.Clear();

        double w = Math.Max(600, ActualWidth);
        double h = Math.Max(400, ActualHeight);
        for (int i = 0; i < 26; i++)
        {
            double size = 1.4 + _rng.NextDouble() * 2.6;
            byte alpha = (byte)(30 + _rng.Next(48));
            Color color;
            if (i % 3 == 0) color = Color.FromArgb(alpha, 56, 168, 255);
            else if (i % 3 == 1) color = Color.FromArgb(alpha, 240, 113, 79);
            else color = Color.FromArgb(alpha, 155, 255, 61);
            var dot = new WpfEllipse { Width = size, Height = size, Fill = new SolidColorBrush(color) };
            double x = _rng.NextDouble() * w;
            double y = _rng.NextDouble() * h;
            Canvas.SetLeft(dot, x);
            Canvas.SetTop(dot, y);

            dot.BeginAnimation(Canvas.TopProperty,
                new DoubleAnimation(y, y - 26 - _rng.NextDouble() * 22, TimeSpan.FromSeconds(10 + _rng.NextDouble() * 14))
                {
                    AutoReverse = true,
                    RepeatBehavior = RepeatBehavior.Forever,
                    EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
                });

            dot.BeginAnimation(Canvas.LeftProperty,
                new DoubleAnimation(x, x + (_rng.NextDouble() * 34 - 17), TimeSpan.FromSeconds(8 + _rng.NextDouble() * 12))
                {
                    AutoReverse = true,
                    RepeatBehavior = RepeatBehavior.Forever,
                    EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
                });

            dot.BeginAnimation(UIElement.OpacityProperty,
                new DoubleAnimation(0.25, 0.75, TimeSpan.FromSeconds(3 + _rng.NextDouble() * 4))
                { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever });

            layer.Children.Add(dot);
        }
    }

    private void InitScan()
    {
        if (ScanBand is null) return;
        ScanBand.BeginAnimation(Canvas.TopProperty,
            new DoubleAnimation(-200, 1400, TimeSpan.FromSeconds(6))
            { RepeatBehavior = RepeatBehavior.Forever });
    }

    // ── Hero scene: 2D reactor core ────────────────────────────────────
    // A precision instrument dial replaces the old 3D crate: concentric
    // rotating rings, tick readouts, orbiting particles and a pulsing
    // core — all rendered with WPF 2D for pixel-perfect quality.

    private WpfEllipse? _coreGlow;
    private WpfEllipse? _coreBody;
    private WpfEllipse? _coreInner;
    private RadialGradientBrush? _coreGlowBrush;
    private RadialGradientBrush? _coreBodyBrush;
    private TranslateTransform? _heroParallax;

    private static Duration Sec(double seconds) => new(TimeSpan.FromSeconds(seconds));

    private void InitializeHero2D()
    {
        if (Hero3DHost is null) return;

        var scene = new Canvas { Width = 430, Height = 376 };
        double cx = 215, cy = 188;

        _heroParallax = new TranslateTransform();
        scene.RenderTransform = _heroParallax;

        // ── Static reference ring (R=165) ──
        AddStaticRing(scene, cx, cy, 165, Color.FromRgb(0x1A, 0x3A, 0x55), 1, 0.35);

        // ── Tick ring (R=152) — data readout, counter-clockwise 50s ──
        var ticks = new Canvas { Width = 430, Height = 376 };
        AddTickRing(ticks, cx, cy, 152);
        BeginRotation(ticks, 0, -360, 50);
        scene.Children.Add(ticks);

        // ── Arc segments ring (R=132) — 3 arcs, clockwise 28s ──
        var arcs = new Canvas { Width = 430, Height = 376 };
        AddArcRing(arcs, cx, cy, 132, 3, 102, 18);
        BeginRotation(arcs, 0, 360, 28);
        scene.Children.Add(arcs);

        // ── Thin solid ring (R=106) — warm, clockwise 18s ──
        var solidRing = new Canvas { Width = 430, Height = 376 };
        var solid = new WpfEllipse
        {
            Width = 212, Height = 212,
            Stroke = new SolidColorBrush(Color.FromArgb(100, 240, 113, 79)),
            StrokeThickness = 1.5
        };
        Canvas.SetLeft(solid, cx - 106);
        Canvas.SetTop(solid, cy - 106);
        solidRing.Children.Add(solid);
        BeginRotation(solidRing, 0, 360, 18);
        scene.Children.Add(solidRing);

        // ── Dashed ring (R=88) — cyan, counter-clockwise 14s ──
        var dashed = new Canvas { Width = 430, Height = 376 };
        var dash = new WpfEllipse
        {
            Width = 176, Height = 176,
            Stroke = new SolidColorBrush(Color.FromArgb(130, 56, 168, 255)),
            StrokeThickness = 1
        };
        dash.StrokeDashArray = new DoubleCollection { 10, 7 };
        Canvas.SetLeft(dash, cx - 88);
        Canvas.SetTop(dash, cy - 88);
        dashed.Children.Add(dash);
        BeginRotation(dashed, 0, -360, 14);
        scene.Children.Add(dashed);

        // ── Orbiting particles ──
        AddOrbitingParticle(scene, cx, cy, 132, 4, Color.FromRgb(56, 168, 255), 360, 28);
        AddOrbitingParticle(scene, cx, cy, 132, 4, Color.FromRgb(240, 113, 79), 360, 28, 120);
        AddOrbitingParticle(scene, cx, cy, 132, 3, Color.FromRgb(245, 202, 69), 360, 28, 240);
        AddOrbitingParticle(scene, cx, cy, 88, 3, Color.FromRgb(240, 113, 79), -360, 14);
        AddOrbitingParticle(scene, cx, cy, 88, 3, Color.FromRgb(56, 168, 255), -360, 14, 180);

        // ── Pulse ring — expanding radar ping ──
        AddPulseRing(scene, cx, cy);

        // ── Core ──
        _coreGlowBrush = new RadialGradientBrush
        {
            GradientOrigin = new Point(0.5, 0.5),
            Center = new Point(0.5, 0.5),
            RadiusX = 0.5,
            RadiusY = 0.5
        };
        _coreGlowBrush.GradientStops.Add(new GradientStop(Color.FromRgb(255, 155, 124), 0));
        _coreGlowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(180, 240, 113, 79), 0.35));
        _coreGlowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(60, 199, 67, 43), 0.65));
        _coreGlowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(0, 199, 67, 43), 1));

        _coreGlow = new WpfEllipse
        {
            Width = 96, Height = 96,
            Fill = _coreGlowBrush,
            Effect = new DropShadowEffect
            {
                Color = Color.FromRgb(240, 113, 79),
                BlurRadius = 30,
                ShadowDepth = 0,
                Opacity = 0.5
            }
        };
        Canvas.SetLeft(_coreGlow, cx - 48);
        Canvas.SetTop(_coreGlow, cy - 48);
        _coreGlow.RenderTransformOrigin = new Point(0.5, 0.5);
        _coreGlow.RenderTransform = new ScaleTransform();
        scene.Children.Add(_coreGlow);

        _coreBodyBrush = new RadialGradientBrush
        {
            GradientOrigin = new Point(0.5, 0.42),
            Center = new Point(0.5, 0.42),
            RadiusX = 0.55,
            RadiusY = 0.55
        };
        _coreBodyBrush.GradientStops.Add(new GradientStop(Color.FromRgb(255, 176, 148), 0));
        _coreBodyBrush.GradientStops.Add(new GradientStop(Color.FromRgb(199, 67, 43), 0.55));
        _coreBodyBrush.GradientStops.Add(new GradientStop(Color.FromRgb(142, 42, 31), 1));

        _coreBody = new WpfEllipse
        {
            Width = 46, Height = 46,
            Fill = _coreBodyBrush,
            Stroke = new SolidColorBrush(Color.FromArgb(80, 255, 176, 148)),
            StrokeThickness = 0.5
        };
        Canvas.SetLeft(_coreBody, cx - 23);
        Canvas.SetTop(_coreBody, cy - 23);
        scene.Children.Add(_coreBody);

        _coreInner = new WpfEllipse
        {
            Width = 16, Height = 16,
            Fill = new RadialGradientBrush
            {
                GradientOrigin = new Point(0.5, 0.5),
                Center = new Point(0.5, 0.5),
                RadiusX = 0.5,
                RadiusY = 0.5
            }
        };
        ((RadialGradientBrush)_coreInner.Fill).GradientStops.Add(new GradientStop(Color.FromRgb(255, 240, 230), 0));
        ((RadialGradientBrush)_coreInner.Fill).GradientStops.Add(new GradientStop(Color.FromRgb(255, 176, 148), 0.6));
        ((RadialGradientBrush)_coreInner.Fill).GradientStops.Add(new GradientStop(Color.FromArgb(0, 255, 155, 124), 1));
        Canvas.SetLeft(_coreInner, cx - 8);
        Canvas.SetTop(_coreInner, cy - 8);
        scene.Children.Add(_coreInner);

        // ── Core crosshair ──
        var crossH = new System.Windows.Shapes.Line
        {
            X1 = cx - 18, Y1 = cy, X2 = cx + 18, Y2 = cy,
            Stroke = new SolidColorBrush(Color.FromArgb(100, 255, 176, 148)),
            StrokeThickness = 0.75
        };
        var crossV = new System.Windows.Shapes.Line
        {
            X1 = cx, Y1 = cy - 18, X2 = cx, Y2 = cy + 18,
            Stroke = new SolidColorBrush(Color.FromArgb(100, 255, 176, 148)),
            StrokeThickness = 0.75
        };
        scene.Children.Add(crossH);
        scene.Children.Add(crossV);

        // ── Core entrance pulse ──
        var corePulse = new DoubleAnimation(0.92, 1, Sec(2.2))
        {
            AutoReverse = true,
            RepeatBehavior = RepeatBehavior.Forever,
            EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
        };
        ((ScaleTransform)_coreGlow.RenderTransform).BeginAnimation(ScaleTransform.ScaleXProperty, corePulse);
        ((ScaleTransform)_coreGlow.RenderTransform).BeginAnimation(ScaleTransform.ScaleYProperty, corePulse);

        // ── HUD corner brackets ──
        AddCornerBrackets(scene);

        // ── Scan sweep ──
        AddLocalScan(scene);

        Hero3DHost.Content = scene;
    }

    private static void AddStaticRing(Canvas parent, double cx, double cy, double radius, Color color, double thickness, double opacity)
    {
        var ring = new WpfEllipse
        {
            Width = radius * 2, Height = radius * 2,
            Stroke = new SolidColorBrush(color),
            StrokeThickness = thickness,
            Opacity = opacity
        };
        Canvas.SetLeft(ring, cx - radius);
        Canvas.SetTop(ring, cy - radius);
        parent.Children.Add(ring);
    }

    private static void AddTickRing(Canvas parent, double cx, double cy, double radius)
    {
        int ticks = 48;
        for (int i = 0; i < ticks; i++)
        {
            double angle = i * 360.0 / ticks;
            bool major = i % 4 == 0;
            double tickLength = major ? 8 : 4;
            double thickness = major ? 1.2 : 0.7;
            double opacity = major ? 0.7 : 0.3;

            double rad = angle * Math.PI / 180;
            double x1 = cx + (radius - tickLength) * Math.Cos(rad);
            double y1 = cy + (radius - tickLength) * Math.Sin(rad);
            double x2 = cx + radius * Math.Cos(rad);
            double y2 = cy + radius * Math.Sin(rad);

            var tick = new System.Windows.Shapes.Line
            {
                X1 = x1, Y1 = y1, X2 = x2, Y2 = y2,
                Stroke = new SolidColorBrush(Color.FromRgb(42, 92, 128)),
                StrokeThickness = thickness,
                Opacity = opacity
            };
            parent.Children.Add(tick);
        }
    }

    private static void AddArcRing(Canvas parent, double cx, double cy, double radius, int segments, double sweepDeg, double gapDeg)
    {
        double step = 360.0 / segments;
        for (int i = 0; i < segments; i++)
        {
            double startAngle = i * step;
            double endAngle = startAngle + sweepDeg;

            var arc = CreateArcSegment(cx, cy, radius, startAngle, endAngle);
            // Alternate warm/cool
            if (i % 2 == 0)
                arc.Stroke = new SolidColorBrush(Color.FromArgb(160, 240, 113, 79));
            else
                arc.Stroke = new SolidColorBrush(Color.FromArgb(140, 56, 168, 255));
            arc.StrokeThickness = 2;
            parent.Children.Add(arc);
        }
    }

    private static ShapePath CreateArcSegment(double cx, double cy, double radius, double startAngle, double endAngle)
    {
        double startRad = startAngle * Math.PI / 180;
        double endRad = endAngle * Math.PI / 180;
        var start = new Point(cx + radius * Math.Cos(startRad), cy + radius * Math.Sin(startRad));
        var end = new Point(cx + radius * Math.Cos(endRad), cy + radius * Math.Sin(endRad));

        var geometry = new StreamGeometry();
        using (var ctx = geometry.Open())
        {
            ctx.BeginFigure(start, false, false);
            ctx.ArcTo(end, new Size(radius, radius), 0,
                Math.Abs(endAngle - startAngle) > 180,
                SweepDirection.Clockwise, true, false);
        }

        return new ShapePath
        {
            Data = geometry,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round
        };
    }

    private static void AddOrbitingParticle(Canvas parent, double cx, double cy, double orbitRadius, double size, Color color, double speedDeg, double seconds, double startAngle = 0)
    {
        var particle = new WpfEllipse
        {
            Width = size, Height = size,
            Fill = new SolidColorBrush(color),
            Effect = new DropShadowEffect
            {
                Color = color,
                BlurRadius = 8,
                ShadowDepth = 0,
                Opacity = 0.7
            }
        };

        double startRad = startAngle * Math.PI / 180;
        Canvas.SetLeft(particle, cx + orbitRadius * Math.Cos(startRad) - size / 2);
        Canvas.SetTop(particle, cy + orbitRadius * Math.Sin(startRad) - size / 2);

        particle.RenderTransformOrigin = new Point(0.5, 0.5);
        particle.RenderTransform = new RotateTransform(startAngle, cx - Canvas.GetLeft(particle) - size / 2, cy - Canvas.GetTop(particle) - size / 2);

        // Rotate the particle around the center
        var rotate = new RotateTransform(startAngle, cx - Canvas.GetLeft(particle) - size / 2, cy - Canvas.GetTop(particle) - size / 2);
        particle.RenderTransform = rotate;
        rotate.BeginAnimation(RotateTransform.AngleProperty,
            new DoubleAnimation(startAngle, startAngle + speedDeg, Sec(seconds))
            { RepeatBehavior = RepeatBehavior.Forever });

        parent.Children.Add(particle);
    }

    private static void AddPulseRing(Canvas parent, double cx, double cy)
    {
        var pulse = new WpfEllipse
        {
            Width = 90, Height = 90,
            Stroke = new SolidColorBrush(Color.FromArgb(70, 240, 113, 79)),
            StrokeThickness = 1.5,
            Opacity = 0
        };
        Canvas.SetLeft(pulse, cx - 45);
        Canvas.SetTop(pulse, cy - 45);
        pulse.RenderTransformOrigin = new Point(0.5, 0.5);
        pulse.RenderTransform = new ScaleTransform();

        var fade = new DoubleAnimationUsingKeyFrames
        {
            RepeatBehavior = RepeatBehavior.Forever,
            Duration = Sec(3.2)
        };
        fade.KeyFrames.Add(new EasingDoubleKeyFrame(0, KeyTime.FromTimeSpan(TimeSpan.Zero)));
        fade.KeyFrames.Add(new EasingDoubleKeyFrame(0.7, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(200))));
        fade.KeyFrames.Add(new EasingDoubleKeyFrame(0, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(2800))));
        pulse.BeginAnimation(UIElement.OpacityProperty, fade);

        var expand = new DoubleAnimationUsingKeyFrames
        {
            RepeatBehavior = RepeatBehavior.Forever,
            Duration = Sec(3.2)
        };
        expand.KeyFrames.Add(new EasingDoubleKeyFrame(0.5, KeyTime.FromTimeSpan(TimeSpan.Zero)));
        expand.KeyFrames.Add(new EasingDoubleKeyFrame(2.4, KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(2800)), new CubicEase { EasingMode = EasingMode.EaseOut }));
        ((ScaleTransform)pulse.RenderTransform).BeginAnimation(ScaleTransform.ScaleXProperty, expand);
        ((ScaleTransform)pulse.RenderTransform).BeginAnimation(ScaleTransform.ScaleYProperty, expand);

        parent.Children.Add(pulse);
    }

    private static void AddCornerBrackets(Canvas scene)
    {
        var color = new SolidColorBrush(Color.FromRgb(44, 69, 92));
        double opacity = 0.6;
        double m = 16;
        double len = 14;

        // Top-left
        scene.Children.Add(MakeBracket(m, m, len, 0, color, opacity));
        scene.Children.Add(MakeBracket(m, m, 0, len, color, opacity));
        // Top-right
        scene.Children.Add(MakeBracket(430 - m, m, -len, 0, color, opacity));
        scene.Children.Add(MakeBracket(430 - m, m, 0, len, color, opacity));
        // Bottom-left
        scene.Children.Add(MakeBracket(m, 376 - m, len, 0, color, opacity));
        scene.Children.Add(MakeBracket(m, 376 - m, 0, -len, color, opacity));
        // Bottom-right
        scene.Children.Add(MakeBracket(430 - m, 376 - m, -len, 0, color, opacity));
        scene.Children.Add(MakeBracket(430 - m, 376 - m, 0, -len, color, opacity));
    }

    private static System.Windows.Shapes.Line MakeBracket(double x, double y, double dx, double dy, Brush stroke, double opacity)
    {
        return new System.Windows.Shapes.Line
        {
            X1 = x, Y1 = y,
            X2 = x + dx, Y2 = y + dy,
            Stroke = stroke,
            StrokeThickness = 1,
            Opacity = opacity
        };
    }

    private static void AddLocalScan(Canvas scene)
    {
        var scan = new System.Windows.Shapes.Rectangle
        {
            Width = 3, Height = 300,
            Fill = new LinearGradientBrush
            {
                StartPoint = new Point(0, 0), EndPoint = new Point(0, 1),
                GradientStops =
                {
                    new GradientStop(Color.FromArgb(0, 56, 168, 255), 0),
                    new GradientStop(Color.FromArgb(30, 56, 168, 255), 0.5),
                    new GradientStop(Color.FromArgb(0, 56, 168, 255), 1)
                }
            },
            Opacity = 0.5
        };
        Canvas.SetTop(scan, 38);
        scene.Children.Add(scan);

        scan.BeginAnimation(Canvas.LeftProperty,
            new DoubleAnimation(-10, 430, Sec(5))
            { RepeatBehavior = RepeatBehavior.Forever });
    }

    private static void BeginRotation(UIElement element, double from, double to, double seconds)
    {
        var rotate = new RotateTransform(0, 215, 188);
        element.RenderTransform = rotate;
        rotate.BeginAnimation(RotateTransform.AngleProperty,
            new DoubleAnimation(from, to, Sec(seconds))
            { RepeatBehavior = RepeatBehavior.Forever });
    }

    private void HeroVisual_MouseMove(object sender, MouseEventArgs e)
    {
        if (!MotionEnabled || _heroParallax is null) return;
        var point = e.GetPosition(HeroVisual);
        var nx = point.X / Math.Max(1, HeroVisual.ActualWidth) * 2 - 1;
        var ny = point.Y / Math.Max(1, HeroVisual.ActualHeight) * 2 - 1;
        _heroParallax.BeginAnimation(TranslateTransform.XProperty,
            new DoubleAnimation(Math.Clamp(nx, -1, 1) * 8, Ms(200))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
        _heroParallax.BeginAnimation(TranslateTransform.YProperty,
            new DoubleAnimation(Math.Clamp(ny, -1, 1) * 6, Ms(200))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
    }

    private void HeroVisual_MouseLeave(object sender, MouseEventArgs e)
    {
        if (!MotionEnabled || _heroParallax is null) return;
        _heroParallax.BeginAnimation(TranslateTransform.XProperty,
            new DoubleAnimation(0, Ms(300))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
        _heroParallax.BeginAnimation(TranslateTransform.YProperty,
            new DoubleAnimation(0, Ms(300))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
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
                            return new ReleaseInfo(NormalizeVerString(tag), url, name, sz, id, updAt, null, null, notes);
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
            long ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            string url = $"https://raw.githubusercontent.com/{repo}/main/updates/latest.json?t={ts}";
            using var resp = await _http.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            string json = await resp.Content.ReadAsStringAsync();
            var m = JsonSerializer.Deserialize<UpdateManifest>(json, JsonOpts);
            if (m == null || string.IsNullOrWhiteSpace(m.DownloadUrl)) return null;

            string ver = NormalizeVerString(string.IsNullOrWhiteSpace(m.Version) ? "1.0.0" : m.Version);
            string assetName = string.IsNullOrWhiteSpace(m.AssetName) ? $"RustCuiStudio-Portable-v{ver}.zip" : m.AssetName;
            return new ReleaseInfo(ver, m.DownloadUrl, assetName, m.Size, 0, m.UpdatedAt, m.AppSha256, m.ZipSha256, m.Notes ?? "");
        }
        catch
        {
            return null;
        }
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
            else if (fromManifest != null && CompareVersions(fromManifest.Version, candidate.Version) > 0)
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
                && CompareVersions(fromManifest.Version, candidate.Version) == 0
                && !string.IsNullOrWhiteSpace(fromManifest.Notes))
            {
                candidate = candidate with { Notes = fromManifest.Notes };
            }

            var installed = GetInstalledVersionInfo();
            string currentStr = NormalizeVerString(installed.Version);
            int verCmp = CompareVersions(candidate.Version, currentStr);

            bool hashChanged = verCmp == 0
                && !string.IsNullOrWhiteSpace(candidate.AppSha256)
                && !string.IsNullOrWhiteSpace(installed.AppSha256)
                && !string.Equals(candidate.AppSha256, installed.AppSha256, StringComparison.OrdinalIgnoreCase);

            bool assetRepublished = verCmp == 0
                && candidate.AssetId > 0
                && installed.ReleaseAssetId.HasValue
                && (installed.ReleaseAssetId.Value != candidate.AssetId
                    || !string.Equals(installed.AssetUpdatedAt, candidate.AssetUpdatedAt, StringComparison.Ordinal));

            bool needsUpdate = !hasApp || verCmp > 0 || hashChanged || assetRepublished;

            Log.Write($"Candidate v{candidate.Version} ({candidate.AssetName}, assetId={candidate.AssetId}), installed v{currentStr}, needsUpdate={needsUpdate}");
            TxtLatestBadge.Text = $"Последняя версия: v{candidate.Version}";
            var notesText = string.IsNullOrWhiteSpace(candidate.Notes)
                ? $"Релиз v{candidate.Version} ({candidate.AssetName})."
                : candidate.Notes;
            GlitchText(TxtReleaseNotes, notesText, 14);
            AnimateElementIn(TxtReleaseNotes, 4, 180);

            if (needsUpdate)
            {
                pendingUpdate = candidate;
                _latestRelease = pendingUpdate;
                BtnUpdate.Content = hasApp ? $"Обновить до v{candidate.Version}" : $"Скачать v{candidate.Version}";
                BtnUpdate.Visibility = Visibility.Visible;
                BtnUpdate.IsEnabled = true;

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
            ProgressBar.Value = 0;
            BtnUpdate.Visibility = Visibility.Collapsed;
            _latestRelease = null;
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
            SetBusy(false);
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
        bool success = false;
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
            else
            {
                Directory.CreateDirectory(_appDir);
            }

            Directory.Move(newDir, _appDir);
            success = true;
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
        finally
        {
            if (success)
            {
                try { if (Directory.Exists(backupDir)) Directory.Delete(backupDir, true); } catch { }
            }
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
        if (busy) StartInfection();
        else StopInfection();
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
        string Notes);
}
