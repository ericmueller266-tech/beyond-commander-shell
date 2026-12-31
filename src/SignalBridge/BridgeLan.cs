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

internal sealed record LanNet(string Name, string Address, string Netmask);

internal sealed record LanRequest(IPAddress Peer, string Method, string RawUrl, Func<string, string> Header, Stream Body);

internal sealed partial class BridgeLan : IDisposable
{
    const long SessionMs = 8L * 60 * 60 * 1000;
    const string LoginHtml = """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>局域网 Signal 登录</title><style>body{font:16px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;background:#f5f7fb;color:#172338;margin:0}main{max-width:390px;margin:12vh auto;padding:28px;background:white;border-radius:16px}label{display:block;margin:14px 0}input,button{box-sizing:border-box;font:inherit;width:100%;padding:11px;border:1px solid #d9e2ef;border-radius:8px}button{background:#3568d4;color:white;cursor:pointer}p{color:#617087}#error{color:#b63c45}</style><main><h1>局域网 Signal</h1><p>输入账号主人提供的共享登录名和密码。登录后可查看及收发此账号的消息。</p><form><label>共享登录名<input name="username" autocomplete="username" maxlength="64" required></label><label>共享密码<input name="password" type="password" autocomplete="current-password" maxlength="256" required></label><button type="button" id="showPassword" aria-pressed="false" style="background:white;color:#3568d4;margin-bottom:12px">显示密码</button><button type="submit">登录聊天</button><p id="error" role="alert"></p></form></main><script>document.querySelector('#showPassword').onclick=()=>{const p=document.querySelector('input[name=password]'),b=document.querySelector('#showPassword'),show=p.type==='password';p.type=show?'text':'password';b.textContent=show?'隐藏密码':'显示密码';b.setAttribute('aria-pressed',String(show));};document.querySelector('form').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('button[type=submit]');button.disabled=true;document.querySelector('#error').textContent='';try{const r=await fetch('/lan/login',{method:'POST',headers:{'Content-Type':'application/json','X-Signal-LAN':'1'},body:JSON.stringify({username:form.username.value,password:form.password.value})});const v=await r.json();if(!r.ok)throw Error(v.error||'登录失败');location.replace('/');}catch(e){document.querySelector('#error').textContent=e.message;}finally{button.disabled=false;}};</script></html>""";

    static readonly Regex AccountRegex = new(@"\A\d{4,5}\z", RegexOptions.Compiled);
    static readonly Regex UsernameRegex = new(@"\A[\p{L}\p{N}_.@-]{1,64}\z", RegexOptions.Compiled);
    static readonly Regex Hex32 = new(@"\A[a-f0-9]{32}\z", RegexOptions.Compiled);
    static readonly Regex Hex64 = new(@"\A[a-f0-9]{64}\z", RegexOptions.Compiled);

    sealed class SessionEntry(long until)
    {
        public long Until = until;
        public readonly HashSet<TcpClient> Clients = new();
    }

    sealed class FailureEntry(int count, long until)
    {
        public int Count = count;
        public long LastUse;
        public long Until = until;
    }

    readonly string root, work, account, file, cookieName;
    readonly int port;
    readonly IPAddress listenAddress;
    readonly Func<LanRequest, CancellationToken, Task<HttpResponseMessage>> handler;
    readonly Func<IReadOnlyList<LanNet>> interfaces;
    readonly Func<Task<(X509Certificate2 Cert, string Fingerprint)>> tlsProvider;
    readonly Func<long> now;
    readonly object sync = new();
    readonly Dictionary<string, SessionEntry> sessions = new(StringComparer.Ordinal);
    readonly Dictionary<string, FailureEntry> failures = new(StringComparer.Ordinal);
    readonly HashSet<TcpClient> sockets = new();
    readonly System.Threading.Timer pruneTimer;

    volatile JsonObject config = new() { ["enabled"] = false };
    string fingerprint = "";
    string lastError = "";
    readonly HashSet<string> activeHashes = new(StringComparer.Ordinal);
    long loginSequence;
    int disposed;
    readonly SemaphoreSlim lifecycle = new(1, 1);
    long generation;

    sealed class CertificateLease(X509Certificate2 certificate)
    {
        int references = 1;
        public X509Certificate2 Value => certificate;
        public void Retain() => Interlocked.Increment(ref references);
        public void Release()
        {
            if (Interlocked.Decrement(ref references) == 0) certificate.Dispose();
        }
    }
    readonly Dictionary<string, FailureEntry> logins = new(StringComparer.Ordinal);

    TcpListener listener;
    CertificateLease activeCert;
    CancellationTokenSource listenCts;

    public BridgeLan(string root, string work, int account, int port,
        Func<LanRequest, CancellationToken, Task<HttpResponseMessage>> handler,
        Func<IReadOnlyList<LanNet>> interfaces = null,
        Func<Task<(X509Certificate2 Cert, string Fingerprint)>> tlsProvider = null,
        Func<long> now = null, bool loopbackOnly = false)
    {
        string acctStr = account.ToString(CultureInfo.InvariantCulture);
        if (!AccountRegex.IsMatch(acctStr) || port < 1024 || port > 65535)
            throw new InvalidOperationException("局域网端口配置无效");
        this.root = Path.GetFullPath(root);
        this.work = work;
        this.account = acctStr;
        this.port = port;
        // Interface discovery controls peer checks, not the socket binding. Keep the chosen scope across restarts.
        listenAddress = loopbackOnly ? IPAddress.Loopback : IPAddress.Any;
        this.handler = handler;
        this.interfaces = interfaces ?? LanInterfaces;
        this.tlsProvider = tlsProvider;
        this.now = now ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        file = Path.Combine(this.root, "settings.json");
        cookieName = "__Host-signal-lan-" + acctStr;
        pruneTimer = new(_ => Prune(), null, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(30));
    }

    // ---- Network & IP helpers ----

    internal static bool PrivateIPv4(string ip)
    {
        if (!IPAddress.TryParse(ip, out var addr) || addr.AddressFamily != AddressFamily.InterNetwork) return false;
        byte[] b = addr.GetAddressBytes();
        return b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
    }

    static string NormalizeIPv4(IPAddress addr)
    {
        if (addr == null) return "";
        if (addr.IsIPv4MappedToIPv6) addr = addr.MapToIPv4();
        return addr.ToString();
    }

    static uint IpToUInt(string ip)
    {
        byte[] b = IPAddress.Parse(ip).GetAddressBytes();
        return BinaryPrimitives.ReadUInt32BigEndian(b);
    }

    internal static IReadOnlyList<LanNet> LanInterfaces()
    {
        var list = new List<LanNet>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var ua in nic.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string addr = ua.Address.ToString();
                    if (!PrivateIPv4(addr) || ua.IPv4Mask == null) continue;
                    list.Add(new LanNet(nic.Name, addr, ua.IPv4Mask.ToString()));
                }
            }
        }
        catch { }
        return list;
    }

    internal static bool LocalPeer(IPAddress address, IReadOnlyList<LanNet> nets)
    {
        string ip = NormalizeIPv4(address);
        if (ip == "127.0.0.1") return true;
        if (!PrivateIPv4(ip)) return false;
        uint peer = IpToUInt(ip);
        foreach (var n in nets)
        {
            uint mask = IpToUInt(n.Netmask);
            if ((peer & mask) == (IpToUInt(n.Address) & mask)) return true;
        }
        return false;
    }

    // ---- RFC 7914 scrypt (N=16384, r=8, p=1, dkLen=32) compatible with Node crypto.scrypt ----

    internal static byte[] Scrypt(byte[] password, byte[] salt, int n = 16384, int r = 8, int p = 1, int dkLen = 32)
    {
        int blockSize = 128 * r;
        byte[] b = Rfc2898DeriveBytes.Pbkdf2(password, salt, 1, HashAlgorithmName.SHA256, p * blockSize);
        uint[] v = new uint[n * 32 * r];
        uint[] xy = new uint[64 * r];
        uint[] scratch = new uint[16];

        for (int i = 0; i < p; i++)
        {
            int offset = i * blockSize;
            for (int k = 0; k < 32 * r; k++)
                xy[k] = BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(offset + k * 4, 4));
            ROMix(xy, v, scratch, r, n);
            for (int k = 0; k < 32 * r; k++)
                BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(offset + k * 4, 4), xy[k]);
        }
        return Rfc2898DeriveBytes.Pbkdf2(password, b, 1, HashAlgorithmName.SHA256, dkLen);
    }

    static void ROMix(uint[] xy, uint[] v, uint[] scratch, int r, int n)
    {
        int words = 32 * r;
        int mask = n - 1;
        for (int i = 0; i < n; i++)
        {
            Array.Copy(xy, 0, v, i * words, words);
            BlockMix(xy, scratch, r);
        }
        for (int i = 0; i < n; i++)
        {
            int j = (int)(xy[(2 * r - 1) * 16] & (uint)mask);
            int vOff = j * words;
            for (int k = 0; k < words; k++) xy[k] ^= v[vOff + k];
            BlockMix(xy, scratch, r);
        }
    }

    static void BlockMix(uint[] xy, uint[] x, int r)
    {
        int words = 32 * r;
        Array.Copy(xy, (2 * r - 1) * 16, x, 0, 16);
        for (int i = 0; i < 2 * r; i++)
        {
            int src = i * 16;
            for (int k = 0; k < 16; k++) x[k] ^= xy[src + k];
            Salsa208Core(x);
            int dst = words + ((i & 1) == 0 ? (i >> 1) * 16 : (r + (i >> 1)) * 16);
            Array.Copy(x, 0, xy, dst, 16);
        }
        Array.Copy(xy, words, xy, 0, words);
    }

    static void Salsa208Core(uint[] b)
    {
        uint x0 = b[0], x1 = b[1], x2 = b[2], x3 = b[3], x4 = b[4], x5 = b[5], x6 = b[6], x7 = b[7];
        uint x8 = b[8], x9 = b[9], x10 = b[10], x11 = b[11], x12 = b[12], x13 = b[13], x14 = b[14], x15 = b[15];
        static uint R(uint v, int c) => (v << c) | (v >> (32 - c));
        for (int i = 0; i < 8; i += 2)
        {
            x4 ^= R(x0 + x12, 7); x8 ^= R(x4 + x0, 9); x12 ^= R(x8 + x4, 13); x0 ^= R(x12 + x8, 18);
            x9 ^= R(x5 + x1, 7); x13 ^= R(x9 + x5, 9); x1 ^= R(x13 + x9, 13); x5 ^= R(x1 + x13, 18);
            x14 ^= R(x10 + x6, 7); x2 ^= R(x14 + x10, 9); x6 ^= R(x2 + x14, 13); x10 ^= R(x6 + x2, 18);
            x3 ^= R(x15 + x11, 7); x7 ^= R(x3 + x15, 9); x11 ^= R(x7 + x3, 13); x15 ^= R(x11 + x7, 18);

            x1 ^= R(x0 + x3, 7); x2 ^= R(x1 + x0, 9); x3 ^= R(x2 + x1, 13); x0 ^= R(x3 + x2, 18);
            x6 ^= R(x5 + x4, 7); x7 ^= R(x6 + x5, 9); x4 ^= R(x7 + x6, 13); x5 ^= R(x4 + x7, 18);
            x11 ^= R(x10 + x9, 7); x8 ^= R(x11 + x10, 9); x9 ^= R(x8 + x11, 13); x10 ^= R(x9 + x8, 18);
            x12 ^= R(x15 + x14, 7); x13 ^= R(x12 + x15, 9); x14 ^= R(x13 + x12, 13); x15 ^= R(x14 + x13, 18);
        }
        b[0] += x0; b[1] += x1; b[2] += x2; b[3] += x3; b[4] += x4; b[5] += x5; b[6] += x6; b[7] += x7;
        b[8] += x8; b[9] += x9; b[10] += x10; b[11] += x11; b[12] += x12; b[13] += x13; b[14] += x14; b[15] += x15;
    }

    internal static Task<JsonObject> PasswordRecordAsync(string password)
    {
        if (password == null || password.Length < 12 || password.Length > 256)
            throw new BridgeOperationException("共享密码需为 12～256 个字符");
        return Task.Run(() =>
        {
            string salt = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
            string hash = Convert.ToHexString(Scrypt(Encoding.UTF8.GetBytes(password), Encoding.UTF8.GetBytes(salt))).ToLowerInvariant();
            return new JsonObject { ["salt"] = salt, ["hash"] = hash };
        });
    }

    internal static Task<bool> PasswordMatchesAsync(string password, JsonObject record)
    {
        if (password == null || password.Length > 256 || record == null) return Task.FromResult(false);
        string salt = record["salt"]?.ToString() ?? "";
        string hash = record["hash"]?.ToString() ?? "";
        if (!Hex32.IsMatch(salt) || !Hex64.IsMatch(hash)) return Task.FromResult(false);
        return Task.Run(() =>
        {
            byte[] got = Scrypt(Encoding.UTF8.GetBytes(password), Encoding.UTF8.GetBytes(salt));
            byte[] expected = Convert.FromHexString(hash);
            return CryptographicOperations.FixedTimeEquals(got, expected);
        });
    }

    // ---- Config, TLS, Firewall ----

    public async Task InitializeAsync()
    {
        await lifecycle.WaitAsync();
        try
        {
            long version;
            lock (sync) version = generation;
            if (version != 0 || disposed != 0 || !File.Exists(file)) return;
            if (JsonNode.Parse(await File.ReadAllTextAsync(file, Encoding.UTF8)) is JsonObject cfg)
            {
                lock (sync)
                {
                    if (version != generation || disposed != 0) return;
                    config = cfg;
                }
                if (JsCompat.Truthy(config["enabled"]))
                {
                    await EnsureTlsAsync(default);
                    await ListenAsync(version);
                }
            }
        }
        catch (Exception ex)
        {
            lastError = "共享未启动：" + ex.Message;
            CloseListener();
        }
        finally { lifecycle.Release(); }
    }

    public JsonObject View()
    {
        var urls = new JsonArray();
        foreach (var n in interfaces())
            urls.Add(new JsonObject { ["name"] = n.Name, ["url"] = $"https://{n.Address}:{port}/" });
        int sessionCount;
        bool listening;
        lock (sync)
        {
            sessionCount = sessions.Count;
            listening = listener != null;
        }
        return new JsonObject
        {
            ["enabled"] = JsCompat.Truthy(config["enabled"]),
            ["listening"] = listening,
            ["username"] = config["username"]?.ToString() ?? "",
            ["port"] = port,
            ["urls"] = urls,
            ["fingerprint"] = Volatile.Read(ref fingerprint) ?? "",
            ["error"] = Volatile.Read(ref lastError) ?? "",
            ["sessions"] = sessionCount
        };
    }

    public async Task<JsonObject> ConfigureAsync(JsonObject data, CancellationToken ct)
    {
        await lifecycle.WaitAsync(ct);
        try
        {
            ObjectDisposedException.ThrowIf(disposed != 0, this);
            if (data?["enabled"] is not JsonValue ev || !ev.TryGetValue<bool>(out bool enabled))
                throw new BridgeOperationException("共享开关无效");
            JsonObject next;
            if (enabled)
            {
                string username = (data["username"]?.ToString() ?? "").Trim();
                if (!UsernameRegex.IsMatch(username))
                    throw new BridgeOperationException("登录名仅支持文字、数字和 _ . @ -");
                JsonObject record = config["password"]?.DeepClone() as JsonObject;
                string rawPass = data["password"]?.ToString();
                if (!string.IsNullOrEmpty(rawPass)) record = await PasswordRecordAsync(rawPass);
                if (record == null) throw new BridgeOperationException("首次开启共享必须设置至少 12 位密码");
                next = new JsonObject { ["enabled"] = true, ["username"] = username, ["password"] = record };
                await EnsureTlsAsync(ct);
            }
            else
            {
                next = config.DeepClone().AsObject();
                next["enabled"] = false;
            }
            Directory.CreateDirectory(root);
            string tmp = file + "." + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant() + ".tmp";
            try
            {
                await File.WriteAllTextAsync(tmp, next.ToJsonString(), Encoding.UTF8, ct);
                File.Move(tmp, file, true);
            }
            finally { if (File.Exists(tmp)) try { File.Delete(tmp); } catch { } }

            config = next;
            Volatile.Write(ref lastError, "");
            long version = ResetListener();
            if (enabled)
            {
                try { await ListenAsync(version); }
                catch (Exception ex) { Volatile.Write(ref lastError, "共享入口未启动：" + ex.Message); }
            }
            return View();
        }
        finally { lifecycle.Release(); }
    }

    public async Task<JsonObject> FirewallAsync(CancellationToken ct)
    {
        if (!JsCompat.Truthy(config["enabled"])) throw new BridgeOperationException("请先保存并开启共享");
        string script = Path.Combine(work, "scripts", "setup-lan.ps1");
        await RunPsAsync(script, ["-Mode", "FirewallRequest", "-Directory", root, "-Port", port.ToString(CultureInfo.InvariantCulture)], new JsonObject(), ct);
        return new JsonObject { ["ok"] = true, ["message"] = "已请求 Windows 授权。请确认弹出的管理员提示；仅放行专用网络的本地子网。" };
    }

    // ---- HTTPS Listener ----

    async Task ListenAsync(long version)
    {
        var (cert, fp) = await LoadTlsAsync();
        var lease = new CertificateLease(cert);
        TcpListener tcp = null;
        CancellationTokenSource cts = null;
        bool installed = false;
        try
        {
            lock (sync)
            {
                if (generation != version || disposed != 0 || listener != null || !JsCompat.Truthy(config["enabled"])) return;
                tcp = new TcpListener(listenAddress, port);
                tcp.Start(64);
                cts = new CancellationTokenSource();
                var stop = cts.Token;
                _ = Task.Run(() => AcceptLoopAsync(tcp, lease, stop));
                listener = tcp;
                activeCert = lease;
                listenCts = cts;
                Volatile.Write(ref fingerprint, fp);
                installed = true;
            }
        }
        finally
        {
            if (!installed) { tcp?.Stop(); cts?.Dispose(); lease.Release(); }
        }
    }

    public void CloseListener() => ResetListener();

    long ResetListener()
    {
        long version;
        TcpListener oldListener;
        CertificateLease oldCert;
        CancellationTokenSource oldCts;
        TcpClient[] open;
        lock (sync)
        {
            version = ++generation;
            oldListener = listener; listener = null;
            oldCert = activeCert; activeCert = null;
            oldCts = listenCts; listenCts = null;
            sessions.Clear();
            open = sockets.ToArray();
            sockets.Clear();
        }
        try { oldCts?.Cancel(); } catch { }
        try { oldListener?.Stop(); } catch { }
        foreach (var c in open) { try { c.Dispose(); } catch { } }
        oldCert?.Release();
        oldCts?.Dispose();
        return version;
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        pruneTimer.Dispose();
        CloseListener();
    }

    void Prune()
    {
        long t = now();
        List<TcpClient> toClose = null;
        lock (sync)
        {
            foreach (var kv in sessions.Where(kv => kv.Value.Until <= t).ToList())
            {
                toClose ??= new();
                toClose.AddRange(kv.Value.Clients);
                sessions.Remove(kv.Key);
            }
            foreach (var kv in failures.Where(kv => kv.Value.Until <= t).ToList())
                failures.Remove(kv.Key);
            foreach (var kv in logins.Where(kv => kv.Value.Until <= t).ToList())
                logins.Remove(kv.Key);
        }
        if (toClose != null) foreach (var c in toClose) try { c.Dispose(); } catch { }
    }

    bool TryAttach(string token, SessionEntry session, TcpClient client)
    {
        lock (sync)
        {
            if (!sessions.TryGetValue(token, out var cur) || !ReferenceEquals(cur, session) || session.Until <= now())
                return false;
            session.Clients.Add(client);
            return true;
        }
    }

    void Revoke(string token, TcpClient except = null)
    {
        TcpClient[] clients = null;
        lock (sync)
        {
            if (sessions.Remove(token, out var s)) clients = s.Clients.ToArray();
        }
        if (clients != null)
            foreach (var c in clients)
                if (!ReferenceEquals(c, except)) try { c.Dispose(); } catch { }
    }

}
