using System;
using System.IO;
using System.Windows;
using DucaoIsland.Win.Services;
using Microsoft.Web.WebView2.Core;

namespace DucaoIsland.Win;

public partial class ProjectWindow : Window
{
    private readonly string _name;
    private bool _inited;

    public ProjectWindow(string name)
    {
        _name = name;
        Title = string.IsNullOrEmpty(name) ? "督导的软件" : name + " · 督导的软件";
        InitializeComponent();
        Loaded += ProjectWindow_Loaded;
    }

    private async void ProjectWindow_Loaded(object sender, RoutedEventArgs e)
    {
        if (_inited) return;
        _inited = true;
        try
        {
            if (!SiteProjects.TryGetHtml(_name, out var html))
            {
                LoadingTip.Text = "没有找到项目：" + _name;
                return;
            }
            var file = SiteProjects.WriteProjectFile(_name, html);

            var env = await CoreWebView2Environment.CreateAsync(null, Paths.File("webview"));
            await Web.EnsureCoreWebView2Async(env);
            Web.CoreWebView2.NewWindowRequested += (s, a) => a.Handled = true;
            Web.CoreWebView2.Navigate(new Uri(file).AbsoluteUri);
            LoadingTip.Visibility = Visibility.Collapsed;
        }
        catch (Exception ex)
        {
            LoadingTip.Text = "打开失败：" + ex.Message;
            Try.Log("Project load failed: " + ex);
        }
    }
}
