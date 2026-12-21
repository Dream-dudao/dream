using System;
using System.IO;
using System.Drawing.Imaging;

namespace DucaoIsland.Win.Services;

/// <summary>
/// 截图：抓全屏（虚拟屏，覆盖多显示器）→ PNG 存到 AppData\DucaoNative\screenshots → 原生气泡通知。
/// 用 System.Drawing.CopyFromScreen，零第三方依赖；类型全限定避免与 WPF System.Windows.Media 撞名。
/// </summary>
internal static class ScreenshotService
{
    public static string? CaptureAll()
    {
        try
        {
            var bounds = System.Windows.Forms.SystemInformation.VirtualScreen;
            if (bounds.Width <= 0 || bounds.Height <= 0) return null;

            using var bmp = new System.Drawing.Bitmap(bounds.Width, bounds.Height);
            using (var g = System.Drawing.Graphics.FromImage(bmp))
            {
                g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, bmp.Size);
            }

            var dir = Paths.Dir("screenshots");
            var file = Path.Combine(dir, "shot-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".png");
            bmp.Save(file, ImageFormat.Png);
            Try.Log("Screenshot saved: " + file);
            NativeNotify.Show("督导的软件", "截图已保存：" + Path.GetFileName(file));
            return file;
        }
        catch (Exception ex)
        {
            Try.Log("Screenshot failed: " + ex);
            NativeNotify.Show("督导的软件", "截图失败：" + ex.Message);
            return null;
        }
    }
}
