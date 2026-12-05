using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace RustCuiLauncherStub
{
    internal static class LauncherStub
    {
        private static bool HasNet10DesktopRuntime()
        {
            List<string> roots = new List<string>();
            string dotnetRoot = Environment.GetEnvironmentVariable("DOTNET_ROOT");
            if (!string.IsNullOrEmpty(dotnetRoot)) roots.Add(dotnetRoot);
            roots.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet"));
            roots.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "dotnet"));

            foreach (string root in roots)
            {
                try
                {
                    string shared = Path.Combine(root, "shared", "Microsoft.WindowsDesktop.App");
                    if (!Directory.Exists(shared)) continue;

                    foreach (string dir in Directory.GetDirectories(shared))
                    {
                        string name = Path.GetFileName(dir);
                        int dash = name.IndexOf('-');
                        if (dash > 0) name = name.Substring(0, dash);

                        Version version;
                        if (Version.TryParse(name, out version) && version.Major >= 10) return true;
                    }
                }
                catch
                {
                    // Ignore unreadable runtime folders and keep looking
                }
            }
            return false;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            bool isSelfTest = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--self-test", StringComparison.OrdinalIgnoreCase))
                    isSelfTest = true;
            }

            if (!isSelfTest && !HasNet10DesktopRuntime())
            {
                DialogResult answer = MessageBox.Show(
                    "Для запуска Rust CUI Studio нужен .NET 10 Desktop Runtime (x64).\n\n" +
                    "Открыть страницу загрузки?",
                    "Rust CUI Launcher",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning);

                if (answer == DialogResult.Yes)
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo("https://dotnet.microsoft.com/download/dotnet/10.0")
                        {
                            UseShellExecute = true
                        });
                    }
                    catch
                    {
                        // Ignore failure to open the browser
                    }
                }
                return 5;
            }

            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                byte[] zipBytes;
                using (Stream res = asm.GetManifestResourceStream("launcher-host.zip"))
                {
                    if (res == null)
                    {
                        if (!isSelfTest)
                            MessageBox.Show("Повреждённый файл лаунчера (отсутствует launcher-host.zip).", "Rust CUI Launcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return 2;
                    }
                    using (MemoryStream ms = new MemoryStream())
                    {
                        res.CopyTo(ms);
                        zipBytes = ms.ToArray();
                    }
                }

                string hashTag;
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] hash = sha.ComputeHash(zipBytes);
                    StringBuilder sb = new StringBuilder(16);
                    for (int i = 0; i < 8; i++) sb.Append(hash[i].ToString("x2"));
                    hashTag = sb.ToString();
                }

                string hostDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "RustCuiStudio",
                    "LauncherHost",
                    hashTag);

                string hostExe = Path.Combine(hostDir, "RustCuiLauncher.exe");
                if (!File.Exists(hostExe) || !File.Exists(Path.Combine(hostDir, "RustCuiLauncher.dll")))
                {
                    string stageDir = hostDir + "_tmp_" + Guid.NewGuid().ToString("N");
                    Directory.CreateDirectory(stageDir);
                    using (MemoryStream ms = new MemoryStream(zipBytes))
                    using (ZipArchive archive = new ZipArchive(ms, ZipArchiveMode.Read))
                    {
                        string fullStage = Path.GetFullPath(stageDir);
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            string destPath = Path.GetFullPath(Path.Combine(stageDir, entry.FullName));
                            if (!destPath.StartsWith(fullStage, StringComparison.OrdinalIgnoreCase))
                                continue;
                            if (string.IsNullOrEmpty(entry.Name))
                                Directory.CreateDirectory(destPath);
                            else
                            {
                                Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                                entry.ExtractToFile(destPath, true);
                            }
                        }
                    }

                    Directory.CreateDirectory(Path.GetDirectoryName(hostDir));
                    if (Directory.Exists(hostDir))
                    {
                        try { Directory.Delete(hostDir, true); } catch { }
                    }
                    try
                    {
                        Directory.Move(stageDir, hostDir);
                    }
                    catch
                    {
                        if (!File.Exists(hostExe)) throw;
                        try { Directory.Delete(stageDir, true); } catch { }
                    }
                }

                string launcherBaseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
                List<string> forwardArgs = new List<string>();
                forwardArgs.Add("--base-dir");
                forwardArgs.Add("\"" + launcherBaseDir + "\"");
                for (int i = 0; i < args.Length; i++)
                {
                    if (args[i].IndexOf(' ') >= 0)
                        forwardArgs.Add("\"" + args[i] + "\"");
                    else
                        forwardArgs.Add(args[i]);
                }

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = hostExe,
                    Arguments = string.Join(" ", forwardArgs.ToArray()),
                    WorkingDirectory = launcherBaseDir,
                    UseShellExecute = false
                };

                Process proc = Process.Start(psi);
                if (proc == null) return 3;

                if (isSelfTest)
                {
                    proc.WaitForExit(15000);
                    return proc.HasExited ? proc.ExitCode : 4;
                }

                return 0;
            }
            catch (Exception ex)
            {
                if (!isSelfTest)
                {
                    MessageBox.Show(
                        "Ошибка запуска Rust CUI Launcher:\n" + ex.Message + "\n\nУбедитесь, что установлен .NET 10 Desktop Runtime (x64).",
                        "Rust CUI Launcher",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
                return 1;
            }
        }
    }
}
