using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Application = System.Windows.Application;

namespace DucaoIsland.Win.Services;

/// <summary>
/// 全局热键：Ctrl+Alt+I 唤出/隐藏灵动岛，Ctrl+Alt+H 打开主界面。
/// 用 Win32 RegisterHotKey + 隐藏消息窗口，零第三方依赖。
/// </summary>
internal sealed class HotkeyService : IDisposable
{
    private const int HOTKEY_ISLAND = 1;
    private const int HOTKEY_HOME = 2;
    private const int HOTKEY_SHOT = 3;
    private const int HOTKEY_RECORD = 4;
    private const uint MOD_CTRL = 0x0002;
    private const uint MOD_ALT = 0x0001;
    private const int WM_HOTKEY = 0x0312;
    private const byte VK_I = 0x49;
    private const byte VK_H = 0x48;
    private const byte VK_S = 0x53;
    private const byte VK_R = 0x52;

    private HwndSource? _source;
    private Action? _onIsland;
    private Action? _onHome;
    private Action? _onShot;
    private Action? _onRecord;
    private bool _disposed;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    public void Register(Application app, Action onToggleIsland, Action onHome, Action onShot, Action onRecord)
    {
        _onIsland = onToggleIsland;
        _onHome = onHome;
        _onShot = onShot;
        _onRecord = onRecord;

        var window = new Window { Width = 0, Height = 0, ShowInTaskbar = false, WindowStyle = WindowStyle.None };
        var helper = new WindowInteropHelper(window);
        helper.Owner = IntPtr.Zero;
        window.SourceInitialized += (_, _) =>
        {
            var hwnd = helper.Handle;
            _source = HwndSource.FromHwnd(hwnd);
            _source?.AddHook(WndProc);
            bool a = RegisterHotKey(hwnd, HOTKEY_ISLAND, MOD_CTRL | MOD_ALT, VK_I);
            bool b = RegisterHotKey(hwnd, HOTKEY_HOME, MOD_CTRL | MOD_ALT, VK_H);
            bool c = RegisterHotKey(hwnd, HOTKEY_SHOT, MOD_CTRL | MOD_ALT, VK_S);
            bool d = RegisterHotKey(hwnd, HOTKEY_RECORD, MOD_CTRL | MOD_ALT, VK_R);
            Try.Log($"Hotkey register island={a} home={b} shot={c} record={d}");
        };
        window.Show();
        window.Hide();
        // 挂到应用对象上保活，防止被 GC 回收导致句柄失效
        app.Properties[KeepAliveKey] = window;
    }

    // 注意：不能与类名 HotkeyService 同名，否则 CS0542 编译失败
    private static readonly object KeepAliveKey = new();

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg != WM_HOTKEY) return IntPtr.Zero;
        var id = wParam.ToInt32();
        if (id == HOTKEY_ISLAND) { _onIsland?.Invoke(); handled = true; }
        else if (id == HOTKEY_HOME) { _onHome?.Invoke(); handled = true; }
        else if (id == HOTKEY_SHOT) { _onShot?.Invoke(); handled = true; }
        else if (id == HOTKEY_RECORD) { _onRecord?.Invoke(); handled = true; }
        return IntPtr.Zero;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_source is not null)
        {
            var hwnd = _source.Handle;
            UnregisterHotKey(hwnd, HOTKEY_ISLAND);
            UnregisterHotKey(hwnd, HOTKEY_HOME);
            UnregisterHotKey(hwnd, HOTKEY_SHOT);
            UnregisterHotKey(hwnd, HOTKEY_RECORD);
            _source.RemoveHook(WndProc);
            _source = null;
        }
    }
}
