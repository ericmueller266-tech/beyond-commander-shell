using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;

namespace BeyondShell;

internal static partial class Core
{
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint pid);

    static readonly Dictionary<string, string> nativeCrmEndpoints = new();
    const int NativeCrmLimit = 64 * 1024 * 1024;

    static void StartNativeCrm(string id)
    {
        if (nativeCrmEndpoints.ContainsKey(id)) return;
        var dir = NativeDir(id);
        Directory.CreateDirectory(dir);
        var name = "BeyondCommander-Crm-" + Guid.NewGuid().ToString("N");
        var file = Path.Combine(dir, "commander-crm-pipe.txt");
        File.WriteAllText(file + ".tmp", name);
        File.Move(file + ".tmp", file, true);
        nativeCrmEndpoints[id] = name;
        _ = ServeNativeCrm(id, name);
    }

    static async Task ServeNativeCrm(string id, string name)
    {
        try
        {
            while (!quitting && nativeCrmEndpoints.GetValueOrDefault(id) == name)
            {
                using var pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                using var idle = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(30));
                try
                {
                    await pipe.WaitForConnectionAsync(idle.Token);
                    using var timeout = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(8));
                    var token = timeout.Token;
                    if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle, out var pid) ||
                        NativeSignalWindow(Path.Combine(NativeDir(id), "commander-window.txt"), NativeExe(), out var expected) == 0 ||
                        pid != expected) continue;
                    var header = new byte[4];
                    await pipe.ReadExactlyAsync(header, token);
                    var length = BitConverter.ToInt32(header);
                    if (length <= 0 || length > NativeCrmLimit) continue;
                    var bytes = new byte[length];
                    await pipe.ReadExactlyAsync(bytes, token);
                    var req = JsonNode.Parse(bytes) as JsonObject;
                    var response = new JsonObject();
                    if (config.crmSync != false && req != null && !crmSync.busy)
                    {
                        var hub = crmHub();
                        var contacts = (JsonObject)hub["contacts"];
                        if (req["cur"] is JsonObject cur)
                        {
                            var basis = req["base"] as JsonObject;
                            if (crmMergeBrowser(contacts, basis ?? new(), cur, basis == null))
                            {
                                hub["rev"] = J.Num(hub["rev"]) + 1;
                                crmSync.dirty = true;
                            }
                            if (flushCrm()) response["contacts"] = contacts.DeepClone();
                        }
                        response["revision"] = hub["rev"]?.DeepClone();
                    }
                    var payload = System.Text.Encoding.UTF8.GetBytes(response.ToJsonString(J.Opts));
                    if (payload.Length > NativeCrmLimit) continue;
                    await pipe.WriteAsync(BitConverter.GetBytes(payload.Length), token);
                    await pipe.WriteAsync(payload, token);
                    await pipe.FlushAsync(token);
                    await pipe.ReadExactlyAsync(new byte[1], token);
                }
                catch (OperationCanceledException) { }
                catch (IOException) { }
                catch (Exception e) { log("native crm", e.GetType().Name); }
            }
        }
        finally { nativeCrmEndpoints.Remove(id); }
    }
}
