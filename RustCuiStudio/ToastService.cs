using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

namespace RustCuiStudio;

/// <summary>
/// Native Windows toast ("push") notifications for the embedded host. The editor runs
/// inside a Chromium app window that may be minimised or behind other windows, so a
/// native toast makes update availability visible even when the editor is unfocused.
///
/// Windows only shows toasts from an unpackaged app when the process has a stable
/// AppUserModelID that is backed by a Start-menu shortcut. <see cref="Initialize"/>
/// sets the AUMID and (re)creates that shortcut on every launch, so toasts keep working
/// even though the app is portable. Every call is best-effort: any failure falls back to
/// the in-editor modal and is logged rather than surfaced.
/// </summary>
internal static class ToastService
{
    private const string AppId = "Lumatones.RustCuiStudio";
    private const string ShortcutName = "Rust CUI Studio";

    [DllImport("shell32.dll", SetLastError = true)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(
        [MarshalAs(UnmanagedType.LPWStr)] string appId);

    public static void Initialize()
    {
        try
        {
            SetCurrentProcessExplicitAppUserModelID(AppId);
            EnsureStartMenuShortcut(AppId, ShortcutName);
        }
        catch { /* non-critical */ }
    }

    public static void ShowUpdateAvailable(string latestVersion, string installedVersion)
    {
        try
        {
            var xml = new XmlDocument();
            xml.LoadXml(
                "<toast activationType=\"foreground\" launch=\"rustcui-update\">" +
                "<visual><binding template=\"ToastGeneric\">" +
                "<text>Доступно обновление Rust CUI Studio</text>" +
                $"<text>Доступна версия v{latestVersion} (установлена v{installedVersion}). Сохраните проект и обновите.</text>" +
                "</binding></visual></toast>");

            ToastNotificationManager.CreateToastNotifier(AppId).Show(new ToastNotification(xml));
        }
        catch (Exception ex)
        {
            StudioLog.Write("Toast notification failed: " + ex.Message);
        }
    }

    /// <summary>
    /// (Re)creates a Start-menu shortcut for the running executable with the given
    /// AppUserModelID, so toast notifications are attributed to this app.
    /// </summary>
    private static void EnsureStartMenuShortcut(string appId, string shortcutName)
    {
        string? exePath = Environment.ProcessPath;
        if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return;

        string startMenu = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Microsoft", "Windows", "Start Menu", "Programs");
        Directory.CreateDirectory(startMenu);
        string lnkPath = Path.Combine(startMenu, shortcutName + ".lnk");

        var shellLink = (IShellLinkW)(object)new ShellLink();
        shellLink.SetPath(exePath);
        shellLink.SetWorkingDirectory(Path.GetDirectoryName(exePath) ?? "");
        shellLink.SetDescription("Rust CUI Studio — визуальный редактор CUI для Rust");
        shellLink.SetIconLocation(exePath, 0);

        var store = (IPropertyStore)shellLink;
        var key = new PropertyKey
        {
            fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),
            pid = 5
        };
        var value = PropVariant.FromString(appId);
        try
        {
            store.SetValue(ref key, ref value);
            store.Commit();
        }
        finally
        {
            value.Clear();
        }

        ((IPersistFile)shellLink).Save(lnkPath, true);
    }

    // ── COM interop (IShellLink + IPropertyStore) ─────────────────────

    [ComImport]
    [Guid("00021401-0000-0000-C000-000000000046")]
    [ClassInterface(ClassInterfaceType.None)]
    private class ShellLink { }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, int fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
        void Resolve(IntPtr hwnd, int fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("0000010B-0000-0000-C000-000000000046")]
    private interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        [PreserveSig] int IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, int dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore
    {
        uint GetCount(out uint cProps);
        void GetAt(uint iProp, out PropertyKey pkey);
        void GetValue(ref PropertyKey key, out PropVariant pv);
        void SetValue(ref PropertyKey key, ref PropVariant pv);
        void Commit();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant
    {
        public ushort vt;
        public ushort wReserved1;
        public ushort wReserved2;
        public ushort wReserved3;
        public IntPtr pointerValue;

        public static PropVariant FromString(string value)
        {
            return new PropVariant
            {
                vt = 31, // VT_LPWSTR
                pointerValue = Marshal.StringToCoTaskMemUni(value)
            };
        }

        public void Clear()
        {
            if (pointerValue != IntPtr.Zero)
            {
                Marshal.FreeCoTaskMem(pointerValue);
                pointerValue = IntPtr.Zero;
            }
        }
    }
}
