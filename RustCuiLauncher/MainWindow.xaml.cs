using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Media3D;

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

    private static void AnimateElementIn(FrameworkElement element, double offsetY = 8, int durationMs = 180)
    {
        if (!MotionEnabled) return;
        if (element.RenderTransform is not TranslateTransform)
            element.RenderTransform = new TranslateTransform();
        var transform = (TranslateTransform)element.RenderTransform;
        element.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, durationMs));
        transform.BeginAnimation(TranslateTransform.YProperty, Motion(offsetY, 0, durationMs));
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
                Position = new Point3D(0, 0.9, 5.15),
                LookDirection = new Vector3D(0, -0.17, -1),
                UpDirection = new Vector3D(0, 1, 0),
                FieldOfView = 38
            }
        };

        // Moody studio lighting: warm key, dim cool fill, forge rim.
        viewport.Children.Add(new ModelVisual3D { Content = new AmbientLight(Color.FromRgb(24, 20, 20)) });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(216, 184, 160), new Vector3D(-0.65, -1.15, -1.05))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(42, 58, 72), new Vector3D(1.1, 0.25, -0.8))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(200, 90, 48), new Vector3D(0.15, 0.9, 0.7))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(150, 100, 72), new Point3D(-1.9, 1.8, 2.4)) { Range = 8 }
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(52, 78, 96), new Point3D(2.0, 0.6, 2.6)) { Range = 7 }
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(56, 216, 255), new Point3D(0.8, -0.05, 1.5)) { Range = 2.2 }
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(60, 96, 120), new Point3D(0, 0.6, -2.4)) { Range = 8 }
        });

        _heroSpin = new AxisAngleRotation3D(new Vector3D(0, 1, 0), -35);
        _heroTiltX = new AxisAngleRotation3D(new Vector3D(1, 0, 0), HeroBaseTiltX);
        _heroTiltY = new AxisAngleRotation3D(new Vector3D(0, 1, 0), HeroBaseTiltY);
        _heroSway = new AxisAngleRotation3D(new Vector3D(0, 0, 1), 0);
        _heroBob = new TranslateTransform3D();

        var transforms = new Transform3DGroup();
        transforms.Children.Add(new ScaleTransform3D(1.1, 1.1, 1.1));
        transforms.Children.Add(new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), 16)));
        transforms.Children.Add(new RotateTransform3D(_heroSway));
        transforms.Children.Add(new RotateTransform3D(_heroTiltX));
        transforms.Children.Add(new RotateTransform3D(_heroTiltY));
        transforms.Children.Add(new RotateTransform3D(_heroSpin));
        transforms.Children.Add(_heroBob);
        transforms.Children.Add(new TranslateTransform3D(0, 0.08, 0));

        var heroModel = CreateRustHammer();
        heroModel.Transform = transforms;
        viewport.Children.Add(new ModelVisual3D { Content = heroModel });

        Hero3DHost.Content = viewport;

        if (!MotionEnabled) return;

        _heroSpin.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(-35, 325, new Duration(TimeSpan.FromSeconds(26)))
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
    }

    private static Model3DGroup CreateRustHammer()
    {
        var group = new Model3DGroup();

        var leather = CreatePbrMaterial(0x1A100A, 0x3A2A1E, 6, 0x00000000);
        var steel = CreatePbrMaterial(0x3A3430, 0xD8C8B8, 70, 0x06080608);
        var rust = CreatePbrMaterial(0x5A3222, 0xA06A4A, 20, 0x00000000);
        var stencil = CreatePbrMaterial(0xC8B89A, 0xFFFFFF, 16, 0x0AFFFFFF);

        var handleBrush = new LinearGradientBrush
        {
            StartPoint = new Point(0, 0),
            EndPoint = new Point(1, 0)
        };
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x2A, 0x1A, 0x0E), 0));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x4A, 0x32, 0x20), 0.14));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x2E, 0x1E, 0x12), 0.28));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x5A, 0x3E, 0x28), 0.44));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x2A, 0x1A, 0x0E), 0.6));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x4A, 0x32, 0x20), 0.76));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x2E, 0x1E, 0x12), 0.9));
        handleBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0x2A, 0x1A, 0x0E), 1));
        var handleMaterial = new MaterialGroup();
        handleMaterial.Children.Add(new DiffuseMaterial(handleBrush));
        handleMaterial.Children.Add(new SpecularMaterial(new SolidColorBrush(Color.FromRgb(0x8A, 0x6A, 0x4A)), 12));

        // Wooden handle with a leather grip and steel end cap.
        AddCylinder(group, new Point3D(0, -0.4, 0), 0.075, 1.9, 16, handleMaterial);
        AddCylinder(group, new Point3D(0, -1.0, 0), 0.09, 0.6, 16, leather);
        AddCylinder(group, new Point3D(0, -1.36, 0), 0.1, 0.06, 16, steel);
        AddCylinder(group, new Point3D(0, -1.15, 0), 0.096, 0.025, 16, steel);
        AddCylinder(group, new Point3D(0, -1.0, 0), 0.096, 0.025, 16, steel);
        AddCylinder(group, new Point3D(0, -0.85, 0), 0.096, 0.025, 16, steel);

        // Collar and octagonal forged head.
        AddCylinder(group, new Point3D(0, 0.56, 0), 0.135, 0.18, 16, steel);
        var headRotation = new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), 90));
        AddCylinder(group, new Point3D(0, 0.78, 0), 0.18, 0.95, 8, steel, headRotation);
        AddCylinder(group, new Point3D(0.51, 0.78, 0), 0.2, 0.08, 8, steel, headRotation);
        AddCylinder(group, new Point3D(-0.51, 0.78, 0), 0.2, 0.08, 8, rust, headRotation);
        AddCylinder(group, new Point3D(0, 0.78, 0), 0.19, 0.22, 8, rust, headRotation);

        // Stencilled R on the head side.
        AddBox(group, new Point3D(-0.08, 0.78, 0.132), 0.028, 0.18, 0.012, stencil);
        AddBox(group, new Point3D(-0.04, 0.86, 0.132), 0.1, 0.025, 0.012, stencil);
        AddBox(group, new Point3D(0.005, 0.82, 0.132), 0.025, 0.08, 0.012, stencil);
        AddBox(group, new Point3D(-0.04, 0.78, 0.132), 0.09, 0.022, 0.012, stencil);
        var legRotation = new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), -38));
        AddBox(group, new Point3D(-0.02, 0.74, 0.132), 0.025, 0.13, 0.012, stencil, legRotation);

        // Rivets on the striking faces.
        AddBox(group, new Point3D(0.55, 0.78, 0.14), 0.05, 0.05, 0.02, rust);
        AddBox(group, new Point3D(-0.55, 0.78, 0.14), 0.05, 0.05, 0.02, rust);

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
            TxtReleaseNotes.Text = string.IsNullOrWhiteSpace(candidate.Notes)
                ? $"Релиз v{candidate.Version} ({candidate.AssetName})."
                : candidate.Notes;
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