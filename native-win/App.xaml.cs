using System;
using System.IO;
using System.Threading;
using System.Windows;
using DucaoIsland.Win.Services;
using DucaoIsland.Win.Models;
using Application = System.Windows.Application;

namespace DucaoIsland.Win;

public partial class App : Application
{
    // 单实例：第二个进程直接退出（argv 唤醒留待后续版本）
    private static readonly Mutex SingleInstance = new(true, @"Local\DucaoNative_SingleInstance");

    private TrayService? _tray;
    private HotkeyService? _hotkey;
    private MainWindow? _island;
    private HomeWindow? _home;
    private RecordWindow? _record;
    private int _islandGen; // 代次号：Closed 回调只清理由它创建的那代实例

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // 自检模式：DucaoNative.exe --selftest —— 录 6 秒并把 MP4 回传，然后退出。
        // 仅用于真机验收，不在普通界面暴露。
        if (Array.Exists(e.Args, a => string.Equals(a, "--selftest", StringComparison.OrdinalIgnoreCase)))
        {
            SelfTest.Run(() => Shutdown());
            return;
        }

        if (!SingleInstance.WaitOne(0))
        {
            Shutdown();
            return;
        }
        AppDomain.CurrentDomain.ProcessExit += (_, _) => SingleInstance.Dispose();

        DispatcherUnhandledException += (_, args) =>
        {
            NativeNotify.Show("督导的软件", "发生错误：" + args.Exception.Message);
            Try.Log("UNHANDLED: " + args.Exception);
            args.Handled = true;
        };

        _tray = new TrayService();
        _tray.Build(
            onHome: ShowHome,
            onIsland: () => ToggleIsland(),
            onShot: () => ScreenshotService.CaptureAll(),
            onRecord: ShowRecord,
            onAutostart: () => { Autostart.Toggle(); _tray.RefreshAutostart(); },
            onQuit: Quit);
        NativeNotify.Initialize(_tray.ShowBalloon);

        _hotkey = new HotkeyService();
        _hotkey.Register(this, onToggleIsland: () => ToggleIsland(), onHome: ShowHome,
            onShot: () => ScreenshotService.CaptureAll(), onRecord: ToggleRecordHotkey);

        ToggleIsland(forceShow: true);
        NativeNotify.Show("督导的软件", "已启动 · Ctrl+Alt+I 灵动岛，Ctrl+Alt+H 主界面，Ctrl+Alt+R 录屏");
    }

    public void ShowHome()
    {
        if (_home is null || !_home.IsLoaded)
            _home = new HomeWindow();
        _home.Show();
        if (_home.WindowState == WindowState.Minimized) _home.WindowState = WindowState.Normal;
        _home.Activate();
    }

    public void ShowRecord()
    {
        if (_record is null || !_record.IsLoaded)
            _record = new RecordWindow();
        _record.Show();
        if (_record.WindowState == WindowState.Minimized) _record.WindowState = WindowState.Normal;
        _record.Activate();
    }

    /// <summary>Ctrl+Alt+R：录制中直接停止；否则打开录制面板。</summary>
    private void ToggleRecordHotkey()
    {
        var rec = RecorderService.Instance;
        if (rec.IsRecording)
        {
            rec.Stop();
            NativeNotify.Show("督导录屏", rec.LastError ?? rec.StatusNote ?? "已停止录制");
        }
        else
        {
            ShowRecord();
        }
    }

    public void ToggleIsland(bool forceShow = false)
    {
        if (_island is null)
        {
            var island = new MainWindow();
            var gen = ++_islandGen;
            // 灵动岛右键菜单的"退出"会 Close() 窗口；Closed 后清引用，保证下次热键能重建
            island.Closed += (_, _) => { if (gen == _islandGen) _island = null; };
            _island = island;
            island.Show();
            return;
        }
        if (forceShow) { _island.Show(); return; }
        if (_island.IsVisible) _island.Hide();
        else { _island.Show(); _island.Activate(); }
    }

    public void Quit()
    {
        Try.Log("Quit requested");
        RecorderService.Instance.Dispose();
        _hotkey?.Dispose();
        _tray?.Dispose();
        Shutdown();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        RecorderService.Instance.Dispose();
        _hotkey?.Dispose();
        _tray?.Dispose();
        base.OnExit(e);
    }
}

internal static class Paths
{
    public static string Root => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "DucaoNative");

    public static string File(string name)
    {
        Directory.CreateDirectory(Root);
        return Path.Combine(Root, name);
    }

    public static string Dir(string name)
    {
        var p = Path.Combine(Root, name);
        Directory.CreateDirectory(p);
        return p;
    }

    public static string Site => Path.Combine(AppContext.BaseDirectory, "site.html");
}

internal static class Try
{
    public static void Log(string msg)
    {
        try
        {
            var line = DateTime.Now.ToString("HH:mm:ss") + " " + msg + Environment.NewLine;
            File.AppendAllText(Paths.File("native.log"), line);
        }
        catch { }
    }
}
