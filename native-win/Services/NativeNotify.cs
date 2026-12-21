using System;

namespace DucaoIsland.Win.Services;

/// <summary>
/// Windows 原生气泡通知。优先转发到托盘主图标（避免托盘出现两个图标）；
/// 托盘未就绪时降级到独立图标。
/// </summary>
internal static class NativeNotify
{
    private static Action<string, string, int>? _sink;

    public static void Initialize(Action<string, string, int> sink) => _sink = sink;

    public static void Show(string title, string text, int ms = 3500)
    {
        try
        {
            if (_sink is not null) { _sink(title, text, ms); return; }
            Fallback.Show(title, text, ms);
        }
        catch { /* 通知失败不影响主流程 */ }
    }

    public static void Close() => Fallback.Close();

    private static class Fallback
    {
        private static readonly object Lock = new();
        private static System.Windows.Forms.NotifyIcon? _notify;

        public static void Show(string title, string text, int ms)
        {
            lock (Lock)
            {
                _notify ??= new System.Windows.Forms.NotifyIcon
                {
                    Icon = System.Drawing.SystemIcons.Application,
                    Visible = true
                };
                _notify.ShowBalloonTip(ms, title, text, System.Windows.Forms.ToolTipIcon.Info);
            }
        }

        public static void Close()
        {
            lock (Lock) { _notify?.Dispose(); _notify = null; }
        }
    }
}
