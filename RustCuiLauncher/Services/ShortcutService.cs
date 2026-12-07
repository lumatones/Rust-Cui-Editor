using System.IO;
using System.Reflection;

namespace RustCuiLauncher.Services;

/// <summary>Creates/updates the desktop shortcut pointing to the portable launcher stub.</summary>
internal static class ShortcutService
{
    public static void EnsureDesktopShortcut(string baseDir)
    {
        try
        {
            string launcherExe = Path.Combine(baseDir, "RustCuiLauncher.exe");
            if (!File.Exists(launcherExe)) return;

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
            string currentTarget = (string?)scType.InvokeMember("TargetPath", BindingFlags.GetProperty, null, shortcut, null) ?? "";
            if (File.Exists(lnkPath) && !string.IsNullOrEmpty(currentTarget) && !string.Equals(currentTarget, launcherExe, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { launcherExe });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { baseDir });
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
}
