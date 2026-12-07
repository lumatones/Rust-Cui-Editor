using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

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

            var app = new Application();
            app.Run(new SetupWindow());
            return 0;
        }
    }

    internal sealed class SetupWindow : Window
    {
        // Design tokens matching the launcher (flat dark, rust-red accent).
        private static readonly Color CBg = Color.FromRgb(11, 12, 15);
        private static readonly Color CPanel = Color.FromRgb(19, 21, 24);
        private static readonly Color CElevated = Color.FromRgb(26, 29, 34);
        private static readonly Color CInput = Color.FromRgb(15, 17, 20);
        private static readonly Color CBorder = Color.FromRgb(36, 40, 48);
        private static readonly Color CBorderStrong = Color.FromRgb(49, 54, 63);
        private static readonly Color CText = Color.FromRgb(231, 234, 238);
        private static readonly Color CTextMuted = Color.FromRgb(154, 161, 172);
        private static readonly Color CAccent = Color.FromRgb(212, 85, 63);
        private static readonly Color CAccentHover = Color.FromRgb(224, 102, 80);

        private readonly TextBox _inpPath;
        private readonly CheckBox _chkShortcut;
        private readonly CheckBox _chkLaunch;
        private readonly CheckBox _chkAssoc;
        private readonly ProgressBar _progress;
        private readonly TextBlock _lblStatus;
        private readonly Button _btnInstall;

        public SetupWindow()
        {
            Title = "Установка Rust CUI Studio (Portable)";
            Width = 620;
            Height = 460;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            Background = new SolidColorBrush(CBg);
            Foreground = new SolidColorBrush(CText);
            FontFamily = new FontFamily("Segoe UI");
            FontSize = 13;

            var root = new Grid { Margin = new Thickness(0) };
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            // Header
            var header = new Border
            {
                Background = new SolidColorBrush(CPanel),
                BorderBrush = new SolidColorBrush(CBorder),
                BorderThickness = new Thickness(0, 0, 0, 1),
                Padding = new Thickness(22, 18, 22, 18)
            };
            var headerGrid = new Grid();
            headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var badge = new Border
            {
                Width = 42, Height = 42, CornerRadius = new CornerRadius(3), Margin = new Thickness(0, 0, 14, 0),
                Background = new SolidColorBrush(CAccent), VerticalAlignment = VerticalAlignment.Center
            };
            badge.Child = new TextBlock { Text = "R", Foreground = Brushes.White, FontSize = 20, FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(badge, 0);
            headerGrid.Children.Add(badge);

            var headerText = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            headerText.Children.Add(new TextBlock { Text = "Rust CUI Studio — Portable Установщик", FontSize = 15, FontWeight = FontWeights.Bold });
            headerText.Children.Add(new TextBlock { Text = "Распаковка редактора и лаунчера с автообновлением GitHub в любую папку", FontSize = 11.5, Foreground = new SolidColorBrush(CTextMuted), Margin = new Thickness(0, 4, 0, 0) });
            Grid.SetColumn(headerText, 1);
            headerGrid.Children.Add(headerText);
            header.Child = headerGrid;
            Grid.SetRow(header, 0);
            root.Children.Add(header);

            // Card
            var card = new Border
            {
                Background = new SolidColorBrush(CPanel),
                BorderBrush = new SolidColorBrush(CBorder),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(3),
                Margin = new Thickness(22, 20, 22, 20),
                Padding = new Thickness(20, 18, 20, 18)
            };
            var cardPanel = new StackPanel();

            cardPanel.Children.Add(new TextBlock { Text = "ПАПКА ДЛЯ РАСПАКОВКИ PORTABLE-ВЕРСИИ", FontSize = 9.5, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush(CTextMuted) });

            var dirRow = new DockPanel { Margin = new Thickness(0, 8, 0, 0) };
            _inpPath = new TextBox
            {
                Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "RustCuiStudio-Portable"),
                Background = new SolidColorBrush(CInput),
                Foreground = new SolidColorBrush(CText),
                BorderBrush = new SolidColorBrush(CBorder),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(11, 8, 11, 8),
                VerticalContentAlignment = VerticalAlignment.Center
            };
            var browse = new Button
            {
                Content = "Обзор…",
                Background = new SolidColorBrush(CElevated),
                Foreground = Brushes.White,
                BorderBrush = new SolidColorBrush(CBorderStrong),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(14, 6, 14, 6),
                Cursor = Cursors.Hand,
                Margin = new Thickness(10, 0, 0, 0)
            };
            browse.Click += OnBrowseClick;
            DockPanel.SetDock(browse, Dock.Right);
            dirRow.Children.Add(browse);
            dirRow.Children.Add(_inpPath);
            cardPanel.Children.Add(dirRow);

            _chkShortcut = new CheckBox { Content = "Создать ярлык лаунчера на Рабочем столе", IsChecked = true, Foreground = new SolidColorBrush(CText), Margin = new Thickness(0, 18, 0, 0) };
            cardPanel.Children.Add(_chkShortcut);
            _chkLaunch = new CheckBox { Content = "Запустить лаунчер сразу после установки", IsChecked = true, Foreground = new SolidColorBrush(CText), Margin = new Thickness(0, 10, 0, 0) };
            cardPanel.Children.Add(_chkLaunch);
            _chkAssoc = new CheckBox { Content = "Ассоциировать файлы проектов (.rcui.json) со студией", IsChecked = true, Foreground = new SolidColorBrush(CText), Margin = new Thickness(0, 10, 0, 0) };
            cardPanel.Children.Add(_chkAssoc);

            _progress = new ProgressBar
            {
                Height = 4,
                Minimum = 0, Maximum = 100, Value = 0,
                Background = new SolidColorBrush(Color.FromRgb(36, 43, 54)),
                Foreground = new SolidColorBrush(CAccent),
                Margin = new Thickness(0, 20, 0, 0)
            };
            cardPanel.Children.Add(_progress);

            _lblStatus = new TextBlock
            {
                Text = "Нажмите «Установить Portable», чтобы распаковать приложение и лаунчер.",
                FontSize = 11.5,
                Foreground = new SolidColorBrush(CTextMuted),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 12, 0, 0)
            };
            cardPanel.Children.Add(_lblStatus);

            card.Child = cardPanel;
            Grid.SetRow(card, 1);
            root.Children.Add(card);

            // Footer buttons
            var footer = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(22, 0, 22, 22) };
            var close = new Button
            {
                Content = "Закрыть",
                Background = new SolidColorBrush(CElevated),
                Foreground = Brushes.White,
                BorderBrush = new SolidColorBrush(CBorderStrong),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(18, 9, 18, 9),
                Cursor = Cursors.Hand,
                Margin = new Thickness(0, 0, 10, 0)
            };
            close.Click += delegate { Close(); };
            footer.Children.Add(close);

            _btnInstall = new Button
            {
                Content = "Установить Portable",
                Background = new SolidColorBrush(CAccent),
                Foreground = Brushes.White,
                BorderBrush = new SolidColorBrush(CAccent),
                BorderThickness = new Thickness(1),
                FontWeight = FontWeights.SemiBold,
                Padding = new Thickness(22, 9, 22, 9),
                Cursor = Cursors.Hand
            };
            _btnInstall.Click += OnInstallClick;
            _btnInstall.MouseEnter += (s, e) => _btnInstall.Background = new SolidColorBrush(CAccentHover);
            _btnInstall.MouseLeave += (s, e) => _btnInstall.Background = new SolidColorBrush(CAccent);
            footer.Children.Add(_btnInstall);

            Grid.SetRow(footer, 2);
            root.Children.Add(footer);

            Content = root;
        }

        private void OnBrowseClick(object sender, RoutedEventArgs e)
        {
            using (var dlg = new System.Windows.Forms.FolderBrowserDialog())
            {
                dlg.Description = "Выберите папку для Portable-версии Rust CUI Studio";
                if (Directory.Exists(_inpPath.Text))
                    dlg.SelectedPath = _inpPath.Text;
                if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                {
                    _inpPath.Text = Path.Combine(dlg.SelectedPath, "RustCuiStudio-Portable");
                    if (!HasWritePermission(_inpPath.Text))
                    {
                        _lblStatus.Text = "Внимание: нет прав записи в выбранную папку (требуются права администратора).";
                    }
                    else
                    {
                        _lblStatus.Text = "Готово к установке";
                    }
                }
            }
        }

        private static bool HasWritePermission(string targetDir)
        {
            try
            {
                string probeDir = targetDir;
                while (!string.IsNullOrEmpty(probeDir) && !Directory.Exists(probeDir))
                {
                    probeDir = Path.GetDirectoryName(probeDir);
                }
                if (string.IsNullOrEmpty(probeDir) || !Directory.Exists(probeDir))
                    return false;

                string probeFile = Path.Combine(probeDir, ".rcui_write_test_" + Guid.NewGuid().ToString("N") + ".tmp");
                using (File.Create(probeFile, 1, FileOptions.DeleteOnClose)) { }
                return true;
            }
            catch (UnauthorizedAccessException)
            {
                return false;
            }
            catch (IOException)
            {
                return false;
            }
            catch
            {
                return false;
            }
        }

        private async void OnInstallClick(object sender, RoutedEventArgs e)
        {
            string targetDir = _inpPath.Text.Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("Укажите папку для установки.", "Rust CUI Studio", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            if (!HasWritePermission(targetDir))
            {
                _lblStatus.Text = "Нет прав записи в выбранную папку.";
                MessageBox.Show(
                    "Нет прав записи в выбранную папку:\n" + targetDir +
                    "\n\nДля установки в Program Files запустите установщик от имени администратора или выберите папку в профиле пользователя (например, Рабочий стол).",
                    "Rust CUI Studio",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning);
                return;
            }

            _btnInstall.IsEnabled = false;
            _lblStatus.Text = "Распаковка файлов…";

            bool makeShortcut = _chkShortcut.IsChecked == true;
            bool launchAfter = _chkLaunch.IsChecked == true;
            bool makeAssoc = _chkAssoc.IsChecked == true;

            try
            {
                await Task.Run(() => ExtractPayload(targetDir, _progress, _lblStatus));

                if (makeShortcut)
                {
                    CreateDesktopShortcut(Path.Combine(targetDir, "RustCuiLauncher.exe"), targetDir);
                }

                if (makeAssoc)
                {
                    RegisterFileAssociation(targetDir);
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
                _btnInstall.Content = "Готово";
            }
            catch (Exception ex)
            {
                _lblStatus.Text = "Ошибка: " + ex.Message;
                _btnInstall.IsEnabled = true;
            }
        }

        private void ExtractPayload(string targetDir, ProgressBar progress, TextBlock status)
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
                        Dispatcher.Invoke(() =>
                        {
                            progress.Value = pct;
                            status.Text = "Распаковка: " + entryName;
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

        // Best-effort HKCU file association so double-clicking a .rcui.json opens the studio.
        private static void RegisterFileAssociation(string targetDir)
        {
            string studioExe = Path.Combine(targetDir, "app", "RustCuiStudio.exe");
            if (!File.Exists(studioExe)) return;

            try
            {
                const string progId = "RustCuiStudio.rcuiproject";
                using (var extKey = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\.rcui.json"))
                    extKey.SetValue("", progId);

                using (var progKey = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + progId))
                    progKey.SetValue("", "Rust CUI Studio Project");

                using (var iconKey = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + progId + @"\DefaultIcon"))
                    iconKey.SetValue("", "\"" + studioExe + "\",0");

                using (var cmdKey = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + progId + @"\shell\open\command"))
                    cmdKey.SetValue("", "\"" + studioExe + "\" --open \"%1\"");
            }
            catch
            {
                // Association is best-effort for a portable app; never fail the install.
            }
        }
    }
}
