using System.IO;
using System.Text.Json;

namespace DucaoIsland.Win.Models;

public sealed class AppSettings
{
    public double? X { get; set; }
    public double? Y { get; set; }
    public bool ShowSeconds { get; set; } = true;
    public int WeatherMinutes { get; set; } = 15;

    private static string FilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "DucaoIsland", "settings.json");

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(FilePath))
                return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath)) ?? new AppSettings();
        }
        catch { /* 配置坏了就用默认值 */ }
        return new AppSettings();
    }

    public void Save()
    {
        try
        {
            var dir = Path.GetDirectoryName(FilePath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
        }
        catch { /* 写不了就算了，别影响主流程 */ }
    }
}
