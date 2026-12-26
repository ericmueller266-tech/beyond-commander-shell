using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

// scrypt（RFC 7914），和 Node 的 crypto.scryptSync 默认参数一样（N=16384, r=8, p=1），
// 这样 Electron 版写的 lock.json 照样能解。
internal static class Scrypt
{
    static uint R(uint a, int b) => (a << b) | (a >> (32 - b));

    static void Salsa8(uint[] B, int off, uint[] x)
    {
        Array.Copy(B, off, x, 0, 16);
        for (int i = 0; i < 4; i++)
        {
            x[4] ^= R(x[0] + x[12], 7); x[8] ^= R(x[4] + x[0], 9);
            x[12] ^= R(x[8] + x[4], 13); x[0] ^= R(x[12] + x[8], 18);
            x[9] ^= R(x[5] + x[1], 7); x[13] ^= R(x[9] + x[5], 9);
            x[1] ^= R(x[13] + x[9], 13); x[5] ^= R(x[1] + x[13], 18);
            x[14] ^= R(x[10] + x[6], 7); x[2] ^= R(x[14] + x[10], 9);
            x[6] ^= R(x[2] + x[14], 13); x[10] ^= R(x[6] + x[2], 18);
            x[3] ^= R(x[15] + x[11], 7); x[7] ^= R(x[3] + x[15], 9);
            x[11] ^= R(x[7] + x[3], 13); x[15] ^= R(x[11] + x[7], 18);
            x[1] ^= R(x[0] + x[3], 7); x[2] ^= R(x[1] + x[0], 9);
            x[3] ^= R(x[2] + x[1], 13); x[0] ^= R(x[3] + x[2], 18);
            x[6] ^= R(x[5] + x[4], 7); x[7] ^= R(x[6] + x[5], 9);
            x[4] ^= R(x[7] + x[6], 13); x[5] ^= R(x[4] + x[7], 18);
            x[11] ^= R(x[10] + x[9], 7); x[8] ^= R(x[11] + x[10], 9);
            x[9] ^= R(x[8] + x[11], 13); x[10] ^= R(x[9] + x[8], 18);
            x[12] ^= R(x[15] + x[14], 7); x[13] ^= R(x[12] + x[15], 9);
            x[14] ^= R(x[13] + x[12], 13); x[15] ^= R(x[14] + x[13], 18);
        }
        for (int i = 0; i < 16; i++) B[off + i] = x[i] + B[off + i];
    }

    // B 长 32*r 个 uint；Y 是同样大小的临时区
    static void BlockMix(uint[] B, uint[] Y, int r, uint[] X, uint[] tmp)
    {
        Array.Copy(B, (2 * r - 1) * 16, X, 0, 16);
        var T = new uint[16];
        for (int i = 0; i < 2 * r; i++)
        {
            for (int k = 0; k < 16; k++) T[k] = X[k] ^ B[i * 16 + k];
            Salsa8(T, 0, tmp);
            Array.Copy(T, 0, X, 0, 16);
            // Y 的排列：偶数块放前半，奇数块放后半
            int dst = (i % 2 == 0) ? (i / 2) * 16 : (r + i / 2) * 16;
            Array.Copy(X, 0, Y, dst, 16);
        }
        Array.Copy(Y, 0, B, 0, 32 * r);
    }

    static void ROMix(byte[] bytes, int off, int r, int N)
    {
        int n = 32 * r;
        var X = new uint[n];
        for (int i = 0; i < n; i++) X[i] = BitConverter.ToUInt32(bytes, off + i * 4);
        var V = new uint[N * n];
        var Y = new uint[n]; var x16 = new uint[16]; var tmp = new uint[16];
        for (int i = 0; i < N; i++) { Array.Copy(X, 0, V, i * n, n); BlockMix(X, Y, r, x16, tmp); }
        for (int i = 0; i < N; i++)
        {
            int j = (int)(X[(2 * r - 1) * 16] % (uint)N);
            for (int k = 0; k < n; k++) X[k] ^= V[j * n + k];
            BlockMix(X, Y, r, x16, tmp);
        }
        for (int i = 0; i < n; i++) BitConverter.GetBytes(X[i]).CopyTo(bytes, off + i * 4);
    }

    public static byte[] Derive(byte[] password, byte[] salt, int N = 16384, int r = 8, int p = 1, int dkLen = 32)
    {
        byte[] B = Rfc2898DeriveBytes.Pbkdf2(password, salt, 1, HashAlgorithmName.SHA256, p * 128 * r);
        for (int i = 0; i < p; i++) ROMix(B, i * 128 * r, r, N);
        return Rfc2898DeriveBytes.Pbkdf2(password, B, 1, HashAlgorithmName.SHA256, dkLen);
    }
}

// R24：锁屏。6 位数字 PIN，存在程序目录的 lock.json（只存加盐后的散列，不存 PIN 本身）。照 app-lock.js
internal sealed class AppLock
{
    public static readonly int[] AUTO_MINUTES = { 0, 5, 10, 15, 30, 60 };   // 离开多久自动锁上；0 = 不自动

    sealed class Cfg { public int fails; public long waitUntil; public string salt, hash; public int autoMinutes; public bool onSystemLock; }

    readonly string file;
    readonly Action<bool> onChange;
    Cfg cfg;
    bool locked;
    int fails { get => cfg.fails; set => cfg.fails = value; }
    long waitUntil { get => cfg.waitUntil; set => cfg.waitUntil = value; }

    internal static bool Valid(string pin) => pin != null && System.Text.RegularExpressions.Regex.IsMatch(pin, @"^[0-9]{6}\z");
    static string HashOf(string pin, string salt) => Convert.ToHexString(Scrypt.Derive(Encoding.UTF8.GetBytes(pin), Convert.FromHexString(salt), 16384, 8, 1, 32)).ToLowerInvariant();

    public AppLock(string file, Action<bool> onChange)
    {
        this.file = file; this.onChange = onChange;
        cfg = Read();
        locked = cfg != null;   // 设了锁：一启动就是锁着的
    }

    Cfg Read()
    {
        string err;
        try { return Parse(file); }   // 没有 lock.json = 没设锁
        catch (Exception e) { err = e.Message; }
        // 主文件坏了（多半是断电 / 强制关机留下的空文件）：用上一次保存前的那份（.bak）。还是你自己设的密码，不会因此解锁
        Cfg c = null;
        try { c = Parse(file + ".bak"); } catch { }
        if (c == null) throw new Exception(err);
        Log.Write("lock.json unreadable, restored from bak");
        try { DurableFile.WriteText(file, ToJson(c)); } catch { }
        return c;
    }

    internal static bool ValidSnapshot(string path) => Parse(path) != null;

    // 文件不存在返回 null；读不了 / 内容不对抛出给用户看的提示
    static Cfg Parse(string f)
    {
        byte[] raw;
        try { raw = File.ReadAllBytes(f); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
        catch { throw new Exception("无法读取 lock.json。请检查访问权限后重新打开指挥舱。"); }
        try
        {
            if (DurableFile.IsBlank(raw)) throw new Exception();
            var j = JsonNode.Parse(Encoding.UTF8.GetString(raw).TrimStart('\uFEFF'));
            string salt = J.IsStr(J.Get(j, "salt")) ? J.Str(j, "salt") : null, hash = J.IsStr(J.Get(j, "hash")) ? J.Str(j, "hash") : null;
            if (salt == null || hash == null || !Js.Test("^[0-9a-f]{32}$", salt) || !Js.Test("^[0-9a-f]{64}$", hash)) throw new Exception();
            var am = J.Get(j, "autoMinutes");
            int auto = J.IsNum(am) && AUTO_MINUTES.Contains((int)J.Num(am)) && J.Num(am) == Math.Floor(J.Num(am)) ? (int)J.Num(am) : 10;
            return new Cfg { fails = j["fails"]?.GetValue<int>() ?? 0, waitUntil = j["waitUntil"]?.GetValue<long>() ?? 0, salt = salt, hash = hash, autoMinutes = auto, onSystemLock = !J.IsFalse(J.Get(j, "onSystemLock")) };
        }
        catch { throw new Exception("锁屏设置文件（lock.json）损坏了。请到程序目录的 backups\\daily 文件夹里，把最近一天的 lock.json 复制回程序目录，再打开指挥舱；不会操作的话请联系客服。"); }
    }

    static string ToJson(Cfg c) => new JsonObject { ["v"] = 1, ["fails"] = c.fails, ["waitUntil"] = c.waitUntil, ["salt"] = c.salt, ["hash"] = c.hash, ["autoMinutes"] = c.autoMinutes, ["onSystemLock"] = c.onSystemLock }.ToJsonString(J.Pretty);

    void Commit(Cfg next)
    {
        if (next == null)
        {
            try { if (File.Exists(file)) File.Delete(file); }
            catch { throw new Exception("无法移除 lock.json，锁屏设置仍然有效。请检查程序目录权限。"); }
            try { File.Delete(file + ".bak"); } catch { }   // 取消了锁：上一份也不留
        }
        else
        {
            try { DurableFile.WriteText(file, ToJson(next), keepBak: true); }   // 真正落盘后再替换，上一份留成 .bak
            catch { throw new Exception("锁屏设置保存失败。请检查程序目录的写入权限和磁盘空间。"); }
        }
        cfg = next;
    }

    bool Matches(string pin)
    {
        if (cfg == null || !Valid(pin)) return false;
        byte[] a = Convert.FromHexString(HashOf(pin, cfg.salt)), b = Convert.FromHexString(cfg.hash);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    public bool Enabled => cfg != null;
    public bool Locked => locked;
    public object Info() => new { on = cfg != null, autoMinutes = cfg != null ? cfg.autoMinutes : 10, onSystemLock = cfg == null || cfg.onSystemLock };

    public bool LockNow(string reason = "manual")
    {
        if (cfg == null || locked) return false;
        locked = true; Log.Write("lock", reason); onChange(true);
        return true;
    }

    // 输错 5 次：等 30 秒再试；之后每错一次，等待时间翻倍，最多 5 分钟。不会锁死，也不会删任何资料
    public object Unlock(string pin)
    {
        if (!locked) return new { ok = true };
        long t = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (waitUntil > t + 300_000)
        {
            waitUntil = t + 300_000;
            Commit(cfg);
        }
        if (t < waitUntil) return new { ok = false, wait = (long)Math.Ceiling((waitUntil - t) / 1000.0) };
        if (!Matches(pin))
        {
            fails++;
            if (fails >= 5) waitUntil = t + (long)Math.Min(300, 30 * Math.Pow(2, fails - 5)) * 1000;
            Commit(cfg);
            Log.Write("unlock failed", fails);
            return new { ok = false, left = Math.Max(0, 5 - fails), wait = waitUntil > t ? (long)Math.Ceiling((waitUntil - t) / 1000.0) : 0 };
        }
        if (fails != 0 || waitUntil != 0) { fails = 0; waitUntil = 0; Commit(cfg); }
        locked = false; Log.Write("unlock"); onChange(false);
        return new { ok = true };
    }

    public bool SetPin(string pin, string current)
    {
        if (!Valid(pin)) throw new Exception("PIN 要 6 位数字");
        if (cfg != null && !Matches(current)) throw new Exception("原来的 PIN 不对");
        string salt = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        Commit(new Cfg { salt = salt, hash = HashOf(pin, salt), autoMinutes = cfg != null ? cfg.autoMinutes : 10, onSystemLock = cfg == null || cfg.onSystemLock });
        Log.Write("lock pin set");
        return true;
    }

    public bool Clear(string current)
    {
        if (cfg == null) return true;
        if (!Matches(current)) throw new Exception("PIN 不对");
        Commit(null); Log.Write("lock cleared");
        if (locked) { locked = false; onChange(false); }
        return true;
    }

    public void SetAuto(double min) { if (cfg == null) return; Commit(new Cfg { fails = fails, waitUntil = waitUntil, salt = cfg.salt, hash = cfg.hash, autoMinutes = AUTO_MINUTES.Contains((int)min) && min == Math.Floor(min) ? (int)min : 0, onSystemLock = cfg.onSystemLock }); }
    public void SetOnSystem(bool on) { if (cfg == null) return; Commit(new Cfg { fails = fails, waitUntil = waitUntil, salt = cfg.salt, hash = cfg.hash, autoMinutes = cfg.autoMinutes, onSystemLock = on }); }
    // 系统空闲了多久（秒）：到了设定的分钟数就锁上
    public void Idle(double seconds) { if (cfg != null && !locked && cfg.autoMinutes != 0 && seconds >= cfg.autoMinutes * 60) LockNow("idle " + Math.Round(seconds) + "s"); }
    // 电脑锁屏 / 睡眠
    public void SystemEvent(string ev) { if (cfg != null && cfg.onSystemLock) LockNow(ev); }
}
