using System.Net.Http;
using System.Text.Json;

namespace DucaoIsland.Win.Services;

public sealed record WeatherDay(string Label, double Min, double Max, string Desc);

public sealed record WeatherSnapshot(string City, double Temp, string Desc, IReadOnlyList<WeatherDay> Days);

/// <summary>
/// 定位走 ipwho.is，天气走 Open-Meteo，和 macOS 那份是同一套数据源。
/// </summary>
public sealed class WeatherService
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    private double? _lat;
    private double? _lon;
    private string _city = "";

    public async Task<WeatherSnapshot?> FetchAsync()
    {
        try
        {
            if (_lat is null || _lon is null)
            {
                using var locate = JsonDocument.Parse(await Http.GetStringAsync("https://ipwho.is/"));
                var root = locate.RootElement;
                if (root.TryGetProperty("success", out var ok) && ok.ValueKind == JsonValueKind.False) return null;
                _lat = root.GetProperty("latitude").GetDouble();
                _lon = root.GetProperty("longitude").GetDouble();
                _city = root.TryGetProperty("city", out var city) ? city.GetString() ?? "" : "";
            }

            var url = "https://api.open-meteo.com/v1/forecast" +
                      $"?latitude={_lat:F3}&longitude={_lon:F3}" +
                      "&current=temperature_2m,weather_code" +
                      "&daily=temperature_2m_min,temperature_2m_max,weather_code" +
                      "&forecast_days=3&timezone=auto";
            using var doc = JsonDocument.Parse(await Http.GetStringAsync(url));
            var rootDoc = doc.RootElement;
            var current = rootDoc.GetProperty("current");
            var temp = current.GetProperty("temperature_2m").GetDouble();
            var code = current.GetProperty("weather_code").GetInt32();

            var daily = rootDoc.GetProperty("daily");
            var mins = daily.GetProperty("temperature_2m_min").EnumerateArray().Select(e => e.GetDouble()).ToArray();
            var maxs = daily.GetProperty("temperature_2m_max").EnumerateArray().Select(e => e.GetDouble()).ToArray();
            var codes = daily.GetProperty("weather_code").EnumerateArray().Select(e => e.GetInt32()).ToArray();

            var days = new List<WeatherDay>();
            var labels = new[] { "今天", "明天", "后天" };
            for (var i = 0; i < Math.Min(3, Math.Min(mins.Length, maxs.Length)); i++)
                days.Add(new WeatherDay(labels[i], mins[i], maxs[i], Describe(codes[i])));

            return new WeatherSnapshot(_city, temp, Describe(code), days);
        }
        catch
        {
            return null;
        }
    }

    internal static string Describe(int code) => code switch
    {
        0 => "晴",
        1 or 2 => "少云",
        3 => "多云",
        45 or 48 => "雾",
        >= 51 and <= 57 => "毛毛雨",
        >= 61 and <= 67 => "雨",
        >= 71 and <= 77 => "雪",
        >= 80 and <= 82 => "阵雨",
        >= 85 and <= 86 => "阵雪",
        >= 95 => "雷暴",
        _ => "阴"
    };
}
