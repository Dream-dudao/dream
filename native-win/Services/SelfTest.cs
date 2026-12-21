using System;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;

namespace DucaoIsland.Win.Services;

/// <summary>
/// 真机自检：录 6 秒 -> 等 finalize -> 把 MP4 POST 回 Mac 的日志服务 -> 退出。
/// 由 App 检测到 --selftest 参数时调用，不进入托盘/灵动岛等正常 UI 流程。
/// </summary>
internal static class SelfTest
{
    private const string Recv = "http://192.168.246.1:8766/?name=selftest.mp4";
    private const string LogRecv = "http://192.168.246.1:8766/?name=selftest.log";

    private static readonly StringBuilder Log = new();

    private static void W(string m)
    {
        var line = DateTime.Now.ToString("HH:mm:ss") + " " + m;
        Log.AppendLine(line);
        System.Diagnostics.Debug.WriteLine(line);
        Try.Log("SELFTEST " + m);
    }

    private static void Post(string url, byte[] body, string contentType)
    {
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.Method = "POST";
        req.Timeout = 20000;
        req.ContentLength = body.Length;
        req.ContentType = contentType;
        using (var s = req.GetRequestStream()) s.Write(body, 0, body.Length);
        using (var resp = (HttpWebResponse)req.GetResponse()) resp.Close();
    }

    private static void FlushLog()
    {
        try { Post(LogRecv, Encoding.UTF8.GetBytes(Log.ToString()), "text/plain"); }
        catch { }
        // 把 native.log 尾部（含 REC step 细粒度诊断）一并传回，便于定位失败步骤
        try
        {
            var nl = Paths.File("native.log");
            if (File.Exists(nl))
            {
                var lines = File.ReadAllLines(nl);
                int start = Math.Max(0, lines.Length - 60);
                var tail = string.Join(Environment.NewLine, lines, start, lines.Length - start);
                if (tail.Length > 0)
                    Post("http://192.168.246.1:8766/?name=selftest_native.log",
                         Encoding.UTF8.GetBytes(tail), "text/plain");
            }
        }
        catch { }
    }

    /// <summary>440Hz 正弦波，16bit PCM 立体声，实现 IWaveProvider 供 WaveOutEvent 播放。</summary>
    private sealed class ToneProvider : NAudio.Wave.IWaveProvider
    {
        private double _phase;
        public NAudio.Wave.WaveFormat WaveFormat { get; } = new NAudio.Wave.WaveFormat(48000, 16, 2);

        public int Read(byte[] buffer, int offset, int count)
        {
            // 16bit 立体声：每帧 4 字节
            int frames = count / 4;
            for (int i = 0; i < frames; i++)
            {
                short v = (short)(Math.Sin(_phase) * 0.25 * short.MaxValue);
                _phase += 2.0 * Math.PI * 440.0 / 48000.0;
                if (_phase >= 2.0 * Math.PI) _phase -= 2.0 * Math.PI;
                int p = offset + i * 4;
                buffer[p] = (byte)(v & 0xFF);
                buffer[p + 1] = (byte)((v >> 8) & 0xFF);
                buffer[p + 2] = buffer[p];
                buffer[p + 3] = buffer[p + 1];
            }
            return frames * 4;
        }
    }

    public static void Run(Action done)
    {
        W("=== SELFTEST START ===");
        W("os=" + Environment.OSVersion.VersionString);

        var rec = RecorderService.Instance;
        bool started = rec.Start(fps: 24, targetHeight: 480, withAudio: true, withCursor: false);
        W("recorder.Start(audio=true)=" + started + " err=" + (rec.LastError ?? "none"));

        // 播放 440Hz 测试音，让 WASAPI loopback 有真实数据可采（虚拟机默认无声源，否则 aframes=0）
        NAudio.Wave.WaveOutEvent? toneOut = null;
        if (started)
        {
            try
            {
                toneOut = new NAudio.Wave.WaveOutEvent();
                toneOut.Init(new ToneProvider());
                toneOut.Play();
                W("test tone ON (440Hz sin, for loopback)");
            }
            catch (Exception ex) { W("test tone unavailable: " + ex.Message); }
        }
        if (!started)
        {
            // 虚拟机可能没有音频设备：降级为无声音录制，至少验证画面链路
            W("retry without audio...");
            started = rec.Start(fps: 24, targetHeight: 480, withAudio: false, withCursor: false);
            W("recorder.Start(audio=false)=" + started + " err=" + (rec.LastError ?? "none"));
        }
        if (!started)
        {
            W("SELFTEST FAIL: recorder did not start");
            FlushLog();
            done();
            return;
        }

        // 录 6 秒后停止（用 Dispatcher 定时，保持 UI 线程 alive）
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
        EventHandler? handler = null;
        handler = async (_, _) =>
        {
            timer.Tick -= handler;
            timer.Stop();
            W("6s elapsed, stopping recorder");
            try { toneOut?.Stop(); toneOut?.Dispose(); } catch { }
            var stopAt = DateTime.Now;
            rec.Stop();

            bool finalized = await Task.Run(() => rec.WaitFinalized(60000));
            W("finalized=" + finalized + " finalizeSec=" + (DateTime.Now - stopAt).TotalSeconds.ToString("F1"));

            var file = rec.LastFile;
            W("LastFile=" + (file ?? "null"));
            W("LastError=" + (rec.LastError ?? "none"));

            if (finalized && !string.IsNullOrEmpty(file) && File.Exists(file))
            {
                long size = new FileInfo(file).Length;
                W("mp4 size=" + size + " bytes");
                W("frames v=" + rec.VideoFramesWritten + " a=" + rec.AudioFramesWritten);
                bool uploaded = Upload(file);
                W("upload=" + uploaded);
                W(uploaded && size > 8192 ? "=== SELFTEST PASS ===" : "=== SELFTEST FAIL: bad file/upload ===");
            }
            else
            {
                W("=== SELFTEST FAIL: no file ===");
            }

            FlushLog();
            // 给回传一点时间再退出
            var exitTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            EventHandler? eh = null;
            eh = (_, _) => { exitTimer.Tick -= eh; exitTimer.Stop(); done(); };
            exitTimer.Tick += eh;
            exitTimer.Start();
        };
        timer.Tick += handler;
        timer.Start();
    }

    private static bool Upload(string file)
    {
        try
        {
            var bytes = File.ReadAllBytes(file);
            var req = (HttpWebRequest)WebRequest.Create(Recv);
            req.Method = "POST";
            req.Timeout = 120000;
            req.ContentLength = bytes.Length;
            req.ContentType = "application/octet-stream";
            using (var s = req.GetRequestStream())
            {
                // 分块写，避免一次性大缓冲
                const int chunk = 65536;
                for (int i = 0; i < bytes.Length; i += chunk)
                    s.Write(bytes, i, Math.Min(chunk, bytes.Length - i));
            }
            using (var resp = (HttpWebResponse)req.GetResponse())
            {
                W("upload response=" + resp.StatusCode);
                resp.Close();
            }
            return true;
        }
        catch (Exception ex)
        {
            W("upload error=" + ex.Message);
            return false;
        }
    }
}
