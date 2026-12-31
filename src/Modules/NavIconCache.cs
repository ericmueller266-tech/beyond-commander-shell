using System.Text;
using System.Text.RegularExpressions;

namespace BeyondShell;

// One UI-thread cache owns both the insertion order and the retry policy.
// Missing icons are remembered briefly to avoid a fetch on every navbar tick.
internal sealed class NavIconCache
{
    readonly Dictionary<string, (string d, long at)> navIcons = new();
    readonly List<string> navIconOrder = new();

    internal bool NeedsIcon(string host, long now) =>
        host != "" && (!navIcons.TryGetValue(host, out var icon) ||
            (icon.d == "" && now - icon.at >= 600000));

    internal string ForUrl(string url) =>
        navIcons.TryGetValue(Host(url), out var icon) ? icon.d : "";

    internal static string SniffImage(byte[] b)
    {
        if (b.Length > 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47) return "image/png";
        if (b.Length > 4 && b[0] == 0 && b[1] == 0 && b[2] == 1 && b[3] == 0) return "image/x-icon";
        if (b.Length > 3 && b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46) return "image/gif";
        if (b.Length > 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) return "image/jpeg";
        if (b.Length > 12 && Encoding.Latin1.GetString(b, 0, 4) == "RIFF" && Encoding.Latin1.GetString(b, 8, 4) == "WEBP") return "image/webp";
        if (Regex.IsMatch(Encoding.UTF8.GetString(b, 0, Math.Min(b.Length, 400)), @"^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]", RegexOptions.IgnoreCase)) return "image/svg+xml";
        return "";
    }

    internal static string Host(string url)
    {
        try { var u = new Uri(url); return u.Scheme is "http" or "https" ? (u.IsDefaultPort ? u.Host : u.Host + ":" + u.Port) : ""; } catch { return ""; }
    }

    internal void Remember(string host, string d, long now)
    {
        if (!navIcons.ContainsKey(host)) navIconOrder.Add(host);
        navIcons[host] = (d, now);
        if(navIconOrder.Count>48){
            long cutoff=now-1800000;
            navIconOrder.RemoveAll(h=>navIcons.TryGetValue(h,out var entry)&&entry.at<cutoff&&navIcons.Remove(h));
        }
        if (navIcons.Count > 200) { var first = navIconOrder[0]; navIconOrder.RemoveAt(0); navIcons.Remove(first); }
    }
}
