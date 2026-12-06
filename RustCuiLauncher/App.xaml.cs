using System.Windows;

namespace RustCuiLauncher;

public partial class App : Application
{
    public static string? OverrideBaseDir { get; private set; }

    protected override void OnStartup(StartupEventArgs e)
    {
        for (int i = 0; i < e.Args.Length - 1; i++)
        {
            if (string.Equals(e.Args[i], "--base-dir", StringComparison.OrdinalIgnoreCase))
            {
                OverrideBaseDir = e.Args[i + 1];
                break;
            }
        }

        if (e.Args.Any(a => string.Equals(a, "--self-test", StringComparison.OrdinalIgnoreCase)))
        {
            Shutdown(0);
            return;
        }

        ToastService.Initialize();
        base.OnStartup(e);
    }
}
