using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;

namespace DucaoIsland.Win.Services;

/// <summary>
/// 从 site.html 抠出 const PROJECTS = {...}（项目名 → 完整 HTML），
/// 与 Electron 版 projectSources() 逻辑一致，便于逐个项目独立打开。
/// </summary>
internal static class SiteProjects
{
    private static Dictionary<string, string>? _cache;
    private static string? _cacheKey;

    public static bool TryGetHtml(string name, out string html)
    {
        html = string.Empty;
        try
        {
            var map = Load();
            if (map is null || !map.TryGetValue(name, out var found)) return false;
            html = found;
            return true;
        }
        catch (Exception ex)
        {
            Try.Log("SiteProjects error: " + ex);
            return false;
        }
    }

    private static Dictionary<string, string>? Load()
    {
        var site = Paths.Site;
        if (!File.Exists(site)) return null;
        var key = site + "|" + new FileInfo(site).Length + "|" + File.GetLastWriteTimeUtc(site).Ticks;
        if (_cache is not null && _cacheKey == key) return _cache;

        var text = File.ReadAllText(site);
        const string marker = "const PROJECTS = ";
        var at = text.IndexOf(marker, StringComparison.Ordinal);
        if (at < 0) return null;
        var brace = text.IndexOf('{', at + marker.Length);
        if (brace < 0) return null;

        // 花括号配平，跳过字符串内的括号与转义
        var depth = 0;
        var inStr = false;
        var esc = false;
        var end = -1;
        for (var i = brace; i < text.Length; i++)
        {
            var c = text[i];
            if (inStr)
            {
                if (esc) esc = false;
                else if (c == '\\') esc = true;
                else if (c == '"') inStr = false;
                continue;
            }
            if (c == '"') { inStr = true; continue; }
            if (c == '{') depth++;
            else if (c == '}')
            {
                depth--;
                if (depth == 0) { end = i + 1; break; }
            }
        }
        if (end < 0) return null;

        var json = text.Substring(brace, end - brace);
        var map = JsonSerializer.Deserialize<Dictionary<string, string>>(json);
        _cache = map;
        _cacheKey = key;
        return map;
    }

    public static string WriteProjectFile(string name, string html)
    {
        var safe = string.IsNullOrWhiteSpace(name) ? "project" : name;
        foreach (var ch in Path.GetInvalidFileNameChars()) safe = safe.Replace(ch, '_');
        var dir = Paths.File("projects");
        var file = Path.Combine(dir, safe + ".html");
        File.WriteAllText(file, html);
        return file;
    }
}
