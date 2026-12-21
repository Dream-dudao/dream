using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace DucaoIsland.Win.Services;

public sealed record MediaSnapshot(
    string Title, string Artist, string Album, bool Playing, bool HasTrack,
    double Position, double Duration, ImageSource? Artwork);

/// <summary>
/// 走 Windows 的 SMTC（System Media Transport Controls），和系统媒体浮层看到的是同一份信息。
/// 除标题/歌手外，还读时间轴（当前进度/总时长）与媒体封面。
/// </summary>
public sealed class MediaService
{
    private GlobalSystemMediaTransportControlsSessionManager? _manager;

    // 封面只在歌曲切换时解码一次，避免每 2 秒重复读文件/创建对象。
    private string _artKey = "";
    private ImageSource? _art;

    private async Task<GlobalSystemMediaTransportControlsSession?> SessionAsync()
    {
        try
        {
            _manager ??= await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            return _manager.GetCurrentSession();
        }
        catch
        {
            return null;
        }
    }

    public async Task<MediaSnapshot> PollAsync()
    {
        var session = await SessionAsync();
        if (session is null) return new MediaSnapshot("", "", "", false, false, 0, 0, null);
        try
        {
            var props = await session.TryGetMediaPropertiesAsync();
            var info = session.GetPlaybackInfo();
            var playing = info?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            var title = props?.Title ?? "";
            var artist = props?.Artist ?? "";
            var album = props?.AlbumTitle ?? "";

            // 时间轴：部分直播/电台流没有 StartTime/EndTime，此时只有 Position 可用。
            double position = 0, duration = 0;
            try
            {
                var tl = session.GetTimelineProperties();
                if (tl is not null)
                {
                    if (tl.Position is { } p) position = p.TotalSeconds;
                    if (tl.StartTime is { } st && tl.EndTime is { } et && et > st)
                        duration = (et - st).TotalSeconds;
                }
            }
            catch { /* 没有时间轴的媒体保持 0 */ }

            var artwork = await ArtworkAsync(props?.Thumbnail, title + "\u0000" + artist);

            return new MediaSnapshot(title, artist, album, playing,
                !string.IsNullOrWhiteSpace(title), position, duration, artwork);
        }
        catch
        {
            return new MediaSnapshot("", "", "", false, false, 0, 0, null);
        }
    }

    private async Task<ImageSource?> ArtworkAsync(IRandomAccessStreamReference? thumb, string key)
    {
        if (thumb is null) return null;
        if (key == _artKey) return _art;
        _artKey = key;
        _art = null;
        try
        {
            using var stream = await thumb.OpenReadAsync();
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.StreamSource = stream.AsStream();
            bmp.EndInit();
            bmp.Freeze();
            _art = bmp;
        }
        catch { /* 封面读不出来就退回占位图 */ }
        return _art;
    }

    public async Task TogglePlayPauseAsync()
    {
        try
        {
            var session = await SessionAsync();
            if (session is not null) await session.TryTogglePlayPauseAsync();
        }
        catch { }
    }

    public async Task NextAsync()
    {
        try
        {
            var session = await SessionAsync();
            if (session is not null) await session.TrySkipNextAsync();
        }
        catch { }
    }

    public async Task PreviousAsync()
    {
        try
        {
            var session = await SessionAsync();
            if (session is not null) await session.TrySkipPreviousAsync();
        }
        catch { }
    }

    public async Task SeekAsync(double seconds)
    {
        try
        {
            var session = await SessionAsync();
            if (session is not null)
                await session.TryChangePlaybackPositionAsync(TimeSpan.FromSeconds(Math.Max(0, seconds)).Ticks);
        }
        catch { /* 某些源不支持跳转，忽略 */ }
    }
}

/// <summary>
/// 系统输出音量：走 winmm 的 wave 音量接口，无需额外依赖，读/写都稳定。
/// </summary>
public static class SystemVolume
{
    [DllImport("winmm.dll")]
    private static extern uint waveOutGetVolume(IntPtr hwo, out uint volume);

    [DllImport("winmm.dll")]
    private static extern uint waveOutSetVolume(IntPtr hwo, uint volume);

    public static double Get()
    {
        try
        {
            waveOutGetVolume(IntPtr.Zero, out var v);
            // 高低 16 位分别是左右声道，取平均。
            var left = v & 0xFFFF;
            var right = (v >> 16) & 0xFFFF;
            return ((left + right) / 2.0) / 0xFFFF;
        }
        catch { return 0.6; }
    }

    public static void Set(double value)
    {
        try
        {
            var v = (uint)Math.Clamp(Math.Round(value * 0xFFFF), 0, 0xFFFF);
            waveOutSetVolume(IntPtr.Zero, v | (v << 16));
        }
        catch { }
    }
}
