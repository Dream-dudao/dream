using Color = System.Windows.Media.Color;
using Brush = System.Windows.Media.Brush;
using Brushes = System.Windows.Media.Brushes;
using Point = System.Windows.Point;
using System.Collections.ObjectModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using DucaoIsland.Win.Models;
using DucaoIsland.Win.Services;

namespace DucaoIsland.Win;

public sealed class LyricLine
{
    public string Text { get; set; } = "";
    public Brush Color { get; set; } = Brushes.White;
}

public partial class MainWindow : Window
{
    private const double CollapsedWidth = 300;
    private const double CollapsedHeight = 60;
    private const double ExpandedWidth = 470;
    private const double ExpandedHeight = 520;

    private readonly AppSettings _settings = AppSettings.Load();
    private readonly MediaService _media = new();
    private readonly WeatherService _weather = new();
    private readonly ClipboardService _clip = new();

    private readonly DispatcherTimer _clockTimer = new() { Interval = TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer _mediaTimer = new() { Interval = TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer _weatherTimer;
    private readonly DispatcherTimer _hoverTimer = new() { Interval = TimeSpan.FromMilliseconds(700) };
    private readonly DispatcherTimer _spectrumTimer = new() { Interval = TimeSpan.FromMilliseconds(90) };
    private DispatcherTimer? _animTimer;

    private readonly ObservableCollection<double> _spectrum = new();
    private readonly ObservableCollection<LyricLine> _lyrics = new();
    private bool _expanded;
    private bool _mediaBusy;
    private bool _seeking;
    private bool _volumeReady;
    private bool _spectrumPlaying;
    private double _elapsed;

    private static readonly Brush Accent = new SolidColorBrush(Color.FromRgb(0x8C, 0xB8, 0xFF));
    private static readonly Brush Muted = new SolidColorBrush(Color.FromRgb(0x9A, 0xA0, 0xAA));
    private static readonly Brush Faint = new SolidColorBrush(Color.FromRgb(0x8E, 0x94, 0xA0)) { Opacity = 0.6 };
    private static readonly Brush Snow = new SolidColorBrush(Color.FromRgb(0xE6, 0xE8, 0xEC));

    public MainWindow()
    {
        InitializeComponent();
        _weatherTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(Math.Max(3, _settings.WeatherMinutes)) };

        Width = CollapsedWidth;
        Height = CollapsedHeight;

        Loaded += OnLoaded;
        Closed += (_, _) => SavePosition();

        // 频谱柱：22 根，初始低平
        for (var i = 0; i < 22; i++) _spectrum.Add(3);
        Spectrum.ItemsSource = _spectrum;
        LyricList.ItemsSource = _lyrics;
        _lyrics.Add(new LyricLine { Text = "当前播放源未提供逐行歌词", Color = Faint });

        Root.MouseEnter += (_, _) => { if (!_expanded) _hoverTimer.Start(); };
        Root.MouseLeave += (_, _) =>
        {
            _hoverTimer.Stop();
            if (_expanded) SetExpanded(false);
        };
        _hoverTimer.Tick += (_, _) =>
        {
            _hoverTimer.Stop();
            SetExpanded(true);
        };

        CollapsedView.MouseLeftButtonDown += OnCollapsedMouseDown;

        CollapseBtn.Click += (_, _) => SetExpanded(false);
        TabMusic.Click += (_, _) => SelectTab(0);
        TabWeather.Click += (_, _) => SelectTab(1);
        TabClip.Click += (_, _) => SelectTab(2);
        PrevBtn.Click += async (_, _) => await _media.PreviousAsync();
        NextBtn.Click += async (_, _) => await _media.NextAsync();
        PlayPauseBtn.Click += async (_, _) => await _media.TogglePlayPauseAsync();
        ClearBtn.Click += (_, _) => _clip.Clear();
        ExitMenuItem.Click += (_, _) => Close();
        RefreshWeatherItem.Click += async (_, _) => await PollWeatherAsync();
        ClipList.ItemsSource = _clip.Items;
        ClipList.MouseDoubleClick += (_, _) =>
        {
            if (ClipList.SelectedItem is string text) _clip.Copy(text);
        };

        // 进度条：拖动期间不被轮询覆盖，松手才真正跳转
        SeekSlider.PreviewMouseLeftButtonDown += (_, _) => _seeking = true;
        SeekSlider.PreviewMouseLeftButtonUp += async (_, _) =>
        {
            _seeking = false;
            await _media.SeekAsync(SeekSlider.Value);
        };
        SeekSlider.PreviewMouseRightButtonUp += (_, _) => _seeking = false;
        SeekSlider.ValueChanged += (_, e) =>
        {
            if (_seeking) ElapsedText.Text = Fmt(e.NewValue);
        };

        // 音量条
        _volumeReady = false;
        VolumeSlider.Value = SystemVolume.Get();
        _volumeReady = true;
        VolumeSlider.ValueChanged += (_, e) =>
        {
            if (_volumeReady) SystemVolume.Set(e.NewValue);
        };

        _clockTimer.Tick += (_, _) => TickClock();
        _mediaTimer.Tick += async (_, _) => await PollMediaAsync();
        _weatherTimer.Tick += async (_, _) => await PollWeatherAsync();
        _spectrumTimer.Tick += (_, _) => TickSpectrum();

        SelectTab(0);
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        var area = SystemParameters.WorkArea;
        var x = _settings.X ?? area.Left + (area.Width - Width) / 2;
        var y = _settings.Y ?? area.Top + 8;
        // 上一次的显示器被拔掉时，别把窗口丢到屏幕外
        if (x < area.Left - Width + 48 || x > area.Right - 48 || y < area.Top - 16 || y > area.Bottom - 40)
        {
            x = area.Left + (area.Width - Width) / 2;
            y = area.Top + 8;
        }
        Left = x;
        Top = y;

        TickClock();
        _clockTimer.Start();
        _mediaTimer.Start();
        _weatherTimer.Start();
        _spectrumTimer.Start();
        _ = PollWeatherAsync();
        _ = PollMediaAsync();
    }

    // ── 展开 / 收起 ──

    private void SetExpanded(bool expand)
    {
        if (_expanded == expand) return;
        _expanded = expand;

        var targetW = expand ? ExpandedWidth : CollapsedWidth;
        var targetH = expand ? ExpandedHeight : CollapsedHeight;
        var area = SystemParameters.WorkArea;
        var center = Left + Width / 2;
        var targetLeft = Math.Clamp(Math.Round(center - targetW / 2), area.Left + 8, area.Right - targetW - 8);

        CollapsedView.Visibility = expand ? Visibility.Collapsed : Visibility.Visible;
        ExpandedView.Visibility = expand ? Visibility.Visible : Visibility.Collapsed;
        AnimateWindow(targetW, targetH, targetLeft);
    }

    /// <summary>
    /// 窗口尺寸自己插值，不走 WPF 动画：透明窗口在动画里更容易出现内容没跟上窗口的残影。
    /// </summary>
    private void AnimateWindow(double targetW, double targetH, double targetLeft)
    {
        _animTimer?.Stop();
        var w0 = Width;
        var h0 = Height;
        var l0 = Left;
        var started = DateTime.UtcNow;
        var duration = TimeSpan.FromMilliseconds(180);

        DispatcherTimer? timer = null;
        timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(16) };
        _animTimer = timer;
        timer.Tick += (_, _) =>
        {
            var p = Math.Min(1, (DateTime.UtcNow - started).TotalMilliseconds / duration.TotalMilliseconds);
            var e = 1 - Math.Pow(1 - p, 3);
            Width = w0 + (targetW - w0) * e;
            Height = h0 + (targetH - h0) * e;
            Left = l0 + (targetLeft - l0) * e;
            if (p >= 1)
            {
                Width = targetW;
                Height = targetH;
                Left = targetLeft;
                timer?.Stop();
                _animTimer = null;
            }
        };
        timer.Start();
    }

    // ── 拖动 / 点击 ──

    private void OnCollapsedMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount != 1) return;
        var before = new Point(Left, Top);
        try { DragMove(); } catch { return; }
        var moved = Math.Abs(Left - before.X) > 1 || Math.Abs(Top - before.Y) > 1;
        if (moved)
        {
            _hoverTimer.Stop();
            SavePosition();
        }
        else
        {
            SetExpanded(true);
        }
    }

    private void SavePosition()
    {
        _settings.X = Left;
        _settings.Y = Top;
        _settings.Save();
    }

    // ── 页面数据 ──

    private void TickClock()
    {
        ClockText.Text = DateTime.Now.ToString(_settings.ShowSeconds ? "HH:mm:ss" : "HH:mm");
        var power = System.Windows.Forms.SystemInformation.PowerStatus;
        var ratio = power.BatteryLifePercent;
        BatteryText.Text = ratio is >= 0 and <= 1 ? $"{(int)Math.Round(ratio * 100)}%" : "";
    }

    private void TickSpectrum()
    {
        if (!_spectrumPlaying)
        {
            for (var i = 0; i < _spectrum.Count; i++) _spectrum[i] = 3;
            return;
        }
        var t = (DateTime.UtcNow - _epoch).TotalSeconds;
        for (var i = 0; i < _spectrum.Count; i++)
        {
            var b = Math.Sin(t * 3.1 + i * 0.55);
            var w = Math.Sin(t * 5.7 + i * 1.13);
            var level = 0.25 + 0.75 * Math.Abs(0.6 * b + 0.4 * w);
            _spectrum[i] = 4 + 26 * level;
        }
    }
    private static readonly DateTime _epoch = DateTime.UtcNow;

    private async Task PollMediaAsync()
    {
        if (_mediaBusy) return;
        _mediaBusy = true;
        try
        {
            var snap = await _media.PollAsync();
            var title = string.IsNullOrWhiteSpace(snap.Title) ? "没有正在播放的音乐" : snap.Title;
            MusicTitle.Text = title;
            MusicArtist.Text = string.IsNullOrWhiteSpace(snap.Artist)
                ? (snap.HasTrack ? "系统正在播放" : "打开音乐 App 即可接管")
                : snap.Artist;
            MusicAlbum.Text = snap.Album;
            TrackText.Text = string.IsNullOrWhiteSpace(snap.Title) ? "" : snap.Title;
            PlayPauseBtn.Content = snap.Playing ? "⏸" : "▶";
            MiniMusicIcon.Text = snap.Playing ? "♫" : "♪";
            _spectrumPlaying = snap.Playing;

            // 封面
            if (snap.Artwork is not null)
            {
                ArtworkImage.Source = snap.Artwork;
                ArtworkImage.Visibility = Visibility.Visible;
            }
            else
            {
                ArtworkImage.Source = null;
                ArtworkImage.Visibility = Visibility.Collapsed;
            }

            // 进度
            _elapsed = snap.Position;
            var max = snap.Duration > 0 ? snap.Duration : 1;
            if (!_seeking)
            {
                SeekSlider.Maximum = max;
                SeekSlider.Value = Math.Clamp(snap.Position, 0, max);
            }
            ElapsedText.Text = Fmt(_seeking ? SeekSlider.Value : _elapsed);
            DurationText.Text = snap.Duration > 0 ? Fmt(snap.Duration) : "--:--";
        }
        finally
        {
            _mediaBusy = false;
        }
    }

    private async Task PollWeatherAsync()
    {
        var snap = await _weather.FetchAsync();
        if (snap is null) return;

        WeatherText.Text = $"{Math.Round(snap.Temp)}°";
        CityText.Text = string.IsNullOrWhiteSpace(snap.City) ? "天气" : snap.City;
        TempText.Text = $"{Math.Round(snap.Temp)}°";
        DescText.Text = snap.Desc;

        DaysPanel.Children.Clear();
        foreach (var day in snap.Days)
        {
            var row = new Grid { Margin = new Thickness(0, 0, 0, 12) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(58) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var label = new TextBlock { Text = day.Label, Foreground = Snow, FontSize = 13 };
            var desc = new TextBlock { Text = day.Desc, Foreground = Muted, FontSize = 13 };
            Grid.SetColumn(desc, 1);
            var range = new TextBlock
            {
                Text = $"{Math.Round(day.Min)}° / {Math.Round(day.Max)}°",
                Foreground = Snow,
                FontSize = 13
            };
            Grid.SetColumn(range, 3);

            row.Children.Add(label);
            row.Children.Add(desc);
            row.Children.Add(range);
            DaysPanel.Children.Add(row);
        }
    }

    private void SelectTab(int index)
    {
        MusicPanel.Visibility = index == 0 ? Visibility.Visible : Visibility.Collapsed;
        WeatherPanel.Visibility = index == 1 ? Visibility.Visible : Visibility.Collapsed;
        ClipPanel.Visibility = index == 2 ? Visibility.Visible : Visibility.Collapsed;

        var tabs = new[] { TabMusic, TabWeather, TabClip };
        for (var i = 0; i < tabs.Length; i++)
        {
            tabs[i].Foreground = i == index ? Accent : Muted;
            tabs[i].Background = i == index
                ? new SolidColorBrush(Color.FromArgb(0x24, 0x8C, 0xB8, 0xFF))
                : Brushes.Transparent;
        }
    }

    private static string Fmt(double seconds)
    {
        if (!double.IsFinite(seconds) || seconds <= 0) return "0:00";
        var total = (int)Math.Round(seconds);
        return $"{total / 60}:{total % 60:00}";
    }
}
