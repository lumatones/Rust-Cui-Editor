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
    private const double HeroBaseTiltX = -10;
    private const double HeroBaseTiltY = 16;
    private AxisAngleRotation3D? _heroSpin;
    private AxisAngleRotation3D? _heroTiltX;
    private AxisAngleRotation3D? _heroTiltY;
    private AxisAngleRotation3D? _heroSway;
    private AxisAngleRotation3D? _heroRingSpinA;
    private AxisAngleRotation3D? _heroRingSpinB;
    private AxisAngleRotation3D? _heroShardSpin;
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
            Width = 384,
            Height = 344,
            ClipToBounds = true,
            IsHitTestVisible = false,
            Camera = new PerspectiveCamera
            {
                Position = new Point3D(0, 0.18, 4.5),
                LookDirection = new Vector3D(0, -0.04, -1),
                UpDirection = new Vector3D(0, 1, 0),
                FieldOfView = 39
            }
        };

        // Key / fill / rim lighting keeps every gem facet readable while the
        // rust and cyan rims echo the product palette.
        viewport.Children.Add(new ModelVisual3D { Content = new AmbientLight(Color.FromRgb(46, 57, 73)) });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(255, 241, 228), new Vector3D(-1.1, -1.3, -1.4))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(96, 190, 255), new Vector3D(1.2, 0.5, -0.9))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new DirectionalLight(Color.FromRgb(255, 138, 104), new Vector3D(0.4, 0.8, 1))
        });
        viewport.Children.Add(new ModelVisual3D
        {
            Content = new PointLight(Color.FromRgb(226, 95, 70), new Point3D(-2.4, 1.6, 2.2)) { Range = 14 }
        });

        _heroSpin = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 18);
        _heroTiltX = new AxisAngleRotation3D(new Vector3D(1, 0, 0), HeroBaseTiltX);
        _heroTiltY = new AxisAngleRotation3D(new Vector3D(0, 1, 0), HeroBaseTiltY);
        _heroSway = new AxisAngleRotation3D(new Vector3D(0, 0, 1), 0);
        _heroBob = new TranslateTransform3D(0, 0, 0);

        var transforms = new Transform3DGroup();
        transforms.Children.Add(new RotateTransform3D(_heroSway));
        transforms.Children.Add(new RotateTransform3D(_heroTiltX));
        transforms.Children.Add(new RotateTransform3D(_heroTiltY));
        transforms.Children.Add(new RotateTransform3D(_heroSpin));
        transforms.Children.Add(_heroBob);

        var material = CreateGemMaterial();
        var gemGroup = new Model3DGroup();
        gemGroup.Children.Add(new GeometryModel3D
        {
            Geometry = CreateGemGeometry(),
            Material = material,
            BackMaterial = material
        });

        var warmEdge = CreateEdgeMaterial(Color.FromRgb(255, 163, 122), 150);
        var coolEdge = CreateEdgeMaterial(Color.FromRgb(96, 214, 255), 170);
        foreach (var edge in CreateGemEdges())
        {
            var edgeMaterial = edge.IsWarm ? warmEdge : coolEdge;
            gemGroup.Children.Add(new GeometryModel3D
            {
                Geometry = CreateBeamGeometry(edge.A, edge.B, edge.Radius),
                Material = edgeMaterial,
                BackMaterial = edgeMaterial
            });
        }

        gemGroup.Transform = transforms;
        viewport.Children.Add(new ModelVisual3D { Content = gemGroup });

        // Gyroscope rings give the hero a sense of orbit and depth.
        var ringCool = CreateEdgeMaterial(Color.FromRgb(58, 168, 224), 82);
        var ringWarm = CreateEdgeMaterial(Color.FromRgb(214, 116, 84), 64);

        _heroRingSpinA = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 0);
        var ringA = new Transform3DGroup();
        ringA.Children.Add(new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(1, 0, 0), 74)));
        ringA.Children.Add(new RotateTransform3D(_heroRingSpinA));
        var ringGroupA = new Model3DGroup
        {
            Transform = ringA
        };
        ringGroupA.Children.Add(new GeometryModel3D
        {
            Geometry = CreateTorusGeometry(1.34, 0.005, 128, 8),
            Material = ringCool,
            BackMaterial = ringCool
        });
        viewport.Children.Add(new ModelVisual3D { Content = ringGroupA });

        _heroRingSpinB = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 0);
        var ringB = new Transform3DGroup();
        ringB.Children.Add(new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(0, 0, 1), -58)));
        ringB.Children.Add(new RotateTransform3D(new AxisAngleRotation3D(new Vector3D(1, 0, 0), 22)));
        ringB.Children.Add(new RotateTransform3D(_heroRingSpinB));
        var ringGroupB = new Model3DGroup
        {
            Transform = ringB
        };
        ringGroupB.Children.Add(new GeometryModel3D
        {
            Geometry = CreateTorusGeometry(1.58, 0.0045, 128, 8),
            Material = ringWarm,
            BackMaterial = ringWarm
        });
        viewport.Children.Add(new ModelVisual3D { Content = ringGroupB });

        // A handful of drifting shards add parallax around the crystal.
        _heroShardSpin = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 0);
        var shardGroup = new Model3DGroup
        {
            Transform = new RotateTransform3D(_heroShardSpin)
        };
        var shardCool = CreateEdgeMaterial(Color.FromRgb(72, 138, 176), 80);
        var shardWarm = CreateEdgeMaterial(Color.FromRgb(176, 100, 74), 68);
        for (int i = 0; i < 6; i++)
        {
            double angle = i * 2.399963229728653;
            double radius = 1.22 + 0.22 * Math.Sin(i * 1.7);
            double height = Math.Cos(i * 1.31) * 0.82;
            double size = 0.032 + 0.012 * (i % 3);
            var shardMaterial = i % 3 == 0 ? shardWarm : shardCool;
            var shard = new GeometryModel3D
            {
                Geometry = CreateShardGeometry(size),
                Material = shardMaterial,
                BackMaterial = shardMaterial,
                Transform = new TranslateTransform3D(
                    Math.Cos(angle) * radius,
                    height,
                    Math.Sin(angle) * radius)
            };
            shardGroup.Children.Add(shard);
        }
        viewport.Children.Add(new ModelVisual3D { Content = shardGroup });

        Hero3DHost.Content = viewport;

        if (!MotionEnabled) return;

        _heroSpin.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(18, 378, new Duration(TimeSpan.FromSeconds(20)))
            {
                RepeatBehavior = RepeatBehavior.Forever
            });
        _heroSway.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(-4, 4, new Duration(TimeSpan.FromSeconds(4.6)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            });
        _heroRingSpinA!.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(0, 360, new Duration(TimeSpan.FromSeconds(26)))
            {
                RepeatBehavior = RepeatBehavior.Forever
            });
        _heroRingSpinB!.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(0, -360, new Duration(TimeSpan.FromSeconds(34)))
            {
                RepeatBehavior = RepeatBehavior.Forever
            });
        _heroShardSpin!.BeginAnimation(AxisAngleRotation3D.AngleProperty,
            new DoubleAnimation(0, -360, new Duration(TimeSpan.FromSeconds(48)))
            {
                RepeatBehavior = RepeatBehavior.Forever
            });
        _heroBob.BeginAnimation(TranslateTransform3D.OffsetYProperty,
            new DoubleAnimation(-0.045, 0.045, new Duration(TimeSpan.FromSeconds(3.2)))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            });
    }

    private static MeshGeometry3D CreateGemGeometry()
    {
        const int sides = 10;
        const double tableY = 0.64;
        const double girdleY = 0.03;
        const double culetY = -1.04;
        const double tableRadius = 0.46;
        const double girdleRadius = 1.02;

        var table = new Point3D[sides];
        var girdle = new Point3D[sides];
        for (int i = 0; i < sides; i++)
        {
            double angle = (i + 0.5) * 2 * Math.PI / sides;
            double cos = Math.Cos(angle);
            double sin = Math.Sin(angle);
            table[i] = new Point3D(cos * tableRadius, tableY, sin * tableRadius);
            girdle[i] = new Point3D(cos * girdleRadius, girdleY, sin * girdleRadius);
        }

        var positions = new Point3DCollection();
        var normals = new Vector3DCollection();
        var indices = new Int32Collection();
        var interior = new Point3D(0, 0, 0);
        var tableCenter = new Point3D(0, tableY, 0);
        var culet = new Point3D(0, culetY, 0);

        for (int i = 0; i < sides; i++)
        {
            int next = (i + 1) % sides;

            // Flat table.
            AddFace(positions, normals, indices, tableCenter, table[i], table[next], interior);

            // Crown: two triangles per segment create crisp adjacent facets.
            AddFace(positions, normals, indices, table[i], girdle[i], girdle[next], interior);
            AddFace(positions, normals, indices, table[i], girdle[next], table[next], interior);

            // Pavilion.
            AddFace(positions, normals, indices, girdle[i], culet, girdle[next], interior);
        }

        return new MeshGeometry3D
        {
            Positions = positions,
            Normals = normals,
            TriangleIndices = indices
        };
    }

    private static void AddFace(
        Point3DCollection positions,
        Vector3DCollection normals,
        Int32Collection indices,
        Point3D a,
        Point3D b,
        Point3D c,
        Point3D interior)
    {
        var normal = Vector3D.CrossProduct(b - a, c - a);
        if (normal.LengthSquared < 1e-9) return;
        normal.Normalize();

        var centroid = new Point3D((a.X + b.X + c.X) / 3, (a.Y + b.Y + c.Y) / 3, (a.Z + b.Z + c.Z) / 3);
        if (Vector3D.DotProduct(normal, centroid - interior) < 0)
        {
            (b, c) = (c, b);
            normal = -normal;
        }

        positions.Add(a);
        positions.Add(b);
        positions.Add(c);
        normals.Add(normal);
        normals.Add(normal);
        normals.Add(normal);
        int start = indices.Count;
        indices.Add(start);
        indices.Add(start + 1);
        indices.Add(start + 2);
    }

    private static Material CreateGemMaterial()
    {
        var material = new MaterialGroup();
        material.Children.Add(new DiffuseMaterial(new SolidColorBrush(Color.FromRgb(78, 99, 126))));
        material.Children.Add(new SpecularMaterial(new SolidColorBrush(Color.FromRgb(226, 246, 255)), 160));
        material.Children.Add(new EmissiveMaterial(new SolidColorBrush(Color.FromArgb(26, 62, 150, 220))));
        return material;
    }

    private static Material CreateEdgeMaterial(Color color, byte emissiveAlpha)
    {
        var material = new MaterialGroup();
        material.Children.Add(new DiffuseMaterial(new SolidColorBrush(color)));
        material.Children.Add(new EmissiveMaterial(new SolidColorBrush(
            Color.FromArgb(emissiveAlpha, color.R, color.G, color.B))));
        return material;
    }

    private static IEnumerable<(Point3D A, Point3D B, bool IsWarm, double Radius)> CreateGemEdges()
    {
        const int sides = 10;
        const double tableY = 0.64;
        const double girdleY = 0.03;
        const double culetY = -1.04;
        const double tableRadius = 0.46;
        const double girdleRadius = 1.02;

        var table = new Point3D[sides];
        var girdle = new Point3D[sides];
        for (int i = 0; i < sides; i++)
        {
            double angle = (i + 0.5) * 2 * Math.PI / sides;
            table[i] = new Point3D(Math.Cos(angle) * tableRadius, tableY, Math.Sin(angle) * tableRadius);
            girdle[i] = new Point3D(Math.Cos(angle) * girdleRadius, girdleY, Math.Sin(angle) * girdleRadius);
        }

        var culet = new Point3D(0, culetY, 0);
        for (int i = 0; i < sides; i++)
        {
            int next = (i + 1) % sides;
            yield return (table[i], table[next], true, 0.0055);
            yield return (table[i], girdle[i], true, 0.0055);
            yield return (girdle[i], girdle[next], false, 0.0085);
            yield return (girdle[i], culet, false, 0.0065);
        }
    }

    private static MeshGeometry3D CreateTorusGeometry(
        double majorRadius,
        double tubeRadius,
        int majorSegments,
        int minorSegments)
    {
        var mesh = new MeshGeometry3D();
        for (int i = 0; i <= majorSegments; i++)
        {
            double u = i * 2 * Math.PI / majorSegments;
            double cosU = Math.Cos(u);
            double sinU = Math.Sin(u);
            for (int j = 0; j <= minorSegments; j++)
            {
                double v = j * 2 * Math.PI / minorSegments;
                double cosV = Math.Cos(v);
                double sinV = Math.Sin(v);
                double radius = majorRadius + tubeRadius * cosV;
                mesh.Positions.Add(new Point3D(radius * cosU, tubeRadius * sinV, radius * sinU));
                mesh.Normals.Add(new Vector3D(cosV * cosU, sinV, cosV * sinU));
            }
        }

        int stride = minorSegments + 1;
        for (int i = 0; i < majorSegments; i++)
        {
            for (int j = 0; j < minorSegments; j++)
            {
                int a = i * stride + j;
                int b = a + stride;
                mesh.TriangleIndices.Add(a);
                mesh.TriangleIndices.Add(b);
                mesh.TriangleIndices.Add(a + 1);
                mesh.TriangleIndices.Add(a + 1);
                mesh.TriangleIndices.Add(b);
                mesh.TriangleIndices.Add(b + 1);
            }
        }

        return mesh;
    }

    private static MeshGeometry3D CreateShardGeometry(double size)
    {
        Point3D[] points =
        {
            new(0, size, 0),
            new(size * 0.94, -size * 0.33, 0),
            new(-size * 0.47, -size * 0.33, size * 0.82),
            new(-size * 0.47, -size * 0.33, -size * 0.82)
        };
        int[][] faces =
        {
            new[] { 0, 1, 2 }, new[] { 0, 2, 3 }, new[] { 0, 3, 1 }, new[] { 1, 3, 2 }
        };

        var positions = new Point3DCollection();
        var normals = new Vector3DCollection();
        var indices = new Int32Collection();
        var interior = new Point3D(0, 0, 0);
        foreach (var face in faces)
            AddFace(positions, normals, indices, points[face[0]], points[face[1]], points[face[2]], interior);

        return new MeshGeometry3D
        {
            Positions = positions,
            Normals = normals,
            TriangleIndices = indices
        };
    }

    private static MeshGeometry3D CreateBeamGeometry(Point3D a, Point3D b, double radius)
    {
        var direction = b - a;
        direction.Normalize();
        var reference = Math.Abs(Vector3D.DotProduct(direction, new Vector3D(0, 1, 0))) > 0.92
            ? new Vector3D(1, 0, 0)
            : new Vector3D(0, 1, 0);
        var right = Vector3D.CrossProduct(direction, reference);
        right.Normalize();
        right *= radius;
        var up = Vector3D.CrossProduct(right, direction);
        up.Normalize();
        up *= radius;

        Point3D[] corners =
        {
            a + right + up, a - right + up, a - right - up, a + right - up,
            b + right + up, b - right + up, b - right - up, b + right - up
        };
        int[] triangles =
        {
            0, 1, 2, 0, 2, 3,   // start cap
            4, 6, 5, 4, 7, 6,   // end cap
            0, 4, 5, 0, 5, 1,   // side
            1, 5, 6, 1, 6, 2,
            2, 6, 7, 2, 7, 3,
            3, 7, 4, 3, 4, 0
        };

        var mesh = new MeshGeometry3D();
        foreach (var point in corners) mesh.Positions.Add(point);
        foreach (var index in triangles) mesh.TriangleIndices.Add(index);
        return mesh;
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
