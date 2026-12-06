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
using System.Windows.Media.Media3D;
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
    private AxisAngleRotation3D? _heroSpin;
    private AxisAngleRotation3D? _heroTiltX;
    private AxisAngleRotation3D? _heroTiltY;
    private AxisAngleRotation3D? _heroSway;
    private TranslateTransform3D? _heroBob;
    private PointLight? _beaconLight;
    private Canvas? _infectionLayer;
    private readonly List<UIElement> _infectionArt = new();
    private readonly Random _rng = new(0x5EED);
    private bool _infectionActive;
    private WpfEllipse? _infectionFront;
    private DispatcherTimer? _infectionTimer;
    private CancellationTokenSource? _glitchCts;
    private PointLight? _infectionLight;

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
        InitializeHero3D();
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

        if (_infectionLight is not null)
            _infectionLight.BeginAnimation(PointLight.ColorProperty,
                new ColorAnimation(Color.FromRgb(122, 232, 42), Ms(650)));

        if (_beaconLight is not null)
            _beaconLight.BeginAnimation(PointLight.ColorProperty,
                new ColorAnimation(Color.FromRgb(155, 255, 61), Ms(650)));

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

        if (_infectionLight is not null)
            _infectionLight.BeginAnimation(PointLight.ColorProperty,
                new ColorAnimation(Color.FromRgb(0, 0, 0), Ms(700)));

        if (_beaconLight is not null)
            _beaconLight.BeginAnimation(PointLight.ColorProperty,
                new ColorAnimation(Color.FromRgb(56, 216, 255), Ms(700)));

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

    private void InitializeHero3D()
    {
        if (Hero3DHost == null) return;

        var viewport = new Viewport3D
        {
            Width = 430,
            Height = 366,
            ClipToBounds = true,
            IsHitTestVisible = false,
            Camera = new PerspectiveCamera
            {
                Position = new Point3D(0, 1.25, 5.2),
                LookDirection = new Vector3D(0, -0.22, -1),
                UpDirection = new Vector3D(0, 1, 0),
                FieldOfView = 38
            }
        };

        // Moody studio lighting with a cold beacon and warm forge rim.
        viewport.Children.Add(new ModelVisual3D { Content = new AmbientLight(Color.FromRgb(28, 30, 32)) });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(255, 226, 196), new Vector3D(-0.7, -1.15, -1.05))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(74, 122, 138), new Vector3D(1.1, 0.25, -0.8))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(200, 96, 48), new Vector3D(0.15, 0.9, 0.7))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(160, 112, 80), new Point3D(-1.9, 1.8, 2.4)) { Range = 9 }
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(74, 112, 136), new Point3D(2.0, 0.6, 2.6)) { Range = 8 }
        });
        _beaconLight = new PointLight(Color.FromRgb(56, 216, 255), new Point3D(0, 1.05, 0.1)) { Range = 3.2 };
        viewport.Children.Add(new ModelVisual3D { Content = _beaconLight });
        _infectionLight = new PointLight(Color.FromRgb(0, 0, 0), new Point3D(0, 0.35, 1.7)) { Range = 7 };
        viewport.Children.Add(new ModelVisual3D { Content = _infectionLight });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(60, 96, 120), new Point3D(0, 0.6, -2.4)) { Range = 8 }
        });

        _heroSpin = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 0);
        _heroTiltX = new AxisAngleRotation3D(new Vector3D(1, 0, 0), HeroBaseTiltX);
        _heroTiltY = new AxisAngleRotation3D(new Vector3D(0, 1, 0), HeroBaseTiltY);
        _heroSway = new AxisAngleRotation3D(new Vector3D(0, 0, 1), 0);
        _heroBob = new TranslateTransform3D();

        var transforms = new Transform3DGroup();
        transforms.Children.Add(new ScaleTransform3D(1.04, 1.04, 1.04));
        transforms.Children.Add(new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), 6)));
        transforms.Children.Add(new RotateTransform3D(_heroSway));
        transforms.Children.Add(new RotateTransform3D(_heroTiltX));
        transforms.Children.Add(new RotateTransform3D(_heroTiltY));
        transforms.Children.Add(new RotateTransform3D(_heroSpin));
        transforms.Children.Add(_heroBob);
        transforms.Children.Add(new TranslateTransform3D(0, 0.04, 0));

        var heroModel = CreateSupplyCrate();
        heroModel.Transform = transforms;
        viewport.Children.Add(new ModelVisual3D { Content = heroModel });

        Hero3DHost.Content = viewport;

        if (!MotionEnabled) return;

        _heroSpin.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(0, 360, new Duration(TimeSpan.FromSeconds(28)))
            {
                RepeatBehavior = RepeatBehavior.Forever
            });
        _heroSway.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(-3.5, 3.5, new Duration(TimeSpan.FromSeconds(5.2)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            });
        _heroBob.BeginAnimation(TranslateTransform3D.OffsetYProperty,
            new DoubleAnimation(-0.05, 0.05, new Duration(TimeSpan.FromSeconds(3.4)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            });

        if (_beaconLight != null)
        {
            var pulse = new ColorAnimation(
                Color.FromRgb(56, 216, 255),
                Color.FromRgb(170, 245, 255),
                new Duration(TimeSpan.FromSeconds(2.6)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            _beaconLight.BeginAnimation(PointLight.ColorProperty, pulse);
        }
    }

    private static Model3DGroup CreateSupplyCrate()
    {
        var group = new Model3DGroup();

        var green = CreatePbrMaterial(0x2E4A40, 0x7AA89A, 40, 0x04100C08);
        var greenLight = CreatePbrMaterial(0x35564A, 0x90C0B0, 45, 0x04100C08);
        var greenDark = CreatePbrMaterial(0x243C34, 0x6A9888, 30, 0x00000000);
        var metal = CreatePbrMaterial(0x1E2226, 0xA0B0C0, 60, 0x04080C10);
        var steel = CreatePbrMaterial(0x3A3E42, 0xD0D8E0, 80, 0x04080C10);
        var rust = CreatePbrMaterial(0x5A3222, 0xA06A4A, 20, 0x00000000);
        var stencil = CreatePbrMaterial(0xD8D0B8, 0xFFFFFF, 12, 0x0AFFFFFF);
        var hazard = CreatePbrMaterial(0xC8A030, 0xFFE080, 20, 0x08FFD060);
        var black = CreatePbrMaterial(0x121212, 0x404040, 6, 0x00000000);

        var beaconGlass = new MaterialGroup();
        beaconGlass.Children.Add(new DiffuseMaterial(new SolidColorBrush(Color.FromRgb(0x1A, 0x4A, 0x55))));
        beaconGlass.Children.Add(new SpecularMaterial(new SolidColorBrush(Color.FromRgb(0xE0, 0xFB, 0xFF)), 120));
        beaconGlass.Children.Add(new EmissiveMaterial(new SolidColorBrush(Color.FromArgb(0xAA, 0x38, 0xD8, 0xFF))));

        var glow = new MaterialGroup();
        glow.Children.Add(new DiffuseMaterial(Brushes.Black));
        glow.Children.Add(new EmissiveMaterial(new SolidColorBrush(Color.FromRgb(0x38, 0xD8, 0xFF))));

        // Core body, lid seam, overhanging lid and raised lid plateau.
        AddBox(group, new Point3D(0, 0, 0), 1.8, 1.15, 1.3, green);
        AddBox(group, new Point3D(0, -0.6, 0), 1.86, 0.06, 1.36, metal);
        AddBox(group, new Point3D(0, 0.565, 0), 1.84, 0.03, 1.34, black);
        AddBox(group, new Point3D(0, 0.63, 0), 1.9, 0.12, 1.4, greenLight);
        AddBox(group, new Point3D(0, 0.715, 0), 1.5, 0.06, 1.0, greenDark);

        // Recessed panel frames and raised plates.
        AddBox(group, new Point3D(0, 0, 0.655), 1.62, 0.92, 0.03, metal);
        AddBox(group, new Point3D(0, 0, 0.672), 1.5, 0.8, 0.035, greenLight);
        AddBox(group, new Point3D(0, 0, -0.655), 1.62, 0.92, 0.03, metal);
        AddBox(group, new Point3D(0, 0, -0.672), 1.5, 0.8, 0.035, greenLight);
        foreach (double side in new[] { -1.0, 1.0 })
        {
            AddBox(group, new Point3D(side * 0.895, 0, 0), 0.03, 0.92, 1.22, metal);
            AddBox(group, new Point3D(side * 0.915, 0, 0), 0.035, 0.8, 1.1, greenDark);
        }

        // Corner posts and reinforced caps.
        foreach (double x in new[] { -0.87, 0.87 })
        foreach (double z in new[] { -0.65, 0.65 })
        {
            AddBox(group, new Point3D(x, 0, z), 0.12, 1.28, 0.12, metal);
            AddBox(group, new Point3D(x, 0.57, z), 0.16, 0.08, 0.16, steel);
            AddBox(group, new Point3D(x, -0.57, z), 0.16, 0.08, 0.16, rust);
        }

        // Top and bottom edge trim.
        foreach (double y in new[] { -0.57, 0.57 })
        {
            AddBox(group, new Point3D(0, y, 0.67), 1.9, 0.05, 0.06, metal);
            AddBox(group, new Point3D(0, y, -0.67), 1.9, 0.05, 0.06, metal);
            AddBox(group, new Point3D(0.9, y, 0), 0.06, 0.05, 1.4, metal);
            AddBox(group, new Point3D(-0.9, y, 0), 0.06, 0.05, 1.4, metal);
        }

        // Caution band on the lower front.
        AddBox(group, new Point3D(0, -0.33, 0.7), 1.4, 0.14, 0.02, black);
        var stripeRotation = new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), 35));
        for (int i = 0; i < 6; i++)
        {
            AddBox(group,
                new Point3D(-0.55 + i * 0.22, -0.33, 0.715),
                0.07, 0.15, 0.012,
                hazard,
                stripeRotation);
        }

        // Stencilled R and serial marks on the front.
        AddBox(group, new Point3D(-0.45, 0.18, 0.695), 0.075, 0.38, 0.012, stencil);
        AddBox(group, new Point3D(-0.28, 0.35, 0.695), 0.3, 0.075, 0.012, stencil);
        AddBox(group, new Point3D(-0.13, 0.27, 0.695), 0.075, 0.16, 0.012, stencil);
        AddBox(group, new Point3D(-0.30, 0.18, 0.695), 0.24, 0.06, 0.012, stencil);
        var rLeg = new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), -38));
        AddBox(group, new Point3D(-0.28, 0.06, 0.695), 0.075, 0.3, 0.012, stencil, rLeg);
        AddBox(group, new Point3D(0.35, 0.18, 0.695), 0.05, 0.12, 0.012, stencil);
        AddBox(group, new Point3D(0.44, 0.18, 0.695), 0.05, 0.12, 0.012, stencil);
        AddBox(group, new Point3D(0.53, 0.18, 0.695), 0.05, 0.12, 0.012, stencil);

        // Lid latches, central lock and cyan status light.
        foreach (double x in new[] { -0.6, 0.6 })
        {
            AddBox(group, new Point3D(x, 0.47, 0.72), 0.18, 0.3, 0.06, steel);
            AddBox(group, new Point3D(x, 0.36, 0.74), 0.12, 0.12, 0.08, metal);
            AddBox(group, new Point3D(x, 0.55, 0.75), 0.05, 0.05, 0.02, steel);
        }
        AddBox(group, new Point3D(0, 0.45, 0.72), 0.3, 0.24, 0.08, metal);
        AddBox(group, new Point3D(0, 0.45, 0.77), 0.06, 0.06, 0.02, glow);
        AddBox(group, new Point3D(0, 0.35, 0.75), 0.12, 0.04, 0.06, steel);

        // Hinges on the back lid seam.
        foreach (double x in new[] { -0.6, 0.0, 0.6 })
            AddBox(group, new Point3D(x, 0.6, -0.72), 0.2, 0.1, 0.06, steel);

        // Recessed side handles.
        foreach (double side in new[] { -1.0, 1.0 })
        {
            AddBox(group, new Point3D(side * 0.93, 0.1, 0), 0.02, 0.3, 0.5, black);
            AddBox(group, new Point3D(side * 0.97, 0.1, 0.18), 0.1, 0.06, 0.06, steel);
            AddBox(group, new Point3D(side * 0.97, 0.1, -0.18), 0.1, 0.06, 0.06, steel);
            AddBox(group, new Point3D(side * 1.0, 0.1, 0), 0.06, 0.06, 0.42, steel);
        }

        // Side vents.
        foreach (double side in new[] { -1.0, 1.0 })
        {
            for (int i = 0; i < 3; i++)
            {
                AddBox(group, new Point3D(side * 0.94, -0.18 + i * 0.09, 0.3), 0.015, 0.035, 0.28, black);
                AddBox(group, new Point3D(side * 0.94, -0.18 + i * 0.09, -0.3), 0.015, 0.035, 0.28, black);
            }
        }

        // Rivets on the front and side panels.
        foreach (double x in new[] { -0.62, -0.3, 0.3, 0.62 })
        foreach (double y in new[] { -0.28, 0.28 })
            AddBox(group, new Point3D(x, y, 0.692), 0.05, 0.05, 0.02, steel);
        foreach (double side in new[] { -1.0, 1.0 })
        foreach (double z in new[] { -0.4, 0.4 })
        foreach (double y in new[] { -0.28, 0.28 })
            AddBox(group, new Point3D(side * 0.938, y, z), 0.02, 0.05, 0.05, steel);

        // A little battlefield wear.
        AddBox(group, new Point3D(-0.62, -0.55, 0.72), 0.3, 0.06, 0.02, rust);
        AddBox(group, new Point3D(0.55, 0.58, 0.72), 0.2, 0.04, 0.02, rust);
        AddBox(group, new Point3D(0.94, -0.2, 0.3), 0.02, 0.25, 0.2, rust);

        // Beacon base, glowing ring, glass and cage.
        AddCylinder(group, new Point3D(0, 0.76, 0), 0.17, 0.08, 16, metal);
        AddCylinder(group, new Point3D(0, 0.81, 0), 0.16, 0.02, 16, glow);
        AddCylinder(group, new Point3D(0, 0.9, 0), 0.11, 0.18, 16, beaconGlass);
        AddCylinder(group, new Point3D(0, 1.0, 0), 0.13, 0.04, 16, steel);
        foreach (double x in new[] { -0.14, 0.14 })
            AddBox(group, new Point3D(x, 0.9, 0), 0.02, 0.22, 0.02, metal);
        foreach (double z in new[] { -0.14, 0.14 })
            AddBox(group, new Point3D(0, 0.9, z), 0.02, 0.22, 0.02, metal);

        // Stencilled R on the lid, visible from the elevated camera.
        AddBox(group, new Point3D(-0.42, 0.756, -0.05), 0.06, 0.01, 0.28, stencil);
        AddBox(group, new Point3D(-0.32, 0.756, -0.16), 0.24, 0.01, 0.06, stencil);
        AddBox(group, new Point3D(-0.22, 0.756, -0.10), 0.06, 0.01, 0.14, stencil);
        AddBox(group, new Point3D(-0.34, 0.756, -0.05), 0.18, 0.01, 0.05, stencil);
        var lidLeg = new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 1, 0), -38));
        AddBox(group, new Point3D(-0.31, 0.756, 0.05), 0.06, 0.01, 0.24, stencil, lidLeg);

        return group;
    }

    private static void AddCylinder(
        Model3DGroup group,
        Point3D center,
        double radius,
        double height,
        int segments,
        Material material,
        Transform3D? rotation = null)
    {
        var model = new GeometryModel3D
        {
            Geometry = CreateCylinderMesh(radius, height, segments),
            Material = material,
            BackMaterial = material
        };
        var transform = new Transform3DGroup();
        if (rotation != null) transform.Children.Add(rotation);
        transform.Children.Add(new TranslateTransform3D(center.X, center.Y, center.Z));
        model.Transform = transform;
        group.Children.Add(model);
    }

    private static MeshGeometry3D CreateCylinderMesh(double radius, double height, int segments)
    {
        double h = height / 2;
        var positions = new Point3DCollection();
        var normals = new Vector3DCollection();
        var indices = new Int32Collection();
        var tex = new PointCollection();

        for (int i = 0; i <= segments; i++)
        {
            double angle = 2 * Math.PI * i / segments;
            double cos = Math.Cos(angle);
            double sin = Math.Sin(angle);
            positions.Add(new Point3D(cos * radius, -h, sin * radius));
            positions.Add(new Point3D(cos * radius, h, sin * radius));
            normals.Add(new Vector3D(cos, 0, sin));
            normals.Add(new Vector3D(cos, 0, sin));
            tex.Add(new Point((double)i / segments, 0));
            tex.Add(new Point((double)i / segments, 1));
        }

        for (int i = 0; i < segments; i++)
        {
            int a = i * 2;
            int b = a + 1;
            int c = a + 2;
            int d = a + 3;
            indices.Add(a);
            indices.Add(b);
            indices.Add(d);
            indices.Add(a);
            indices.Add(d);
            indices.Add(c);
        }

        int bottomCenter = positions.Count;
        positions.Add(new Point3D(0, -h, 0));
        normals.Add(new Vector3D(0, -1, 0));
        tex.Add(new Point(0.5, 0.5));
        int bottomStart = positions.Count;
        for (int i = 0; i <= segments; i++)
        {
            double angle = 2 * Math.PI * i / segments;
            positions.Add(new Point3D(Math.Cos(angle) * radius, -h, Math.Sin(angle) * radius));
            normals.Add(new Vector3D(0, -1, 0));
            tex.Add(new Point(0.5 + 0.45 * Math.Cos(angle), 0.5 + 0.45 * Math.Sin(angle)));
        }

        int topCenter = positions.Count;
        positions.Add(new Point3D(0, h, 0));
        normals.Add(new Vector3D(0, 1, 0));
        tex.Add(new Point(0.5, 0.5));
        int topStart = positions.Count;
        for (int i = 0; i <= segments; i++)
        {
            double angle = 2 * Math.PI * i / segments;
            positions.Add(new Point3D(Math.Cos(angle) * radius, h, Math.Sin(angle) * radius));
            normals.Add(new Vector3D(0, 1, 0));
            tex.Add(new Point(0.5 + 0.45 * Math.Cos(angle), 0.5 + 0.45 * Math.Sin(angle)));
        }

        for (int i = 0; i < segments; i++)
        {
            indices.Add(bottomCenter);
            indices.Add(bottomStart + i);
            indices.Add(bottomStart + i + 1);

            indices.Add(topCenter);
            indices.Add(topStart + i + 1);
            indices.Add(topStart + i);
        }

        return new MeshGeometry3D
        {
            Positions = positions,
            Normals = normals,
            TextureCoordinates = tex,
            TriangleIndices = indices
        };
    }

    private static Material CreatePbrMaterial(int diffuse, int specular, double power, int emissive)
    {
        var material = new MaterialGroup();
        material.Children.Add(new DiffuseMaterial(new SolidColorBrush(Rgb(diffuse))));
        if ((specular & 0xFFFFFF) != 0)
            material.Children.Add(new SpecularMaterial(new SolidColorBrush(Rgb(specular)), power));
        if ((emissive & 0xFFFFFF) != 0)
            material.Children.Add(new EmissiveMaterial(new SolidColorBrush(Argb(emissive))));
        return material;
    }

    private static Color Rgb(int rgb)
    {
        return Color.FromRgb((byte)((rgb >> 16) & 0xFF), (byte)((rgb >> 8) & 0xFF), (byte)(rgb & 0xFF));
    }

    private static Color Argb(int argb)
    {
        return Color.FromArgb(
            (byte)((argb >> 24) & 0xFF),
            (byte)((argb >> 16) & 0xFF),
            (byte)((argb >> 8) & 0xFF),
            (byte)(argb & 0xFF));
    }

    private static void AddBox(
        Model3DGroup group,
        Point3D center,
        double width,
        double height,
        double depth,
        Material material,
        Transform3D? rotation = null)
    {
        var model = new GeometryModel3D
        {
            Geometry = CreateBoxMesh(width, height, depth),
            Material = material,
            BackMaterial = material
        };
        var transform = new Transform3DGroup();
        if (rotation != null) transform.Children.Add(rotation);
        transform.Children.Add(new TranslateTransform3D(center.X, center.Y, center.Z));
        model.Transform = transform;
        group.Children.Add(model);
    }

    private static MeshGeometry3D CreateBoxMesh(double width, double height, double depth)
    {
        double x = width / 2;
        double y = height / 2;
        double z = depth / 2;

        Point3D[] p =
        {
            new(-x, -y, -z), new(x, -y, -z), new(x, y, -z), new(-x, y, -z),
            new(-x, -y, z), new(x, -y, z), new(x, y, z), new(-x, y, z)
        };

        var positions = new Point3DCollection();
        var normals = new Vector3DCollection();
        var indices = new Int32Collection();

        AddQuad(positions, normals, indices, p[0], p[3], p[2], p[1], new Vector3D(0, 0, -1));
        AddQuad(positions, normals, indices, p[4], p[5], p[6], p[7], new Vector3D(0, 0, 1));
        AddQuad(positions, normals, indices, p[0], p[4], p[7], p[3], new Vector3D(-1, 0, 0));
        AddQuad(positions, normals, indices, p[1], p[2], p[6], p[5], new Vector3D(1, 0, 0));
        AddQuad(positions, normals, indices, p[0], p[1], p[5], p[4], new Vector3D(0, -1, 0));
        AddQuad(positions, normals, indices, p[3], p[7], p[6], p[2], new Vector3D(0, 1, 0));

        return new MeshGeometry3D
        {
            Positions = positions,
            Normals = normals,
            TriangleIndices = indices
        };
    }

    private static void AddQuad(
        Point3DCollection positions,
        Vector3DCollection normals,
        Int32Collection indices,
        Point3D a,
        Point3D b,
        Point3D c,
        Point3D d,
        Vector3D normal)
    {
        int start = positions.Count;
        positions.Add(a);
        positions.Add(b);
        positions.Add(c);
        positions.Add(d);
        for (int i = 0; i < 4; i++) normals.Add(normal);
        indices.Add(start);
        indices.Add(start + 1);
        indices.Add(start + 2);
        indices.Add(start);
        indices.Add(start + 2);
        indices.Add(start + 3);
    }

    private void HeroVisual_MouseMove(object sender, MouseEventArgs e)
    {
        if (!MotionEnabled || _heroTiltX == null || _heroTiltY == null) return;
        var point = e.GetPosition(HeroVisual);
        var nx = Math.Clamp(point.X / Math.Max(1, HeroVisual.ActualWidth) * 2 - 1, -1, 1);
        var ny = Math.Clamp(point.Y / Math.Max(1, HeroVisual.ActualHeight) * 2 - 1, -1, 1);
        _heroTiltY.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(HeroBaseTiltY + nx * 14, new Duration(TimeSpan.FromMilliseconds(180)))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            });
        _heroTiltX.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(HeroBaseTiltX - ny * 10, new Duration(TimeSpan.FromMilliseconds(180)))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            });
    }

    private void HeroVisual_MouseLeave(object sender, MouseEventArgs e)
    {
        if (!MotionEnabled) return;
        _heroTiltX?.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(HeroBaseTiltX, new Duration(TimeSpan.FromMilliseconds(260)))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            });
        _heroTiltY?.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(HeroBaseTiltY, new Duration(TimeSpan.FromMilliseconds(260)))
            {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
            });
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