using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Threading;
using DucaoIsland.Win.Services;

namespace DucaoIsland.Win;

public partial class RecordWindow : Window
{
    private readonly DispatcherTimer _timer;
    private long _ticksAtStart;
    private long _pausedTicks;
    private long? _pauseBegan;

    public RecordWindow()
    {
        InitializeComponent();
        _timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        _timer.Tick += Timer_Tick;
        Closed += (_, _) => _timer.Stop();
    }

    private int Fps => Fps30.IsChecked == true ? 30 : 60;
    private int TargetHeight => Res720.IsChecked == true ? 720 : (Res1080.IsChecked == true ? 1080 : 0);

    private void Start_Click(object sender, RoutedEventArgs e)
    {
        bool ok = RecorderService.Instance.Start(Fps, TargetHeight, WithAudio.IsChecked == true, withCursor: true);
        if (!ok)
        {
            StatusText.Text = RecorderService.Instance.LastError ?? "启动失败";
            return;
        }
        _ticksAtStart = Stopwatch.GetTimestamp();
        _pausedTicks = 0;
        _pauseBegan = null;
        TimerText.Text = "00:00";
        StatusText.Text = "录制中…（Ctrl+Alt+R 可停止）";
        StartBtn.IsEnabled = false;
        PauseBtn.IsEnabled = true;
        PauseBtn.Content = "暂停";
        StopBtn.IsEnabled = true;
        _timer.Start();
    }

    private void Pause_Click(object sender, RoutedEventArgs e)
    {
        RecorderService.Instance.TogglePause();
        if (RecorderService.Instance.IsPaused)
        {
            _pauseBegan = Stopwatch.GetTimestamp();
            PauseBtn.Content = "继续";
            StatusText.Text = "已暂停";
        }
        else
        {
            if (_pauseBegan.HasValue) _pausedTicks += Stopwatch.GetTimestamp() - _pauseBegan.Value;
            _pauseBegan = null;
            PauseBtn.Content = "暂停";
            StatusText.Text = "录制中…";
        }
    }

    private void Stop_Click(object sender, RoutedEventArgs e)
    {
        RecorderService.Instance.Stop();
        _timer.Stop();
        StartBtn.IsEnabled = true;
        PauseBtn.IsEnabled = false;
        StopBtn.IsEnabled = false;
        StatusText.Text = RecorderService.Instance.LastError ?? RecorderService.Instance.StatusNote ?? "已停止";
    }

    private void Open_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var dir = Paths.Dir("recordings");
            Process.Start(new ProcessStartInfo("explorer.exe", dir) { UseShellExecute = true });
        }
        catch (Exception ex) { StatusText.Text = "打开目录失败：" + ex.Message; }
    }

    private void Timer_Tick(object? sender, EventArgs e)
    {
        long paused = _pausedTicks;
        if (_pauseBegan.HasValue) paused += Stopwatch.GetTimestamp() - _pauseBegan.Value;
        long elapsed = Stopwatch.GetTimestamp() - _ticksAtStart - paused;
        var ts = TimeSpan.FromSeconds((double)elapsed / Stopwatch.Frequency);
        TimerText.Text = $"{(int)ts.TotalMinutes:00}:{ts.Seconds:00}";
        if (!string.IsNullOrEmpty(RecorderService.Instance.StatusNote))
            StatusText.Text = RecorderService.Instance.StatusNote;
    }
}
