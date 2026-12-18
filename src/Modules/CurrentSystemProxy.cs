using System.Net;
using System.Runtime.InteropServices;

namespace BeyondShell;

// The process default can still point at a stopped local proxy after Windows proxy
// settings change. Check the user's live policy before sending, never on failure.
internal sealed class CurrentSystemProxy(IWebProxy platform, Func<bool> directOnly) : IWebProxy
{
    // Let .NET handle environment proxies, including NO_PROXY and credentials.
    internal static IWebProxy Create() =>
        !OperatingSystem.IsWindows() || HasEnvironmentProxy(Environment.GetEnvironmentVariable)
            ? null : new CurrentSystemProxy(HttpClient.DefaultProxy, WindowsDirectOnly);

    internal static bool HasEnvironmentProxy(Func<string,string> read) =>
        !string.IsNullOrWhiteSpace(read("HTTP_PROXY")) ||
        !string.IsNullOrWhiteSpace(read("HTTPS_PROXY")) ||
        !string.IsNullOrWhiteSpace(read("ALL_PROXY"));

    public ICredentials Credentials { get => platform.Credentials; set => throw new NotSupportedException(); }
    public bool IsBypassed(Uri destination) => platform.IsBypassed(destination);
    public Uri GetProxy(Uri destination)
    {
        var address = platform.GetProxy(destination);
        return address is { IsLoopback: true } && directOnly() ? null : address;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Settings
    {
        public int AutoDetect;
        public IntPtr Script, Server, Bypass;
    }

    [DllImport("winhttp.dll", ExactSpelling = true)]
    static extern bool WinHttpGetIEProxyConfigForCurrentUser(out Settings config);

    internal static bool WindowsDirectOnly()
    {
        if (!WinHttpGetIEProxyConfigForCurrentUser(out var config)) return false;
        try
        {
            return config.AutoDetect == 0 && config.Script == IntPtr.Zero && config.Server == IntPtr.Zero;
        }
        finally
        {
            Marshal.FreeHGlobal(config.Script);
            Marshal.FreeHGlobal(config.Server);
            Marshal.FreeHGlobal(config.Bypass);
        }
    }
}
