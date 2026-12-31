using System.Net;

namespace BeyondShell.SignalBridge;

// Search and downloaded media share the same destination checks.
internal static class MediaAddressPolicy
{
    internal static HttpClient CreateSearchClient(IWebProxy proxy) => new(new SocketsHttpHandler
    {
        Proxy = proxy, AllowAutoRedirect = false, UseCookies = false,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectCallback = async (context, ct) =>
        {
            var endpoint = context.DnsEndPoint;
            var addresses = await Dns.GetHostAddressesAsync(endpoint.Host, ct);
            // Direct connections resolve the allowlisted origin. A configured proxy can itself be local.
            if (!CanConnect(endpoint.Host, addresses))
                throw new HttpRequestException("invalid address");
            var socket = new System.Net.Sockets.Socket(System.Net.Sockets.SocketType.Stream, System.Net.Sockets.ProtocolType.Tcp);
            try
            {
                await socket.ConnectAsync(addresses, endpoint.Port, ct);
                return new System.Net.Sockets.NetworkStream(socket, ownsSocket: true);
            }
            catch { socket.Dispose(); throw; }
        }
    }) { Timeout = Timeout.InfiniteTimeSpan };

    internal static bool CanConnect(string host, IPAddress[] addresses) =>
        addresses.Length > 0 && (MediaSource(host.TrimEnd('.').ToLowerInvariant()) == null || addresses.All(PublicAddress));

    internal static bool PublicAddress(IPAddress ip)
    {
        var b = (ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip).GetAddressBytes();
        if (b.Length == 16) return (b[0] & 224) == 32 && !(b[0] == 32 && b[1] == 2);
        return b[0] is > 0 and < 224 and not 10 and not 127 &&
            !(b[0] == 100 && b[1] is >= 64 and <= 127 || b[0] == 169 && b[1] == 254 ||
              b[0] == 172 && b[1] is >= 16 and <= 31 || b[0] == 192 && b[1] is 0 or 168 ||
              b[0] == 198 && b[1] is 18 or 19);
    }

    internal static string MediaSource(string host)
    {
        static bool Match(string h, string domain) => h == domain || h.EndsWith("." + domain, StringComparison.Ordinal);
        if (Match(host, "redgifs.com")) return "rg";
        if (Match(host, "giphy.com")) return "gp";
        if (Match(host, "pornhub.com") || Match(host, "phncdn.com")) return "ph";
        return null;
    }
}
