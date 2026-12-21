using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows;
using NAudio.Wave;
using SharpDX;
using SharpDX.MediaFoundation;

namespace DucaoIsland.Win.Services;

/// <summary>
/// 屏幕录制：GDI 抓屏 + WASAPI 系统声音 + Media Foundation SinkWriter 写 MP4。
/// 关键设计（来自 macOS 端踩坑）：
/// - 视频时间戳按 wall clock 生成，不按帧号。帧率抖动时才不会音画错位/尾部黑屏。
/// - 暂停时长从时间戳里扣掉，恢复后音画继续对齐。
/// - 只有真正写进去的帧才推进时间戳；被缓冲挡下的帧不占时间轴。
/// - 宽高偶数化，H264 要求；码率按像素数×帧率缩放。
/// - 单一录制循环线程，音视频 sample 都从该线程写出，SinkWriter 非线程安全。
/// </summary>
internal sealed class RecorderService : IDisposable
{
    private static RecorderService? _instance;
    public static RecorderService Instance => _instance ??= new RecorderService();

    private readonly object _gate = new();
    private readonly object _writeLock = new(); // 保护 SinkWriter 写/收尾，避免采集线程与收尾线程并发写
    private SinkWriter? _writer;
    private WasapiLoopbackCapture? _loopback;
    private Thread? _captureThread;
    private CancellationTokenSource? _cts;

    private int _vStream = -1;
    private int _aStream = -1;
    private int _width;
    private int _height;
    private int _fps = 30;
    private bool _withAudio = true;
    private int _audioRate = 48000;
    private short _audioChannels = 2;

    // 采集格式：loopback 可能是 16bit PCM 或 IEEE float，统一转成 16bit PCM 喂 SinkWriter
    private bool _audioIsFloat;

    private long _ticksAtStart;          // Stopwatch 基准
    private long _pausedTicks;           // 累计暂停时长（Stopwatch ticks）
    private long? _pauseBegan;           // 本段暂停开始时刻
    private long _lastVideo100ns;        // 上一个成功写入的视频时间戳（100ns）
    private long _lastAudio100ns;        // 音频累计采样对应的时间戳
    private long _audioFramesWritten;    // 已写入的音频帧数
    private long _videoFramesWritten;
    private long _fileStartBytes;

    // 自检用：finalize 完成信号（成功/失败都置位），供 --selftest 等待 MP4 写完再退出
    private readonly ManualResetEventSlim _finalizeDone = new(false);

    private bool _recording;
    private bool _paused;
    private string? _outPath;

    // 音频 sample 队列：WASAPI 回调线程收，采集线程写，避免跨线程调用 SinkWriter
    private readonly ConcurrentQueue<byte[]> _audioQueue = new();

    public bool IsRecording { get { lock (_gate) return _recording; } }
    public bool IsPaused { get { lock (_gate) return _paused; } }
    public string? LastFile { get; private set; }
    public string? LastError { get; private set; }
    public string? StatusNote { get; private set; }
    public long VideoFramesWritten => _videoFramesWritten;
    public long AudioFramesWritten => _audioFramesWritten;

    /// <summary>开始录制。width/height 为 0 表示跟随主屏；targetHeight>0 时按宽度等比缩放到该高度。</summary>
    public bool Start(int fps, int targetHeight, bool withAudio, bool withCursor)
    {
        lock (_gate)
        {
            if (_recording) return false;
            LastError = null;
            StatusNote = null;
        }
        _finalizeDone.Reset();

        try
        {
            MediaManager.Startup();

            var bounds = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
            int srcW = bounds.Width, srcH = bounds.Height;
            int w = srcW, h = srcH;
            if (targetHeight > 0 && targetHeight < srcH)
            {
                double aspect = (double)srcW / Math.Max(1, srcH);
                h = targetHeight;
                w = (int)Math.Round(h * aspect);
            }
            if (w % 2 != 0) w += 1;
            if (h % 2 != 0) h += 1;
            _width = w;
            _height = h;
            _fps = Math.Max(1, Math.Min(60, fps));
            _withAudio = withAudio;

            var dir = Paths.Dir("recordings");
            var file = Path.Combine(dir, "督导录屏 " + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".mp4");
            _outPath = file;

            double pixels = (double)w * h;
            double quality = 0.10;
            long bitrate = (long)(pixels * _fps * quality);
            bitrate = Math.Max(1_500_000, Math.Min(40_000_000, bitrate));

            // 容器类型由 .mp4 扩展名决定，无需显式设置 TranscodeContainerType
            var attrs = new MediaAttributes();
            // 关键：SinkWriter 默认按实时速率节流 WriteSample，会导致收尾慢到接近录制时长。
            // 禁用后写入全速进行，finalize 从近 1 分钟降到几秒。
            attrs.Set(SinkWriterAttributeKeys.DisableThrottling, 1);
            Try.Log("REC step: CreateSinkWriterFromURL (throttling off)");
            _writer = MediaFactory.CreateSinkWriterFromURL(file, null, attrs);

            // ---- 视频：输入 RGB32，输出 H264 ----
            // MFVideoInterlace_Progressive = 2；RGB32 输入必须显式给 DefaultStride，
            // 否则 SetInputMediaType 报 MF_E_INVALIDMEDIATYPE (0xC00D36B4)。
            using (var outType = new MediaType())
            {
                outType.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Video);
                outType.Set(MediaTypeAttributeKeys.Subtype, VideoFormatGuids.H264);
                outType.Set(MediaTypeAttributeKeys.FrameSize, PackSize(w, h));
                outType.Set(MediaTypeAttributeKeys.FrameRate, PackRatio(_fps, 1));
                outType.Set(MediaTypeAttributeKeys.InterlaceMode, 2);
                outType.Set(MediaTypeAttributeKeys.AvgBitrate, (int)Math.Min(int.MaxValue, bitrate));
                Try.Log("REC step: AddStream H264 out");
                _writer.AddStream(outType, out _vStream);
            }
            using (var inType = new MediaType())
            {
                inType.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Video);
                inType.Set(MediaTypeAttributeKeys.Subtype, VideoFormatGuids.Rgb32);
                inType.Set(MediaTypeAttributeKeys.FrameSize, PackSize(w, h));
                inType.Set(MediaTypeAttributeKeys.FrameRate, PackRatio(_fps, 1));
                inType.Set(MediaTypeAttributeKeys.InterlaceMode, 2);
                inType.Set(MediaTypeAttributeKeys.DefaultStride, w * 4);
                Try.Log("REC step: SetInputMediaType RGB32 in stride=" + (w * 4));
                _writer.SetInputMediaType(_vStream, inType, null);
            }
            Try.Log("REC step: video types OK");

            // ---- 系统声音设备：先探测真实采样率/声道，writer 必须按这个格式建音频流 ----
            // （若先用硬编码 48000 建流、再用 loopback 真实 rate 写样本，会导致声音变速/变调）
            if (_withAudio)
            {
                _loopback = new WasapiLoopbackCapture();
                var wf = _loopback.WaveFormat;
                _audioRate = wf.SampleRate;
                _audioChannels = (short)wf.Channels;
                _audioIsFloat = wf.Encoding == WaveFormatEncoding.IeeeFloat || wf.BitsPerSample == 32;
            }

            // ---- 音频：输入 PCM 16bit，输出 AAC ----
            if (_withAudio)
            {
                using (var aOut = new MediaType())
                {
                    aOut.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Audio);
                    aOut.Set(MediaTypeAttributeKeys.Subtype, AudioFormatGuids.Aac);
                    aOut.Set(MediaTypeAttributeKeys.AudioNumChannels, _audioChannels);
                    aOut.Set(MediaTypeAttributeKeys.AudioSamplesPerSecond, _audioRate);
                    aOut.Set(MediaTypeAttributeKeys.AudioBitsPerSample, 16);
                    // AAC 输出的 AvgBytesPerSecond 是「编码后码率」，MF 只接受 12000/16000/20000/24000。
                    // 填 PCM 的 _audioRate*ch*2 (192000) 会让 SetInputMediaType 报 0xC00D36B4。
                    aOut.Set(MediaTypeAttributeKeys.AudioAvgBytesPerSecond, 16000);
                    _writer.AddStream(aOut, out _aStream);
                }
                using (var aIn = new MediaType())
                {
                    aIn.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Audio);
                    aIn.Set(MediaTypeAttributeKeys.Subtype, AudioFormatGuids.Pcm);
                    aIn.Set(MediaTypeAttributeKeys.AudioNumChannels, _audioChannels);
                    aIn.Set(MediaTypeAttributeKeys.AudioSamplesPerSecond, _audioRate);
                    aIn.Set(MediaTypeAttributeKeys.AudioBitsPerSample, 16);
                    aIn.Set(MediaTypeAttributeKeys.AudioAvgBytesPerSecond, _audioRate * _audioChannels * 2);
                    _writer.SetInputMediaType(_aStream, aIn, null);
                }
            }

            _writer.BeginWriting();

            // ---- 启动系统声音采集（放在 BeginWriting 之后，避免数据早于 writer 就绪）----
            if (_withAudio)
            {
                _loopback!.DataAvailable += OnAudioData;
                _loopback.StartRecording();
            }

            // ---- 状态基准 ----
            _ticksAtStart = Stopwatch.GetTimestamp();
            _pausedTicks = 0;
            _pauseBegan = null;
            _lastVideo100ns = 0;
            _lastAudio100ns = 0;
            _audioFramesWritten = 0;
            _videoFramesWritten = 0;
            try { _fileStartBytes = new FileInfo(file).Length; } catch { _fileStartBytes = 0; }
            _audioQueue.Clear();

            lock (_gate)
            {
                _recording = true;
                _paused = false;
                LastFile = file;
            }

            _cts = new CancellationTokenSource();
            _captureThread = new Thread(() => CaptureLoop(_cts.Token, withCursor)) { IsBackground = true };
            _captureThread.Start();

            Try.Log($"REC start file={Path.GetFileName(file)} {w}x{h} fps={_fps} audio={_withAudio} rate={_audioRate} ch={_audioChannels} float={_audioIsFloat} bitrate={bitrate}");
            return true;
        }
        catch (Exception ex)
        {
            lock (_gate) { _recording = false; LastError = "录屏起不来：" + ex.Message; }
            Try.Log("REC start FATAL: " + ex);
            Cleanup();
            return false;
        }
    }

    private void OnAudioData(object? sender, WaveInEventArgs e)
    {
        if (e.BytesRecorded <= 0) return;
        // 暂停期间丢弃音频：否则恢复后队列里积压的暂停段音频会集中写出，造成音画错位
        if (IsPaused) return;
        byte[] pcm;
        if (_audioIsFloat)
        {
            // IEEE float -> 16bit PCM
            int samples = e.BytesRecorded / 4;
            pcm = new byte[samples * 2];
            for (int i = 0; i < samples; i++)
            {
                float f = BitConverter.ToSingle(e.Buffer, i * 4);
                if (f > 1f) f = 1f; if (f < -1f) f = -1f;
                short s = (short)Math.Round(f * 32767f);
                BitConverter.GetBytes(s).CopyTo(pcm, i * 2);
            }
        }
        else
        {
            pcm = new byte[e.BytesRecorded];
            Array.Copy(e.Buffer, pcm, e.BytesRecorded);
        }
        _audioQueue.Enqueue(pcm);
    }

    private void CaptureLoop(CancellationToken token, bool withCursor)
    {
        var sw = Stopwatch.StartNew();
        long nextFrame = 0;
        long frameIntervalTicks = Stopwatch.Frequency / _fps;
        int stride = _width * 4;
        byte[]? prevFrame = null;

        try
        {
            while (!token.IsCancellationRequested)
            {
                if (IsPaused)
                {
                    Thread.Sleep(20);
                    nextFrame = sw.ElapsedTicks; // 恢复后重新对齐节奏
                    continue;
                }

                long now = sw.ElapsedTicks;
                if (now < nextFrame)
                {
                    Thread.Sleep(1);
                    continue;
                }
                // 跳帧：落后太多时只写当前帧，不追帧（避免时间轴膨胀）
                nextFrame = now + frameIntervalTicks;
                if (nextFrame < sw.ElapsedTicks) nextFrame = sw.ElapsedTicks + frameIntervalTicks;

                var frame = GrabFrame(stride);
                if (frame is not null)
                {
                    prevFrame = frame;
                    WriteVideoFrame(frame, stride);
                }
                DrainAudio();

                // 看门狗：>5 秒没写出任何视频帧就自动保存
                if (_videoFramesWritten > 3 && _lastVideo100ns > 0)
                {
                    long secSince = (long)((EffectiveElapsedTicks()) / (double)Stopwatch.Frequency);
                    long videoSec = _lastVideo100ns / 10_000_000L;
                    if (secSince - videoSec > 5)
                    {
                        Try.Log("REC video stalled, auto save");
                        StatusNote = "画面采集中断，已自动保存已录到的部分。";
                        System.Windows.Application.Current.Dispatcher.Invoke(() => Stop());
                        break;
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Try.Log("REC capture loop FATAL: " + ex);
            System.Windows.Application.Current.Dispatcher.Invoke(() =>
            {
                LastError = "录制中断：" + ex.Message;
                Stop();
            });
        }
        finally
        {
            _ = prevFrame;
        }
    }

    /// <summary>抓主屏一帧，返回自下而上的 BGRA(RGB32) 像素。GDI DIB 天然是 bottom-up BGRA，正好匹配 RGB32 输入。</summary>
    private byte[]? GrabFrame(int stride)
    {
        var bmp = new System.Drawing.Bitmap(_width, _height, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        try
        {
            using (var g = System.Drawing.Graphics.FromImage(bmp))
            {
                g.CopyFromScreen(0, 0, 0, 0, new System.Drawing.Size(_width, _height),
                    System.Drawing.CopyPixelOperation.SourceCopy);
            }
            var rect = new System.Drawing.Rectangle(0, 0, _width, _height);
            var data = bmp.LockBits(rect, System.Drawing.Imaging.ImageLockMode.ReadOnly,
                System.Drawing.Imaging.PixelFormat.Format32bppArgb);
            try
            {
                if (data.Stride != stride) stride = data.Stride;
                var buf = new byte[stride * _height];
                System.Runtime.InteropServices.Marshal.Copy(data.Scan0, buf, 0, buf.Length);
                return buf;
            }
            finally { bmp.UnlockBits(data); }
        }
        catch (Exception ex)
        {
            Try.Log("REC grab frame: " + ex.Message);
            return null;
        }
        finally { bmp.Dispose(); }
    }

    private void WriteVideoFrame(byte[] pixels, int stride)
    {
        if (_writer is null) return;
        long pts100ns = WallClock100ns();
        long step = 10_000_000L / _fps;
        if (pts100ns <= _lastVideo100ns) pts100ns = _lastVideo100ns + step;

        lock (_writeLock)
        try
        {
            using var sample = MediaFactory.CreateSample();
            sample.SampleTime = pts100ns;
            sample.SampleDuration = step;
            using var buffer = MediaFactory.CreateMemoryBuffer(pixels.Length);
            var dest = buffer.Lock(out _, out _);
            System.Runtime.InteropServices.Marshal.Copy(pixels, 0, dest, pixels.Length);
            buffer.Unlock();
            buffer.CurrentLength = pixels.Length;
            sample.AddBuffer(buffer);
            _writer.WriteSample(_vStream, sample);
            _lastVideo100ns = pts100ns; // 只有成功写入才推进
            _videoFramesWritten++;
        }
        catch (Exception ex)
        {
            Try.Log("REC write video: " + ex.Message);
        }
    }

    private void DrainAudio()
    {
        if (_writer is null || _aStream < 0) return;
        lock (_writeLock)
        while (_audioQueue.TryDequeue(out var pcm))
        {
            if (pcm.Length == 0) continue;
            // pcm 是交错 16bit：pcm.Length/2 是所有声道的采样点总数，
            // 单声道帧数要再除以声道数，否则立体声时长会被算成 2 倍（音画错位）。
            int frames = pcm.Length / 2 / Math.Max(1, (int)_audioChannels);
            long dur = (long)((double)frames / _audioRate * 10_000_000.0);
            long pts = _lastAudio100ns;
            try
            {
                using var sample = MediaFactory.CreateSample();
                sample.SampleTime = pts;
                sample.SampleDuration = dur;
                using var buffer = MediaFactory.CreateMemoryBuffer(pcm.Length);
                var dest = buffer.Lock(out _, out _);
                System.Runtime.InteropServices.Marshal.Copy(pcm, 0, dest, pcm.Length);
                buffer.Unlock();
                buffer.CurrentLength = pcm.Length;
                sample.AddBuffer(buffer);
                _writer.WriteSample(_aStream, sample);
                _lastAudio100ns = pts + dur;
                _audioFramesWritten += frames;
            }
            catch (Exception ex)
            {
                Try.Log("REC write audio: " + ex.Message);
            }
        }
    }

    /// <summary>按真实经过时间 - 累计暂停 生成视频时间戳（100ns），与音轨对齐。</summary>
    private long WallClock100ns()
    {
        long elapsed = EffectiveElapsedTicks();
        return (long)((double)elapsed / Stopwatch.Frequency * 10_000_000.0);
    }

    private long EffectiveElapsedTicks()
    {
        long paused = _pausedTicks;
        if (_pauseBegan.HasValue) paused += Stopwatch.GetTimestamp() - _pauseBegan.Value;
        long elapsed = Stopwatch.GetTimestamp() - _ticksAtStart - paused;
        return Math.Max(0, elapsed);
    }

    public void TogglePause()
    {
        lock (_gate)
        {
            if (!_recording) return;
            if (_paused)
            {
                if (_pauseBegan.HasValue)
                    _pausedTicks += Stopwatch.GetTimestamp() - _pauseBegan.Value;
                _pauseBegan = null;
                _paused = false;
                // 恢复时把音轨时间戳拉到与视频同一时刻，防暂停期间音轨滞后
                _lastAudio100ns = WallClock100ns();
            }
            else
            {
                _pauseBegan = Stopwatch.GetTimestamp();
                _paused = true;
            }
        }
    }

    /// <summary>停止并收尾。在 UI 线程调用，内部把 finalize 放到工作线程避免卡界面。</summary>
    public void Stop()
    {
        bool wasRecording;
        lock (_gate)
        {
            if (!_recording) return;
            _recording = false;
            wasRecording = true;
            if (_pauseBegan.HasValue)
            {
                _pausedTicks += Stopwatch.GetTimestamp() - _pauseBegan.Value;
                _pauseBegan = null;
            }
        }
        if (!wasRecording) return;

        _cts?.Cancel();
        try { _loopback?.StopRecording(); } catch { }

        var writer = _writer;
        var file = _outPath;
        Task.Run(() =>
        {
            // 等采集线程退出，保证所有 sample 都写完
            Try.Log("REC fin 1/4: join capture");
            try { _captureThread?.Join(2000); } catch { }
            Try.Log("REC fin 2/4: drain audio");
            try { DrainAudio(); } catch { }
            bool ok = false;
            Try.Log("REC fin 3/4: finalize writer");
            try
            {
                if (writer is not null)
                {
                    lock (_writeLock)
                    {
                        FinalizeWriter(writer);
                        writer.Dispose();
                    }
                    ok = true;
                }
            }
            catch (Exception ex)
            {
                Try.Log("REC finalize: " + ex.Message);
            }
            Try.Log("REC fin 4/4: finalize done ok=" + ok);
            long size = 0;
            try { if (file is not null) size = new FileInfo(file).Length; } catch { }

            bool hadVideo = _videoFramesWritten > 0;
            if (!ok || !hadVideo || size < 4096)
            {
                if (file is not null) try { File.Delete(file); } catch { }
                System.Windows.Application.Current.Dispatcher.Invoke(() =>
                {
                    LastError = ok
                        ? "没捕获到画面，空文件已删除。请至少录 1~2 秒再停止。"
                        : "这次没录成（写入未完成），原文件已清理，请重试一次。";
                    StatusNote = null;
                    Cleanup();
                });
                _finalizeDone.Set();
                return;
            }

            System.Windows.Application.Current.Dispatcher.Invoke(() =>
            {
                LastFile = file;
                StatusNote = "录制已保存：" + Path.GetFileName(file) + "（" + (size / 1024 / 1024) + " MB）";
                Try.Log($"REC done file={Path.GetFileName(file)} size={size} vframes={_videoFramesWritten} aframes={_audioFramesWritten}");
                Cleanup();
                NativeNotify.Show("督导录屏", "已保存 " + Path.GetFileName(file));
            });
            _finalizeDone.Set();
        });
    }

    /// <summary>
    /// SinkWriter 的 IMFSinkWriter::Finalize 在不同 SharpDX 版本里导出名不同
    /// （Finalize / Finalize_），且 Finalize 与 object.Finalize 冲突。用反射按名调用，
    /// 找不到就依赖 Dispose() 走 COM 释放时自动 finalize。
    /// </summary>
    private static void FinalizeWriter(SinkWriter writer)
    {
        var t = writer.GetType();
        foreach (var name in new[] { "Finalize_", "Finalize" })
        {
            var m = t.GetMethod(name, System.Reflection.BindingFlags.Instance |
                                      System.Reflection.BindingFlags.Public |
                                      System.Reflection.BindingFlags.NonPublic,
                                null, Type.EmptyTypes, null);
            if (m is not null)
            {
                try { m.Invoke(writer, null); } catch { }
                return;
            }
        }
    }

    private void Cleanup()
    {
        _loopback?.Dispose();
        _loopback = null;
        _writer = null;
        _captureThread = null;
        _cts?.Dispose();
        _cts = null;
        _audioQueue.Clear();
        _paused = false;
        try { MediaManager.Shutdown(); } catch { }
    }

    // MF 属性打包：FRAME_SIZE = (width<<32)|height；FRAME_RATE = (num<<32)|den
    private static long PackSize(int w, int h) => ((long)w << 32) | (uint)h;
    private static long PackRatio(long num, long den) => (num << 32) | (uint)den;

    /// <summary>等待最近一次 Stop 的 finalize 完成（成功或失败都返回）。用于自检模式。</summary>
    public bool WaitFinalized(int timeoutMs)
    {
        try { return _finalizeDone.Wait(timeoutMs); }
        catch { return false; }
    }

    public void Dispose()
    {
        if (IsRecording) Stop();
        Cleanup();
    }
}
