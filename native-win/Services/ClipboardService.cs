using System.Collections.ObjectModel;
using System.Windows.Threading;

namespace DucaoIsland.Win.Services;

public sealed class ClipboardService
{
    public ObservableCollection<string> Items { get; } = new();

    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromMilliseconds(700) };
    private string _last = "";

    public ClipboardService()
    {
        _timer.Tick += (_, _) => Poll();
        _timer.Start();
    }

    private void Poll()
    {
        try
        {
            if (!System.Windows.Clipboard.ContainsText()) return;
            var text = System.Windows.Clipboard.GetText();
            if (string.IsNullOrWhiteSpace(text) || text == _last) return;
            _last = text;
            Items.Insert(0, text);
            while (Items.Count > 30) Items.RemoveAt(Items.Count - 1);
        }
        catch { /* 剪贴板被别的程序占着时会抛 */ }
    }

    public void Copy(string text)
    {
        try
        {
            _last = text;
            System.Windows.Clipboard.SetText(text);
        }
        catch { }
    }

    public void Clear() => Items.Clear();
}
