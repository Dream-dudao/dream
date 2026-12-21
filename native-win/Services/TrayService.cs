using System;
using System.Windows.Forms;
// 不用 using System.Drawing：WPF 隐式 using 引入 System.Windows.Media.Color，
// 与 System.Drawing.Color 撞名会 CS0104。这里统一用全限定名。
using Application = System.Windows.Application;
using NotifyIcon = System.Windows.Forms.NotifyIcon;
using ContextMenuStrip = System.Windows.Forms.ContextMenuStrip;
using ToolStripMenuItem = System.Windows.Forms.ToolStripMenuItem;

namespace DucaoIsland.Win.Services;

/// <summary>系统托盘：常驻、右键菜单、双击打开主界面。</summary>
internal sealed class TrayService : IDisposable
{
    private readonly NotifyIcon _icon;
    private readonly ToolStripMenuItem _autostartItem;

    public TrayService()
    {
        _icon = new NotifyIcon
        {
            Text = "督导的软件",
            Icon = MakeIcon(),
            Visible = true
        };
        _autostartItem = new ToolStripMenuItem("开机自启") { CheckOnClick = true };
    }

    public void Build(Action onHome, Action onIsland, Action onShot, Action onRecord, Action onAutostart, Action onQuit)
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("打开主界面（16 项目）", null, (_, _) => onHome());
        menu.Items.Add("显示 / 隐藏灵动岛", null, (_, _) => onIsland());
        menu.Items.Add("录屏（Ctrl+Alt+R）", null, (_, _) => onRecord());
        menu.Items.Add("截图（Ctrl+Alt+S）", null, (_, _) => onShot());
        menu.Items.Add(new ToolStripSeparator());
        _autostartItem.Checked = Autostart.IsEnabled();
        _autostartItem.Click += (_, _) => onAutostart();
        menu.Items.Add(_autostartItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出", null, (_, _) => onQuit());
        _icon.ContextMenuStrip = menu;
        _icon.DoubleClick += (_, _) => onHome();
    }

    public void RefreshAutostart() => _autostartItem.Checked = Autostart.IsEnabled();

    public void SetTip(string tip) => _icon.Text = tip;

    public void ShowBalloon(string title, string text, int ms) =>
        _icon.ShowBalloonTip(ms, title, text, ToolTipIcon.Info);

    private static System.Drawing.Bitmap? _iconBitmap; // 保活：图标句柄依赖它

    private static System.Drawing.Icon MakeIcon()
    {
        // 无外部图标依赖：自绘主题色图标，避免打包丢资源
        _iconBitmap = new System.Drawing.Bitmap(32, 32);
        using (var g = System.Drawing.Graphics.FromImage(_iconBitmap))
        {
            g.Clear(System.Drawing.Color.FromArgb(0x10, 0x13, 0x11));
            using var brush = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(0x8C, 0xB8, 0xFF));
            g.FillEllipse(brush, 6, 6, 20, 20);
        }
        return System.Drawing.Icon.FromHandle(_iconBitmap.GetHicon());
    }

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
    }
}
