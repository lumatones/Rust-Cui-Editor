using System.IO;

namespace RustCuiLauncher;

/// <summary>
/// Minimal rolling log so a failed update on a user's machine can be diagnosed
/// without asking them to reproduce it. Never throws.
/// </summary>
internal static class Log
{
    private static readonly object Sync = new();
    private static readonly string LogDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "RustCuiStudio",
        "logs");

    public static string FilePath => Path.Combine(LogDir, "launcher.log");

    public static void Write(string message)
    {
        try
        {
            lock (Sync)
            {
                Directory.CreateDirectory(LogDir);
                var file = new FileInfo(FilePath);
                if (file.Exists && file.Length > 2 * 1024 * 1024)
                {
                    string old = FilePath + ".old";
                    try { File.Delete(old); } catch { }
                    try { File.Move(FilePath, old); } catch { }
                }

                File.AppendAllText(
                    FilePath,
                    $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}{Environment.NewLine}");
            }
        }
        catch
        {
            // Logging must never break the launcher
        }
    }
}
