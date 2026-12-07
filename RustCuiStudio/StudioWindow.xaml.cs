using System.Windows;
using System.Windows.Input;

namespace RustCuiStudio;

/// <summary>
/// The Studio's embedded browser window (WebView2). If the WebView2 runtime is not
/// installed, it shows a note and raises <see cref="WebView2Unavailable"/> so the host
/// can fall back to launching an external Edge/Chrome app window.
/// </summary>
public partial class StudioWindow : Window
{
    private readonly string _url;

    /// <summary>Raised when WebView2 cannot start (runtime missing); the host falls back.</summary>
    public event Action? WebView2Unavailable;

    /// <summary>Raised when a project (.rcui.json) or plugin (.cs) file is dropped onto the window.</summary>
    public event Action<string, string>? FileDropped;

    public StudioWindow(string url)
    {
        InitializeComponent();
        _url = url;
        DragOver += OnDragOver;
        Drop += OnDrop;
        Loaded += async (_, _) => await InitializeAsync();
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
        e.Handled = true;
    }

    private void OnDrop(object sender, DragEventArgs e)
    {
        if (!e.Data.GetDataPresent(DataFormats.FileDrop)) return;
        if (e.Data.GetData(DataFormats.FileDrop) is not string[] files || files.Length == 0) return;

        string path = files[0];
        string ext = System.IO.Path.GetExtension(path).ToLowerInvariant();
        if (ext is not (".rcui.json" or ".json" or ".cs")) return;

        try
        {
            string content = System.IO.File.ReadAllText(path);
            FileDropped?.Invoke(System.IO.Path.GetFileName(path), content);
        }
        catch (Exception ex)
        {
            StudioLog.Write("Drop read failed: " + ex.Message);
        }
    }

    /// <summary>Reloads the embedded page so it re-reads /api/initial-project.</summary>
    public void ReloadProject()
    {
        try { WebView.CoreWebView2?.Reload(); }
        catch (Exception ex) { StudioLog.Write("Reload failed: " + ex.Message); }
    }

    private async Task InitializeAsync()
    {
        try
        {
            string profileDir = System.IO.Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "RustCuiStudio", "WebView2Profile");
            System.IO.Directory.CreateDirectory(profileDir);
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null, profileDir);
            await WebView.EnsureCoreWebView2Async(env);

            var settings = WebView.CoreWebView2.Settings;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = true;
            settings.AreDefaultContextMenusEnabled = false;

            // Let the WPF window receive dropped files instead of the web content.
            WebView.AllowExternalDrop = false;

            // Restrict navigation to our loopback host.
            WebView.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
            WebView.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (e.Uri != null && !e.Uri.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase))
                    e.Cancel = true;
            };

            WebView.CoreWebView2.Navigate(_url);
            TxtStatus.Text = "Rust CUI Studio";
        }
        catch (Exception ex)
        {
            StudioLog.Write("WebView2 init failed: " + ex.Message);
            WebView.Visibility = Visibility.Collapsed;
            FallbackNote.Visibility = Visibility.Visible;
            FallbackNote.Text = "Не удалось запустить WebView2 (runtime не установлен?). Открываем во внешнем браузере…";
            WebView2Unavailable?.Invoke();
        }
    }

    private void BtnMinimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;

    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();
}
