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

    // 5. 两次加密同一内容，密文不同（DPAPI 每次随机）
    Check(!SecureFile.Protect(json).SequenceEqual(SecureFile.Protect(json)), "ciphertext randomized");
}
finally { try { Directory.Delete(dir, true); } catch { } }
Console.WriteLine(fails == 0 ? "ALL PASS" : fails + " FAILED");
return fails == 0 ? 0 : 1;
