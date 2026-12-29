using System.Text;
using BeyondShell;

// 加密 / 解密、旧版明文兼容、坏文件、拷到别处（换熵 = 模拟别的账号）都要符合预期
int fails = 0;
void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
string dir = Path.Combine(Path.GetTempPath(), "bt-securefile-" + Guid.NewGuid().ToString("N")[..8]);
Directory.CreateDirectory(dir);
try
{
    string json = "{\"key\":\"env\",\"items\":{\"apiKey\":\"sk-测试123\",\"gm:crm:wa-crm-data\":{\"+18578228667\":{\"note\":\"跟进：报价 $120\"}}}}";

    // 1. 加密后写盘：文件里看不到明文，能原样读回
    string f1 = Path.Combine(dir, "a.json");
    File.WriteAllBytes(f1, SecureFile.Protect(json));
    var raw = File.ReadAllBytes(f1);
    string rawText = Encoding.UTF8.GetString(raw);
    Check(SecureFile.IsProtected(raw), "encrypted file has marker");
    Check(!rawText.Contains("sk-") && !rawText.Contains("8578228667") && !rawText.Contains("报价"), "no plaintext in encrypted file");
    Check(SecureFile.ReadText(f1, out bool p1) == json && !p1, "round trip");

    // 2. 旧版明文（无 BOM / 有 BOM）照常读，并标记为明文
    string f2 = Path.Combine(dir, "b.json");
    File.WriteAllText(f2, json, new UTF8Encoding(false));
    Check(SecureFile.ReadText(f2, out bool p2) == json && p2, "legacy plaintext read");
    File.WriteAllText(f2, json, new UTF8Encoding(true));
    Check(SecureFile.ReadText(f2, out bool p3) == json && p3, "legacy plaintext with BOM read");

    // 3. 密文被改坏：抛 UnreadableException（调用方会留 .broken 备份，不会静默当成空数据之外的东西）
    var bad = (byte[])raw.Clone(); bad[^5] ^= 0x5A;
    string f3 = Path.Combine(dir, "c.json"); File.WriteAllBytes(f3, bad);
    bool threw = false; try { SecureFile.ReadText(f3); } catch (SecureFile.UnreadableException) { threw = true; }
    Check(threw, "tampered file rejected");

    // 4. 空字符串、大数据（5 MB）
    string f4 = Path.Combine(dir, "d.json"); File.WriteAllBytes(f4, SecureFile.Protect(""));
    Check(SecureFile.ReadText(f4) == "", "empty text");
    string big = new string('x', 5 * 1024 * 1024) + "中文";
    var sw = System.Diagnostics.Stopwatch.StartNew();
    File.WriteAllBytes(f4, SecureFile.Protect(big));
    bool bigOk = SecureFile.ReadText(f4) == big;
    Check(bigOk, "5 MB round trip (" + sw.ElapsedMilliseconds + " ms)");

    byte[] damaged = [123,34,97,34,58,34,255,34,125];
    bool rejected = false;
    try { SecureFile.Decode(damaged, out _); }
    catch (InvalidDataException) { rejected = true; }
    Check(rejected, "invalid UTF-8 in legacy JSON rejected before migration");

    // 5. 两次加密同一内容，密文不同（DPAPI 每次随机）
    Check(!SecureFile.Protect(json).SequenceEqual(SecureFile.Protect(json)), "ciphertext randomized");

    // 6. 断电留下的坏文件（空文件 / 全 0 字节）：按坏文件报出来（BlankException），不当成空的明文
    string f6 = Path.Combine(dir, "blank.json");
    foreach (var (bytes, label) in new[] { (new byte[0], "empty"), (new byte[512], "zero-filled"), (Encoding.ASCII.GetBytes("\0\0 \r\n\0"), "nul+whitespace") })
    {
        File.WriteAllBytes(f6, bytes);
        bool blank = false; try { SecureFile.ReadText(f6); } catch (DurableFile.BlankException) { blank = true; }
        Check(blank && DurableFile.IsBlank(bytes), "blank file rejected: " + label);
    }
    Check(!DurableFile.IsBlank(Encoding.ASCII.GetBytes(" {}")), "non-blank detected");

    // 7. DurableFile：写入内容一致、不留临时文件；keepBak 时上一份留成 .bak；目录不存在会自动建
    Interrupted.Check(dir, Check);
    string f7 = Path.Combine(dir, "sub", "store.json");
    DurableFile.Write(f7, Encoding.UTF8.GetBytes("first"), keepBak: true);
    Check(File.ReadAllText(f7) == "first" && !File.Exists(f7 + ".bak") && !File.Exists(f7 + ".tmp"), "durable write creates file");
    DurableFile.Write(f7, Encoding.UTF8.GetBytes("second"), keepBak: true);
    Check(File.ReadAllText(f7) == "second" && File.ReadAllText(f7 + ".bak") == "first" && !File.Exists(f7 + ".tmp"), "durable write keeps previous as .bak");
    DurableFile.WriteText(f7, "第三次");
    var raw7 = File.ReadAllBytes(f7);
    Check(raw7[0] != 0xEF && Encoding.UTF8.GetString(raw7) == "第三次" && File.ReadAllText(f7 + ".bak") == "first", "WriteText: UTF-8 without BOM, no .bak unless asked");
    string f8 = Path.Combine(dir, "copy.bin"); DurableFile.Copy(f7, f8);
    Check(File.ReadAllBytes(f8).SequenceEqual(raw7), "durable copy");
    var previous = new DurableFile.PendingWrites();
    var current = new DurableFile.PendingWrites();
    var profile = Path.Combine(dir, "profile.json");
    previous.Cancel();
    previous.Write(profile, Encoding.UTF8.GetBytes("stale"));
    Check(!File.Exists(profile), "deleted profile stays deleted after a delayed write");
    current.Write(profile, Encoding.UTF8.GetBytes("new"));
    previous.Write(profile, Encoding.UTF8.GetBytes("stale"));
    Check(File.ReadAllText(profile) == "new" && !File.Exists(profile + ".bak"), "new profile survives old writer");
    // 加密 + 落盘写的文件能解回来
    DurableFile.Write(f7, SecureFile.Protect(json), keepBak: true);
    Check(SecureFile.ReadText(f7) == json && !SecureFile.IsProtected(File.ReadAllBytes(f7 + ".bak")), "encrypted durable write round trip");
}
finally { try { Directory.Delete(dir, true); } catch { } }
Console.WriteLine(fails == 0 ? "ALL PASS" : fails + " FAILED");
return fails == 0 ? 0 : 1;
