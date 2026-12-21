using System;
using Microsoft.Win32;

namespace DucaoIsland.Win.Services;

/// <summary>开机自启：写 HKCU Run 键，仅当前用户，无需管理员权限。</summary>
internal static class Autostart
{
    private const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string AppName = "DucaoNative";

    public static bool IsEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(KeyPath, false);
            var v = key?.GetValue(AppName) as string;
            return !string.IsNullOrEmpty(v);
        }
        catch { return false; }
    }

    public static void Toggle()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(KeyPath, true);
            if (key is null) return;
            if (IsEnabled())
            {
                key.DeleteValue(AppName, false);
                NativeNotify.Show("督导的软件", "已关闭开机自启");
            }
            else
            {
                var exe = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exe))
                {
                    key.SetValue(AppName, "\"" + exe + "\"");
                    NativeNotify.Show("督导的软件", "已开启开机自启");
                }
            }
        }
        catch (Exception ex)
        {
            NativeNotify.Show("督导的软件", "设置开机自启失败：" + ex.Message);
        }
    }
}
