using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeLan
{
    async Task<(X509Certificate2 Cert, string Fingerprint)> LoadTlsAsync()
    {
        if (tlsProvider != null) return await tlsProvider();
        var meta = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(root, "tls.json"), Encoding.UTF8)) as JsonObject;
        string pass = meta["passphrase"]?.ToString() ?? "";
        if (meta["sealedPassphrase"] is JsonNode secret)
        {
            pass = SecureFile.Decode(Convert.FromBase64String(secret.ToString()), out bool plain);
            if (plain) throw new InvalidDataException("证书口令无效");
        }
        string fp = meta["fingerprint"]?.ToString() ?? "";
        byte[] pfx = await File.ReadAllBytesAsync(Path.Combine(root, "server.pfx"));
        var cert = new X509Certificate2(pfx, pass, X509KeyStorageFlags.UserKeySet);
        try
        {
            if (meta.Remove("passphrase")) SaveTls(meta, pass);
        }
        catch { cert.Dispose(); throw; }
        return (cert, fp);
    }

    void SaveTls(JsonObject meta, string pass)
    {
        meta["sealedPassphrase"] = Convert.ToBase64String(SecureFile.Protect(pass));
        DurableFile.WriteText(Path.Combine(root, "tls.json"), meta.ToJsonString());
    }

    async Task EnsureTlsAsync(CancellationToken ct)
    {
        if (tlsProvider != null) return;
        try
        {
            string tlsFile = Path.Combine(root, "tls.json");
            if (File.Exists(tlsFile))
            {
                var meta = JsonNode.Parse(await File.ReadAllTextAsync(tlsFile, ct)) as JsonObject;
                long expires = meta?["expires"]?.GetValue<long>() ?? 0;
                var addrs = (meta?["addresses"] as JsonArray)?.Select(x => x?.ToString()).ToHashSet(StringComparer.Ordinal) ?? new();
                if (expires > now() + 86400000L && interfaces().All(n => addrs.Contains(n.Address)))
                {
                    // DPAPI is user-bound. Metadata alone cannot prove the key is usable.
                    var (loaded, fingerprint) = await LoadTlsAsync();
                    using (loaded)
                    {
                        if (loaded.HasPrivateKey && new DateTimeOffset(loaded.NotAfter).ToUnixTimeMilliseconds() > now() + 86400000L &&
                            fingerprint == BitConverter.ToString(SHA256.HashData(loaded.RawData)).Replace('-', ':')) return;
                    }
                }
            }
        }
        catch (Exception ex) when (ex is CryptographicException or InvalidDataException or FormatException or
            System.Text.Json.JsonException or InvalidOperationException or FileNotFoundException or SecureFile.UnreadableException or DurableFile.BlankException) { }
        ct.ThrowIfCancellationRequested();
        if (!OperatingSystem.IsWindows()) throw new BridgeOperationException("请在 Windows 主人电脑上开启共享");
        // 旧脚本在写入证书元数据时会同时写出口令。直接生成证书，避免临时明文和用户证书库残留。
        var addresses = interfaces().Select(n => n.Address).Append("127.0.0.1").Distinct().ToArray();
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName("localhost");
        foreach (string address in addresses) names.AddIpAddress(IPAddress.Parse(address));
        using var key = RSA.Create(2048);
        var request = new CertificateRequest("CN=Signal Web LAN", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(names.Build());
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, false));
        using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddYears(2));
        string pass = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        ct.ThrowIfCancellationRequested();
        Directory.CreateDirectory(root);
        DurableFile.Write(Path.Combine(root, "server.pfx"), cert.Export(X509ContentType.Pfx, pass));
        DurableFile.Write(Path.Combine(root, "server.cer"), cert.RawData);
        SaveTls(new JsonObject {
            ["fingerprint"] = BitConverter.ToString(SHA256.HashData(cert.RawData)).Replace('-', ':'),
            ["expires"] = new DateTimeOffset(cert.NotAfter).ToUnixTimeMilliseconds(),
            ["addresses"] = new JsonArray(addresses.Select(a => (JsonNode)a).ToArray())
        }, pass);
    }

    static async Task RunPsAsync(string script, string[] args, JsonObject input, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        var psi = new ProcessStartInfo("powershell.exe")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        psi.ArgumentList.Add("-NoProfile");
        psi.ArgumentList.Add("-NonInteractive");
        psi.ArgumentList.Add("-File");
        psi.ArgumentList.Add(script);
        foreach (string a in args) psi.ArgumentList.Add(a);
        using var proc = Process.Start(psi) ?? throw new BridgeOperationException("局域网设置失败：无法启动 PowerShell");
        try
        {
            await proc.StandardInput.WriteAsync(input.ToJsonString());
            proc.StandardInput.Close();
            var outTask = proc.StandardOutput.ReadToEndAsync(timeout.Token);
            var errTask = proc.StandardError.ReadToEndAsync(timeout.Token);
            await proc.WaitForExitAsync(timeout.Token);
            await outTask;
            string err = await errTask;
            if (proc.ExitCode != 0) throw new BridgeOperationException("局域网设置失败：" + (err.Length > 4096 ? err[^4096..] : err));
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new BridgeOperationException("局域网环境设置超时，请重试");
        }
        finally
        {
            if (!proc.HasExited) { try { proc.Kill(true); } catch { } }
        }
    }
}
