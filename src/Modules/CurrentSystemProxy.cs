using System.Net;
using System.Runtime.InteropServices;

namespace BeyondShell;

// The process default can still point at a stopped local proxy after Windows proxy
// settings change. Check the user's live policy before sending, never on failure.
internal sealed class CurrentSystemProxy(IWebProxy platform, Func<CurrentSystemProxy.Policy?> read) : IWebProxy
{
    // Let .NET handle environment proxies, including NO_PROXY and credentials.
    internal static IWebProxy Create() =>
        !OperatingSystem.IsWindows() || HasEnvironmentProxy(Environment.GetEnvironmentVariable)
            ? null : new CurrentSystemProxy(HttpClient.DefaultProxy, ReadWindowsPolicy);

    internal static bool HasEnvironmentProxy(Func<string,string> read) =>
        !string.IsNullOrWhiteSpace(read("HTTP_PROXY")) ||
        !string.IsNullOrWhiteSpace(read("HTTPS_PROXY")) ||
        !string.IsNullOrWhiteSpace(read("ALL_PROXY"));

    public ICredentials Credentials { get => platform.Credentials; set => throw new NotSupportedException(); }
    internal readonly record struct Policy(bool AutoDetect, string Server, string Script = null, string Bypass = null);

    public bool IsBypassed(Uri destination) => GetProxy(destination) == null;

    public Uri GetProxy(Uri destination)
    {
        if (destination.IsLoopback) return null;
        var snapshot = read();
        if (snapshot is not {} policy || !string.IsNullOrWhiteSpace(policy.Script))
            return PlatformProxy(destination);
        if (string.IsNullOrWhiteSpace(policy.Server))
        {
            // AutoDetect often stays enabled after disabling a manual proxy. Keep
            // remote WPAD routes, but never reuse a cached loopback endpoint.
            if (!policy.AutoDetect) return null;
            var detected = PlatformProxy(destination);
            return detected is { IsLoopback: true } ? null : detected;
        }
        foreach (string rule in Entries(policy.Bypass))
        {
            if (rule.Equals("<local>", StringComparison.OrdinalIgnoreCase))
            {
                if (destination.HostNameType == UriHostNameType.Dns && !destination.Host.Contains('.')) return null;
                continue;
            }
            if (System.IO.Enumeration.FileSystemName.MatchesSimpleExpression(rule, destination.IdnHost, true) ||
                System.IO.Enumeration.FileSystemName.MatchesSimpleExpression(rule, destination.Authority, true)) return null;
        }

        string general = null, socks = null;
        foreach (string item in Entries(policy.Server))
        {
            int split = item.IndexOf('=');
            if (split < 0) { general ??= item; continue; }
            string scheme = item[..split], address = item[(split+1)..];
            if (scheme.Equals(destination.Scheme, StringComparison.OrdinalIgnoreCase))
                return Endpoint(address, "http");
            if (scheme.Equals("socks", StringComparison.OrdinalIgnoreCase)) socks = address;
        }
        return general != null ? Endpoint(general, "http") : socks != null ? Endpoint(socks, "socks5") : null;
    }

    Uri PlatformProxy(Uri destination)
    {
        if (platform.IsBypassed(destination)) return null;
        var address = platform.GetProxy(destination);
        return address == destination ? null : address;
    }

    static string[] Entries(string text) => text?.Split([';', ' ', '\t'],
        StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries) ?? [];

    static Uri Endpoint(string address, string scheme)
    {
        var value = address.Contains("://") ? address : scheme + "://" + address;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || string.IsNullOrEmpty(uri.Host) ||
            uri.Scheme is not ("http" or "https" or "socks4" or "socks4a" or "socks5"))
            throw new HttpRequestException("系统代理地址无效");
        return uri;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Settings
    {
        public int AutoDetect;
        public IntPtr Script, Server, Bypass;
    }

    [DllImport("winhttp.dll", ExactSpelling = true)]
    static extern bool WinHttpGetIEProxyConfigForCurrentUser(out Settings config);

    [DllImport("kernel32.dll", ExactSpelling = true)]
    static extern IntPtr GlobalFree(IntPtr memory);

    internal static Policy? ReadWindowsPolicy()
    {
        if (!WinHttpGetIEProxyConfigForCurrentUser(out var config)) return null;
        try
        {
            return new Policy(config.AutoDetect != 0, Marshal.PtrToStringUni(config.Server),
                Marshal.PtrToStringUni(config.Script), Marshal.PtrToStringUni(config.Bypass));
        }
        finally
        {
            GlobalFree(config.Script);
            GlobalFree(config.Server);
            GlobalFree(config.Bypass);
        }
    }
}
