using System.Windows;

namespace RustCuiLauncher;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        if (e.Args.Contains("--self-test"))
        {
            Shutdown(0);
            return;
        }

        base.OnStartup(e);
    }
}
