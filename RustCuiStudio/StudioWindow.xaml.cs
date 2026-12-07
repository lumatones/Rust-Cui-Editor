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

    public StudioWindow(string url)
    {
        InitializeComponent();
        _url = url;
        Loaded += async (_, _) => await InitializeAsync();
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
