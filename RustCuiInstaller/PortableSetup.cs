using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace RustCuiInstaller
{
    internal static class PortableSetup
    {
        [STAThread]
        private static int Main(string[] args)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--self-test")
                {
                    Assembly asm = Assembly.GetExecutingAssembly();
                    using (Stream s = asm.GetManifestResourceStream("payload.zip"))
                    {
                        if (s == null) return 2;
                        using (ZipArchive z = new ZipArchive(s, ZipArchiveMode.Read))
                        {
                            if (z.Entries.Count == 0) return 3;
                        }
                    }
                    return 0;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _inpPath;
        private readonly CheckBox _chkShortcut;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progress;
        private readonly Label _lblStatus;
        private readonly Button _btnBrowse;
        private readonly Button _btnInstall;
        private readonly Button _btnClose;

        public SetupForm()
        {
            Text = "Установка Rust CUI Studio (Portable)";
            ClientSize = new Size(560, 410);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(20, 21, 25);
            ForeColor = Color.FromArgb(238, 241, 246);
            Font = new Font("Segoe UI", 9.5f);

            Panel header = new Panel
            {
                Location = new Point(16, 16),
                Size = new Size(528, 66),
                BackColor = Color.FromArgb(27, 29, 34)
            };
            Controls.Add(header);

            Label badge = new Label
            {
                Text = "R",
                Location = new Point(12, 12),
                Size = new Size(42, 42),
                BackColor = Color.FromArgb(205, 70, 50),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 18f, FontStyle.Bold),
                TextAlign = ContentAlignment.MiddleCenter
            };
            header.Controls.Add(badge);

            Label title = new Label
            {
                Text = "Rust CUI Studio — Portable Установщик",
                Location = new Point(66, 11),
                AutoSize = true,
                Font = new Font("Segoe UI", 12.5f, FontStyle.Bold)
            };
            header.Controls.Add(title);

            Label sub = new Label
            {
                Text = "Распаковка редактора и лаунчера с автообновлением GitHub в любую папку",
                Location = new Point(66, 36),
                AutoSize = true,
                ForeColor = Color.FromArgb(147, 154, 168),
                Font = new Font("Segoe UI", 8.5f)
            };
            header.Controls.Add(sub);

            Panel card = new Panel
            {
                Location = new Point(16, 94),
                Size = new Size(528, 252),
                BackColor = Color.FromArgb(27, 29, 34)
            };
            Controls.Add(card);

            Label lblDir = new Label
            {
                Text = "Папка для распаковки Portable-версии:",
                Location = new Point(14, 14),
                AutoSize = true,
                ForeColor = Color.FromArgb(203, 213, 225)
            };
            card.Controls.Add(lblDir);

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            _inpPath = new TextBox
            {
                Text = Path.Combine(desktop, "RustCuiStudio-Portable"),
                Location = new Point(14, 36),
                Size = new Size(410, 26),
                BackColor = Color.FromArgb(18, 20, 24),
                ForeColor = Color.FromArgb(238, 241, 246),
                BorderStyle = BorderStyle.FixedSingle
            };
            card.Controls.Add(_inpPath);

            _btnBrowse = new Button
            {
                Text = "Обзор...",
                Location = new Point(432, 35),
                Size = new Size(82, 27),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(35, 38, 45),
                ForeColor = Color.White
            };
            _btnBrowse.FlatAppearance.BorderColor = Color.FromArgb(52, 57, 69);
            _btnBrowse.Click += OnBrowseClick;
            card.Controls.Add(_btnBrowse);

            _chkShortcut = new CheckBox
            {
                Text = "Создать ярлык лаунчера на Рабочем столе",
                Location = new Point(14, 82),
                AutoSize = true,
                Checked = true
            };
            card.Controls.Add(_chkShortcut);

            _chkLaunch = new CheckBox
            {
                Text = "Запустить лаунчер сразу после установки",
                Location = new Point(14, 110),
                AutoSize = true,
                Checked = true
            };
            card.Controls.Add(_chkLaunch);

            _progress = new ProgressBar
            {
                Location = new Point(14, 152),
                Size = new Size(500, 14),
                Minimum = 0,
                Maximum = 100
            };
            card.Controls.Add(_progress);

            _lblStatus = new Label
            {
                Text = "Нажмите «Установить Portable», чтобы распаковать приложение и лаунчер.",
                Location = new Point(14, 178),
                Size = new Size(500, 40),
                ForeColor = Color.FromArgb(147, 154, 168),
                Font = new Font("Segoe UI", 8.5f)
            };
            card.Controls.Add(_lblStatus);

            _btnClose = new Button
            {
                Text = "Закрыть",
                Location = new Point(282, 360),
                Size = new Size(100, 34),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(35, 38, 45),
                ForeColor = Color.White
            };
            _btnClose.FlatAppearance.BorderColor = Color.FromArgb(52, 57, 69);
            _btnClose.Click += delegate { Close(); };
            Controls.Add(_btnClose);

            _btnInstall = new Button
            {
                Text = "Установить Portable",
                Location = new Point(390, 360),
                Size = new Size(154, 34),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(206, 66, 43),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold)
            };
            _btnInstall.FlatAppearance.BorderColor = Color.FromArgb(226, 95, 73);
            _btnInstall.Click += OnInstallClick;
            Controls.Add(_btnInstall);
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            using (FolderBrowserDialog dlg = new FolderBrowserDialog())
            {
                dlg.Description = "Выберите папку для Portable-версии Rust CUI Studio";
                if (Directory.Exists(_inpPath.Text))
                    dlg.SelectedPath = _inpPath.Text;
                if (dlg.ShowDialog() == DialogResult.OK)
                {
                    _inpPath.Text = Path.Combine(dlg.SelectedPath, "RustCuiStudio-Portable");
                }
            }
        }

        private async void OnInstallClick(object sender, EventArgs e)
        {
            string targetDir = _inpPath.Text.Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("Укажите папку для установки.", "Rust CUI Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _btnInstall.Enabled = false;
            _btnBrowse.Enabled = false;
            _lblStatus.Text = "Распаковка файлов...";

            bool makeShortcut = _chkShortcut.Checked;
            bool launchAfter = _chkLaunch.Checked;

            try
            {
                await Task.Run(() => ExtractPayload(targetDir));

                if (makeShortcut)
                {
                    CreateDesktopShortcut(Path.Combine(targetDir, "RustCuiLauncher.exe"), targetDir);
                }

                _progress.Value = 100;
                _lblStatus.Text = "Успешно установлено в: " + targetDir;

                if (launchAfter)
                {
                    string launcher = Path.Combine(targetDir, "RustCuiLauncher.exe");
                    if (File.Exists(launcher))
                    {
                        Process.Start(new ProcessStartInfo(launcher) { WorkingDirectory = targetDir, UseShellExecute = true });
                        Close();
                        return;
                    }
                }
                _btnInstall.Text = "Готово";
            }
            catch (Exception ex)
            {
                _lblStatus.Text = "Ошибка: " + ex.Message;
                _btnInstall.Enabled = true;
                _btnBrowse.Enabled = true;
            }
        }

        private void ExtractPayload(string targetDir)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream("payload.zip"))
            {
                if (stream == null)
                    throw new InvalidOperationException("Внутри установщика отсутствует payload.zip.");

                Directory.CreateDirectory(targetDir);
                string fullTarget = Path.GetFullPath(targetDir);

                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    int total = Math.Max(1, archive.Entries.Count);
                    int done = 0;

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string destPath = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                        if (!destPath.StartsWith(fullTarget, StringComparison.OrdinalIgnoreCase))
                            continue;

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(destPath);
                        }
                        else
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                            entry.ExtractToFile(destPath, true);
                        }

                        done++;
                        int pct = Math.Min(100, (int)((double)done / total * 100.0));
                        string entryName = entry.FullName;
                        Invoke((Action)delegate
                        {
                            _progress.Value = pct;
                            _lblStatus.Text = "Распаковка: " + entryName;
                        });
                    }
                }
            }
        }

        private static void CreateDesktopShortcut(string targetExe, string workDir)
        {
            if (!File.Exists(targetExe)) return;
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string lnkPath = Path.Combine(desktop, "Rust CUI Studio.lnk");

            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Rust CUI Studio Launcher (Portable)" });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }
    }
}
