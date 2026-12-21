using System;
using System.IO;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using DucaoIsland.Win.Services;

namespace DucaoIsland.Win;

public partial class HomeWindow : Window
{
    private bool _inited;

    public HomeWindow()
    {
        InitializeComponent();
        Loaded += HomeWindow_Loaded;
        Closing += (_, e) => { Try.Log("Home closing"); };
    }

    private async void HomeWindow_Loaded(object sender, RoutedEventArgs e)
    {
        if (_inited) return;
        _inited = true;
        try
        {
            var site = Paths.Site;
            if (!File.Exists(site))
            {
                LoadingTip.Text = "未找到 site.html：请把站点文件放到程序同目录";
                return;
            }

            var opts = new CoreWebView2EnvironmentOptions();
            var env = await CoreWebView2Environment.CreateAsync(null, Paths.File("webview"), opts);
            await Web.EnsureCoreWebView2Async(env);

            // WebView2 下禁用 file→file 的 window.open 弹窗，项目统一走原生子窗口
            Web.CoreWebView2.NewWindowRequested += (s, a) => a.Handled = true;
            Web.CoreWebView2.WebMessageReceived += OnWebMessage;

            // 注入桥：抢在站点点击处理器之前截获 [data-open]
            await Web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript);

            var uri = new Uri(site).AbsoluteUri;
            Web.CoreWebView2.Navigate(uri);
            LoadingTip.Visibility = Visibility.Collapsed;
        }
        catch (Exception ex)
        {
            LoadingTip.Text = "加载失败：" + ex.Message;
            Try.Log("Home load failed: " + ex);
            NativeNotify.Show("督导的软件", "主界面加载失败：" + ex.Message);
        }
    }

    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            var raw = e.WebMessageAsJson;
            // 消息是简单字符串："open:<项目名>"
            var msg = System.Text.Json.JsonSerializer.Deserialize<string>(raw);
            if (msg is null || !msg.StartsWith("open:")) return;
            var name = msg.Substring(5);
            Try.Log("Open project: " + name);
            Dispatcher.Invoke(() =>
            {
                var win = new ProjectWindow(name);
                win.Show();
                win.Activate();
            });
        }
        catch (Exception ex)
        {
            Try.Log("WebMessage error: " + ex);
        }
    }

    // 捕获阶段拦截 data-open 点击，postMessage 给宿主；并隐藏站点自带的下载/更新面板
    private const string BridgeScript = @"
(function () {
  if (window.__ducaoWvBridge) return;
  window.__ducaoWvBridge = 1;
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-open]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (window.chrome && window.chrome.webview) {
      window.chrome.webview.postMessage('open:' + el.getAttribute('data-open'));
    }
  }, true);
  var st = document.createElement('style');
  st.textContent = '.switch-wrap{display:none!important}#dlPane{display:none!important}';
  (document.head || document.documentElement).appendChild(st);
})();";
}
