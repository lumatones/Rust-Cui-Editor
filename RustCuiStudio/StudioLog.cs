using System.IO;

namespace RustCuiStudio;

/// <summary>
/// Minimal rolling log for the embedded host (server errors, startup failures).
/// Never throws.
/// </summary>
internal static class StudioLog
{
    private static readonly object Sync = new();
    private static readonly string LogDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "RustCuiStudio",
        "logs");

    public static string FilePath => Path.Combine(LogDir, "studio.log");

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
            // Logging must never break the app
        }
    }
}
