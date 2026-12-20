// Windows PowerShell hosts this .NET Framework helper. Only read local status,
// never follow redirects, send cookies or share status between refreshes.
using System;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

public static class BeyondSignalStatusBatch
{
    private static readonly HttpClient Client = new HttpClient(new HttpClientHandler {
        UseCookies = false, UseProxy = false, AllowAutoRedirect = false
    }) {
        Timeout = TimeSpan.FromSeconds(1), MaxResponseContentBufferSize = 1024 * 1024
    };

    public static string[] Read(int[] ports)
    {
        if (ports == null) return new string[0];
        var output = new string[ports.Length];
        var cursor = -1;
        var workers = new Task[Math.Min(ports.Length, 8)];
        for (int n = 0; n < workers.Length; ++n)
        {
            workers[n] = Task.Run(async delegate {
                while (true)
                {
                    int i = Interlocked.Increment(ref cursor);
                    if (i >= ports.Length) break;
                    int port = ports[i];
                    if (port <= 0 || port > 65535) continue;
                    try
                    {
                        using (var response = await Client.GetAsync("http://127.0.0.1:" + port +
                            "/api/status?light=1").ConfigureAwait(false))
                        {
                            if (response.IsSuccessStatusCode)
                                output[i] = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                        }
                    }
                    catch (HttpRequestException) { }
                    catch (OperationCanceledException) { }
                    catch (InvalidOperationException) { }
                }
            });
        }
        Task.WaitAll(workers);
        return output;
    }
}
